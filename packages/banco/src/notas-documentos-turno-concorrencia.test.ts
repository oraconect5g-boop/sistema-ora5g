import type pg from "pg";
import { randomUUID } from "node:crypto";
import { afterAll,beforeAll,expect,it } from "vitest";
import { amrDaSenha, cpf, reversao } from "./banco-de-teste";
import { ids,montarCenario } from "./cenario";
import { cat,montarCatalogo } from "./cenario-catalogo";
import { executor,iniciarPostgresReal,type PostgresReal } from "./postgres-real";
let servidor:PostgresReal,admin:pg.Client,a:pg.Client,b:pg.Client;
const sessao=randomUUID(),vendedor=randomUUID();
let nota:string;
let cnpj:string;
const rpc="select public.notas_anexar_documento_na_chave($1,'pdf',$2,$3,null,(select chave_acesso from public.notas_pedidos where id=$1)) v";
async function entrar(c:pg.Client,usuario:string=ids.dono,session:string=sessao,amr=amrDaSenha()){
  await c.query("begin");
  await c.query("select set_config('request.jwt.claims',$1,true)",[JSON.stringify({sub:usuario,session_id:session,role:"authenticated",amr})]);
  await c.query("set local role authenticated");
}
async function turno(c:pg.Client,unidade:string){await c.query("select public.selecionar_unidade($1)",[unidade]);}
async function resetA(){await entrar(admin);await turno(admin,ids.lojaA);await admin.query("commit");}
function chaveDeAcesso(cnpj:string,numero=713){
  const base=`432611${cnpj}65001${String(numero).padStart(9,"0")}112345678`;
  let soma=0,peso=2;for(let i=base.length-1;i>=0;i--){soma+=Number(base[i])*peso;peso=peso===9?2:peso+1;}
  const r=soma%11;return base+String(r<2?0:11-r);
}
const valor=async(c:pg.Client,q:string,p:unknown[]) => (await c.query<{v:string}>(q,p)).rows[0]!.v;
beforeAll(async()=>{
  servidor=await iniciarPostgresReal();admin=await servidor.conectar();a=await servidor.conectar();b=await servidor.conectar();
  await montarCenario(executor(admin));await montarCatalogo(executor(admin));
  await admin.query("insert into auth.sessions(id,user_id) values($1,$2),($3,$4)",[sessao,ids.dono,vendedor,ids.vendedorA]);
  await entrar(admin,ids.vendedorA,vendedor);await turno(admin,ids.lojaA);
  await valor(admin,"select public.abrir_caixa(10000,$1) v",[randomUUID()]);
  const venda=await valor(admin,"select public.criar_venda($1) v",[randomUUID()]);
  await valor(admin,"select public.adicionar_item($1,$2,null,1,$3) v",[venda,cat.capa,randomUUID()]);
  await valor(admin,"select public.concluir_venda($1,'[{\"meio\":\"dinheiro\",\"valor\":7900}]'::jsonb,'{}'::jsonb,$2) v",[venda,randomUUID()]);
  nota=await valor(admin,"select public.notas_solicitar($1,'{}'::jsonb,$2) v",[venda,randomUUID()]);
  await admin.query("commit");
  cnpj=(await admin.query<{cnpj:string}>("select cnpj from public.unidades where id=$1",[ids.lojaA])).rows[0]!.cnpj;
  await entrar(admin);await turno(admin,ids.lojaA);
  await valor(admin,"select public.notas_registrar_emissao($1,$2,null) v",[nota,chaveDeAcesso(cnpj)]);await admin.query("commit");
  await b.query("set application_name='ora5g-nota-turno-b'");
},120000);
afterAll(async()=>{for(const c of [a,b,admin])await c?.end().catch(()=>{});await servidor?.parar();});
async function esperaBloqueio(){
  const pid=(await admin.query<{pid:number}>("select pid from pg_stat_activity where datname=current_database() and application_name='ora5g-nota-turno-b'")).rows[0]?.pid;
  expect(pid).toBeTruthy();await expect.poll(async()=>(await admin.query("select wait_event_type from pg_stat_activity where pid=$1",[pid])).rows[0]?.wait_event_type,{timeout:5000}).toBe("Lock");
}
async function carregar(tipo="pdf"){
  const caminho=`${ids.organizacao}/${ids.lojaA}/${nota}/${randomUUID()}.${tipo}`;
  await resetA();await entrar(admin);
  await admin.query("insert into storage.objects(bucket_id,name,metadata) values('notas',$1,$2::jsonb)",[caminho,JSON.stringify({size:800,mimetype:tipo==="xml"?"application/xml":"application/pdf"})]);await admin.query("commit");
  return caminho;
}
it("reversão com vínculo não confirmado espera e depois recusa 55000 sem apagar snapshot",async()=>{
  const caminho=await carregar();
  await entrar(a);const id=await valor(a,rpc,[nota,caminho,"f".repeat(64)]);
  await b.query("begin");
  // A reversão anterior ao schema 084000 exige remover primeiro a função dependente; aqui a trava precede o guard,
  // cuja recusa impede qualquer DROP mesmo se o chamador tiver esquecido ordem de migração.
  const r=b.query(reversao("20261230082000_notas_documentos_chave_esperada.sql")).then(()=>({ok:true}),(e:{code:string})=>({erro:e.code}));
  try{await esperaBloqueio();await a.query("commit");expect(await r).toEqual({erro:"55000"});}
  finally{await a.query("rollback");await r;await b.query("rollback");}
  expect((await admin.query("select chave_acesso_no_vinculo from public.notas_documentos where id=$1",[id])).rows).toEqual([{chave_acesso_no_vinculo:chaveDeAcesso(cnpj)}]);
});

