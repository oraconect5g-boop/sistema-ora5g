import type pg from "pg";
import { randomUUID } from "node:crypto";
import { afterAll,beforeAll,expect,it } from "vitest";
import { amrDaSenha } from "./banco-de-teste";
import { ids,montarCenario } from "./cenario";
import { cat,montarCatalogo } from "./cenario-catalogo";
import { executor,iniciarPostgresReal,type PostgresReal } from "./postgres-real";
let servidor:PostgresReal,admin:pg.Client,a:pg.Client,b:pg.Client;
const sessao=randomUUID(),vendedor=randomUUID();
let nota:string;
let cnpj:string;
const rpc="select public.notas_anexar_documento_na_chave($1,'pdf',$2,$3,null,(select chave_acesso from public.notas_pedidos where id=$1)) v";
async function entrar(c:pg.Client,usuario:string=ids.dono,session:string=sessao){
  await c.query("begin");
  await c.query("select set_config('request.jwt.claims',$1,true)",[JSON.stringify({sub:usuario,session_id:session,role:"authenticated",amr:amrDaSenha()})]);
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