it("upload A, troca A→B concorrente: vínculo espera e recusa, objeto órfão não é legível",async()=>{
  const caminho=await carregar();
  await entrar(a);await turno(a,ids.lojaB);await entrar(b);
  const r=b.query(rpc,[nota,caminho,"a".repeat(64)]).then(x=>({v:x.rows[0]?.v}),(e:{code:string})=>({erro:e.code}));
  try{await esperaBloqueio();await a.query("commit");expect(await r).toEqual({erro:"P0002"});}
  finally{await a.query("rollback");await r;await b.query("rollback");}
  await resetA();await entrar(admin);
  expect((await admin.query("select name from storage.objects where name=$1",[caminho])).rows).toEqual([]);await admin.query("commit");
  expect((await admin.query("select count(*)::int n from public.notas_documentos where caminho=$1",[caminho])).rows).toEqual([{n:0}]);
});
it("vínculo A adquire contexto primeiro: troca espera; documento conserva a origem",async()=>{
  const caminho=await carregar();
  await entrar(a);const id=await valor(a,rpc,[nota,caminho,"b".repeat(64)]);
  await entrar(b);const r=turno(b,ids.lojaB);
  try{await esperaBloqueio();await a.query("commit");await r;await b.query("commit");}
  finally{await a.query("rollback");await r.catch(()=>{});await b.query("rollback");}
  expect((await admin.query("select unidade_id,caminho from public.notas_documentos where id=$1",[id])).rows).toEqual([{unidade_id:ids.lojaA,caminho}]);
});

const vincularXml="select public.notas_anexar_documento_na_chave($1,'xml',$2,$3,null,$4) v";
const corrigir="select public.notas_corrigir_chave($1,$2,'Conferi chave no emissor') v";
it("correção de chave A→B primeiro: anexo XML A aguarda e recusa",async()=>{
  const caminho=await carregar("xml");
  await entrar(a);await valor(a,corrigir,[nota,chaveDeAcesso(cnpj,714)]);await entrar(b);
  const r=b.query(vincularXml,[nota,caminho,"c".repeat(64),chaveDeAcesso(cnpj)]).then(x=>({v:x.rows[0]?.v}),(e:{code:string})=>({erro:e.code}));
  try{await esperaBloqueio();await a.query("commit");expect(await r).toEqual({erro:"OR004"});}
  finally{await a.query("rollback");await r;await b.query("rollback");}
  expect((await admin.query("select count(*)::int n from public.notas_documentos where caminho=$1",[caminho])).rows).toEqual([{n:0}]);
});
it("XML B vinculado primeiro: correção concorrente aguarda e recusa nova chave",async()=>{
  const caminho=await carregar("xml");
  await entrar(a);const id=await valor(a,vincularXml,[nota,caminho,"d".repeat(64),chaveDeAcesso(cnpj,714)]);await entrar(b);
  const r=b.query(corrigir,[nota,chaveDeAcesso(cnpj,715)]).then(x=>({v:x.rows[0]?.v}),(e:{code:string})=>({erro:e.code}));
  try{await esperaBloqueio();await a.query("commit");expect(await r).toEqual({erro:"22023"});}
  finally{await a.query("rollback");await r;await b.query("rollback");}
  expect((await admin.query("select chave_acesso_no_vinculo from public.notas_documentos where id=$1",[id])).rows).toEqual([{chave_acesso_no_vinculo:chaveDeAcesso(cnpj,714)}]);
});

async function prepararEnvio(numero:number,comEnvio=true){
  await entrar(admin,ids.vendedorA,vendedor);await turno(admin,ids.lojaA);
  const cliente=(await admin.query<{v:{id:string}}>("select public.cliente_salvar(null,$1::jsonb,null,$2) v",[JSON.stringify({tipo:"pessoa_fisica",nome:"Cliente fictício",documento:cpf(String(529982200+numero)),telefone:"4198765"+String(numero).padStart(4,"0")}),randomUUID()])).rows[0]!.v.id;
  await valor(admin,"select public.cliente_consentir($1,'whatsapp','servico',true,'loja') v",[cliente]);
  const venda=await valor(admin,"select public.criar_venda($1) v",[randomUUID()]);
  await valor(admin,"select public.adicionar_item($1,$2,null,1,$3) v",[venda,cat.capa,randomUUID()]);
  await valor(admin,"select public.concluir_venda($1,$2::jsonb,$3::jsonb,$4) v",[venda,JSON.stringify([{meio:"dinheiro",valor:7900}]),JSON.stringify({id:cliente}),randomUUID()]);
  const pedido=await valor(admin,"select public.notas_solicitar($1,'{}'::jsonb,$2) v",[venda,randomUUID()]);
  await admin.query("commit");
  await entrar(admin);await turno(admin,ids.lojaA);
  const chave=chaveDeAcesso(cnpj,numero);
  await valor(admin,"select public.notas_registrar_emissao($1,$2,null) v",[pedido,chave]);
  const caminho=`${ids.organizacao}/${ids.lojaA}/${pedido}/${randomUUID()}.pdf`;
  await admin.query("insert into storage.objects(bucket_id,name,metadata) values('notas',$1,$2::jsonb)",[caminho,JSON.stringify({size:600,mimetype:"application/pdf"})]);
  await valor(admin,"select public.notas_anexar_documento_na_chave($1,'pdf',$2,$3,null,$4) v",[pedido,caminho,"e".repeat(64),chave]);
  const doc=(await admin.query<{id:string,sha256:string,cliente_id:string,conferencia_pdf_revisao:number}>("select d.id,d.sha256,p.cliente_id,p.conferencia_pdf_revisao from public.notas_pedidos p join public.notas_documentos d on d.pedido_id=p.id where p.id=$1",[pedido])).rows[0]!;
  if(comEnvio)await valor(admin,"select public.nota_conferir_pdf(p.id,d.id,d.sha256,p.chave_acesso,p.cliente_id,p.conferencia_pdf_revisao,true) v from public.notas_pedidos p join public.notas_documentos d on d.pedido_id=p.id and d.tipo='pdf' and d.substituido_em is null where p.id=$1",[pedido]);
  await admin.query("commit");
  if(!comEnvio)return {pedido,envio:null,chave,doc};
  await entrar(admin,ids.vendedorA,vendedor);
  const envio=await valor(admin,"select public.nota_enviar_whatsapp($1,$2,null) v",[pedido,randomUUID()]);await admin.query("commit");
  return {pedido,envio,chave,doc};
}
async function worker(c:pg.Client){await c.query("begin");await c.query("set local role service_role");}
it("reversão da conferência espera prova não confirmada e depois recusa 55000",async()=>{
  expect((await admin.query("select count(*)::int n from public.notas_pdf_conferencias")).rows).toEqual([{n:0}]);
  const n=await prepararEnvio(736,false);
  const sql="select public.nota_conferir_pdf($1,$2,$3,$4,$5,$6,true) v";
  await entrar(a);expect(await valor(a,sql,[n.pedido,n.doc.id,n.doc.sha256,n.chave,n.doc.cliente_id,n.doc.conferencia_pdf_revisao])).toBe(true);
  await b.query("begin");const r=b.query(reversao("20261230091000_notas_pdf_conferencia_humana.sql")).then(()=>({ok:true}),(e:{code:string})=>({erro:e.code}));
  try{await esperaBloqueio();await a.query("commit");expect(await r).toEqual({erro:"55000"});}
  finally{await a.query("rollback");await r;await b.query("rollback");}
  expect((await admin.query("select count(*)::int n from public.notas_pdf_conferencias where pedido_id=$1",[n.pedido])).rows).toEqual([{n:1}]);
});

it("correção primeiro: claim pula nota travada, rodada seguinte bloqueia PDF antigo sem envio",async()=>{
  const n=await prepararEnvio(730);
  await entrar(a);await valor(a,corrigir,[n.pedido,chaveDeAcesso(cnpj,731)]);
  await worker(b);
  try{expect((await b.query("select envio_id from public.whatsapp_worker_reivindicar(5)")).rows).toEqual([]);await b.query("commit");await a.query("commit");}
  finally{await a.query("rollback");await b.query("rollback");}
  await worker(b);expect((await b.query("select envio_id from public.whatsapp_worker_reivindicar(5)")).rows).toEqual([]);await b.query("commit");
  expect((await admin.query("select situacao,tentativas from public.whatsapp_envios where id=$1",[n.envio])).rows).toEqual([{situacao:"falhou",tentativas:0}]);
});
it("claim primeiro: correção espera e recusa, resultado fica em andamento",async()=>{
  const n=await prepararEnvio(732);
  await worker(a);expect((await a.query("select envio_id from public.whatsapp_worker_reivindicar(5)")).rows).toEqual([{envio_id:n.envio}]);
  await entrar(b);const r=b.query(corrigir,[n.pedido,chaveDeAcesso(cnpj,733)]).then(x=>({v:x.rows[0]?.v}),(e:{code:string})=>({erro:e.code}));
  try{await esperaBloqueio();await a.query("commit");expect(await r).toEqual({erro:"22023"});}
  finally{await a.query("rollback");await r;await b.query("rollback");}
  expect((await admin.query("select situacao,tentativas from public.whatsapp_envios where id=$1",[n.envio])).rows).toEqual([{situacao:"enviando",tentativas:1}]);
  expect((await admin.query("select chave_acesso from public.notas_pedidos where id=$1",[n.pedido])).rows).toEqual([{chave_acesso:n.chave}]);
});

it("conferência primeiro: correção espera e invalida prova, sem reativar ABA; formulário antigo perde corrida",async()=>{
  const n=await prepararEnvio(740,false);
  const sql="select public.nota_conferir_pdf($1,$2,$3,$4,$5,$6,true) v";
  const params=[n.pedido,n.doc.id,n.doc.sha256,n.chave,n.doc.cliente_id,n.doc.conferencia_pdf_revisao];
  await entrar(a);expect(await valor(a,sql,params)).toBe(true);
  await entrar(b);const r=b.query(corrigir,[n.pedido,chaveDeAcesso(cnpj,741)]);
  try{await esperaBloqueio();await a.query("commit");await r;await b.query("commit");}
  finally{await a.query("rollback");await r.catch(()=>{});await b.query("rollback");}
  await entrar(a);await valor(a,corrigir,[n.pedido,n.chave]);await entrar(b);
  const r2=b.query(sql,params).then(x=>({v:x.rows[0]?.v}),(e:{code:string})=>({erro:e.code}));
  try{await esperaBloqueio();await a.query("commit");expect(await r2).toEqual({erro:"OR004"});}
  finally{await a.query("rollback");await r2;await b.query("rollback");}
  expect((await admin.query("select count(*)::int n from public.notas_pdf_conferencias where pedido_id=$1",[n.pedido])).rows).toEqual([{n:1}]);
  await entrar(admin);expect(await valor(admin,sql,[...params.slice(0,5),Number(n.doc.conferencia_pdf_revisao)+2])).toBe(true);await admin.query("commit");
});

it("expiração real da sessão, vínculo e reauth durante espera da nota recusam sem prova",async()=>{
  for(const [tipo,numero,codigo] of [["sessao",750,"42501"],["vinculo",751,"42501"],["reauth",752,"OR033"]] as const){
    const n=await prepararEnvio(numero,false);
    const sql="select public.nota_conferir_pdf($1,$2,$3,$4,$5,$6,true) v";
    const params=[n.pedido,n.doc.id,n.doc.sha256,n.chave,n.doc.cliente_id,n.doc.conferencia_pdf_revisao];
    await a.query("begin");await a.query("select id from public.notas_pedidos where id=$1 for update",[n.pedido]);
    if(tipo==="sessao")await admin.query("update auth.sessions set not_after=clock_timestamp()+interval '2 seconds' where id=$1",[sessao]);
    if(tipo==="vinculo")await admin.query("update public.vinculos set fim=clock_timestamp()+interval '2 seconds' where usuario_id=$1 and organizacao_id=$2 and papel='dono'",[ids.dono,ids.organizacao]);
    await entrar(b,ids.dono,sessao,tipo==="reauth"?amrDaSenha(1797):amrDaSenha());
    const r=b.query(sql,params).then(x=>({v:x.rows[0]?.v}),(e:{code:string})=>({erro:e.code}));
    try{await esperaBloqueio();await admin.query("select pg_sleep($1)",[tipo==="reauth"?4:2.2]);await a.query("commit");expect(await r).toEqual({erro:codigo});}
    finally{
      await a.query("rollback");await r;await b.query("rollback");
      await admin.query("update auth.sessions set not_after=null where id=$1",[sessao]);
      await admin.query("update public.vinculos set fim=null where usuario_id=$1 and organizacao_id=$2 and papel='dono'",[ids.dono,ids.organizacao]);
    }
    expect((await admin.query("select count(*)::int n from public.notas_pdf_conferencias where pedido_id=$1",[n.pedido])).rows).toEqual([{n:0}]);
    expect((await admin.query("select count(*)::int n from public.auditoria where acao='notas_pdf.conferida' and alvo_id=$1",[n.pedido])).rows).toEqual([{n:0}]);
  }
},20_000);
