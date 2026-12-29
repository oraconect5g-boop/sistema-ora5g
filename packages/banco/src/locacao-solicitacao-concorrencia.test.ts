// PostgreSQL 17 descartável e duas conexões reais. Nenhum dado real ou provedor.
import type pg from "pg";
import { afterAll,beforeAll,expect,it } from "vitest";
import { amrDaSenha } from "./banco-de-teste";
import { ids,montarCenario } from "./cenario";
import { cat,itens,montarCatalogo } from "./cenario-catalogo";
import { executor,iniciarPostgresReal,type PostgresReal } from "./postgres-real";
let servidor:PostgresReal,admin:pg.Client,a:pg.Client,b:pg.Client;
type Sessao={usuario:string;sessao:string};
let dono:Sessao,gerente:Sessao,vinculo:string,contrato:string,contrato2:string,etag:string,etag2:string;
async function chamar<T>(s:Sessao,sql:string,p:unknown[]){
 await admin.query("begin");try{
 await admin.query("select set_config('request.jwt.claims',$1,true)",[JSON.stringify({sub:s.usuario,session_id:s.sessao,role:"authenticated",amr:amrDaSenha()})]);
 await admin.query("set local role authenticated");const v=(await admin.query<{v:T}>(sql,p)).rows[0]?.v as T;await admin.query("commit");return v;
 }catch(e){await admin.query("rollback");throw e;}
}
async function sessao(usuario:string,n:string){
 const s={usuario,sessao:"8e710000-0000-4000-8000-"+n.padStart(12,"0")};
 await admin.query("insert into auth.sessions(id,user_id) values($1,$2)",[s.sessao,usuario]);
 await chamar(s,"select public.selecionar_unidade($1) v",[ids.lojaA]);return s;
}
beforeAll(async()=>{
 servidor=await iniciarPostgresReal();admin=await servidor.conectar();a=await servidor.conectar();b=await servidor.conectar();
 await montarCenario(executor(admin));await montarCatalogo(executor(admin));
 dono=await sessao(ids.dono,"1");const ana=await sessao(ids.vendedorA,"2");
 vinculo=(await admin.query<{id:string}>("insert into public.vinculos(usuario_id,organizacao_id,papel,escopo,unidade_id) values($1,$2,'gerente','unidade',$3) returning id",[ids.semVinculo,ids.organizacao,ids.lojaA])).rows[0]!.id;
 gerente=await sessao(ids.semVinculo,"3");
 const plano=await chamar<string>(dono,"select public.locacao_plano_salvar(null,$1::jsonb,'Plano sintético') v",[JSON.stringify({nome:"Plano fictício",variante_id:cat.aparelho,valor_mensal_centavos:9990,caucao_centavos:20000,prazo_meses:12,versao_contrato:"v1"})]);
 const cliente=(await chamar<{id:string}>(ana,"select public.cliente_salvar(null,$1::jsonb,null,'b1-conc-cli') v",[JSON.stringify({tipo:"pessoa_fisica",nome:"Cliente Fictício",telefone:"41987654321"})])).id;
 const c=await chamar<{id:string}>(ana,"select public.locacao_contrato_criar($1,$2,$3,10,'b1-conc-proposta') v",[cliente,plano,itens.a1]);
 contrato=c.id;
 const c2=await chamar<{id:string}>(ana,"select public.locacao_contrato_criar($1,$2,$3,10,'b1-conc-proposta-2') v",[cliente,plano,itens.a2]);contrato2=c2.id;
 const f=await chamar<{credito:{etag:string}}>(dono,"select public.locacao_contrato($1) v",[c.id]);etag=f.credito.etag;etag2=(await chamar<{credito:{etag:string}}>(dono,"select public.locacao_contrato($1) v",[contrato2])).credito.etag;
 await admin.query("update privado.locacao_solicitacao_config set habilitada=true");
 expect(await chamar(dono,"select public.locacao_solicitacao_criar($1,$2,$3,$4,15) v",[c.id,ids.lojaA,f.credito.etag,"a".repeat(64)])).toBe(true);
},120000);
afterAll(async()=>{for(const c of [a,b,admin])await c?.end().catch(()=>{});await servidor?.parar();});
it("duas trocas concorrentes disputam a trava; apenas uma sessão nasce, sem ação comercial",async()=>{
 const pid=(await b.query<{pid:number}>("select pg_backend_pid() pid")).rows[0]!.pid;
 await a.query("begin");await a.query("set local role anon");
 const sql="select public.locacao_solicitacao_abrir($1,$2,'canal-sem-coleta-v1') v";
 expect((await a.query(sql,["a".repeat(64),"b".repeat(64)])).rows[0]?.v).toBe(true);
 await b.query("begin");await b.query("set local role anon");
 const outra=b.query(sql,["a".repeat(64),"c".repeat(64)]);
 let travou=false;try{
 for(let i=0;i<200;i++){if((await admin.query("select wait_event_type from pg_stat_activity where pid=$1",[pid])).rows[0]?.wait_event_type==="Lock"){travou=true;break;}await new Promise(r=>setTimeout(r,25));}
 expect(travou).toBe(true);await a.query("commit");
 expect((await outra).rows[0]?.v).toBe(false);await b.query("commit");
 }finally{await a.query("rollback").catch(()=>{});await outra.catch(()=>{});await b.query("rollback").catch(()=>{});}
 const dados=(await admin.query("select sessao_hash,ciencia_em is not null ciencia from privado.locacao_solicitacoes")).rows;
 expect(dados).toEqual([{sessao_hash:"b".repeat(64),ciencia:true}]);
 expect((await admin.query("select count(*)::int n from public.locacao_parcelas")).rows[0]?.n).toBe(0);
 expect((await admin.query("select count(*)::int n from privado.locacao_credito_decisoes")).rows[0]?.n).toBe(0);
});

const linkSql="select public.locacao_solicitacao_criar($1,$2,$3,$4,15) v";
const abrirSql="select public.locacao_solicitacao_abrir($1,$2,'canal-sem-coleta-v1') v";
const alcadaSql="select public.locacao_credito_alcada_definir($1,$2,$3,'Autorização fictícia') v";
async function anon(sql:string,p:unknown[]){
 await admin.query("begin");try{await admin.query("set local role anon");const v=(await admin.query(sql,p)).rows[0]?.v;await admin.query("commit");return v;}catch(e){await admin.query("rollback");throw e;}
}
async function abrirDono(c:pg.Client){
 await c.query("begin");
 await c.query("select set_config('request.jwt.claims',$1,true)",[JSON.stringify({sub:dono.usuario,session_id:dono.sessao,role:"authenticated",amr:amrDaSenha()})]);
 await c.query("set local role authenticated");
}
it("reautorização em transação anterior ao link não ressuscita token ou sessão",async()=>{
 expect(await chamar(dono,alcadaSql,[vinculo,ids.lojaA,true])).toBe(true);
 await abrirDono(a);
 try{
  const antes=(await a.query("select now()::text v")).rows[0]?.v;
  expect(await chamar(gerente,linkSql,[contrato,ids.lojaA,etag,"d".repeat(64)])).toBe(true);
  expect(await chamar(gerente,linkSql,[contrato2,ids.lojaA,etag2,"e".repeat(64)])).toBe(true);
  expect(await anon(abrirSql,["d".repeat(64),"f".repeat(64)])).toBe(true);
  expect(await chamar(dono,alcadaSql,[vinculo,ids.lojaA,false])).toBe(false);
  expect((await a.query(alcadaSql,[vinculo,ids.lojaA,true])).rows[0]?.v).toBe(true);
  await a.query("commit");
  const prova=(await admin.query("select a.revisao::int revisao,a.definido_em < s.criado_em data_antiga,a.definido_em::text definido,s.alcada_revisao::int revisao_link from privado.locacao_credito_alcadas a join privado.locacao_solicitacoes s on s.vinculo_id=a.vinculo_id where s.token_hash=$1",["d".repeat(64)])).rows[0];
  expect(prova).toMatchObject({revisao:3,data_antiga:true,definido:antes,revisao_link:1});
  expect(await anon("select public.locacao_solicitacao_sessao($1) v",["f".repeat(64)])).toBe(false);
  expect(await anon(abrirSql,["e".repeat(64),"1".repeat(64)])).toBe(false);
 }finally{await a.query("rollback").catch(()=>{});}
});
async function aguardar(pid:number){
 for(let i=0;i<200;i++){if((await admin.query("select wait_event_type from pg_stat_activity where pid=$1",[pid])).rows[0]?.wait_event_type==="Lock")return;await new Promise(r=>setTimeout(r,25));}
 throw new Error("a desativação não aguardou a trava da configuração");
}
it("desligamento aguarda emissão/troca em curso, revoga as capacidades e não ressuscita ao religar",async()=>{
 const pid=(await b.query<{pid:number}>("select pg_backend_pid() pid")).rows[0]!.pid;
 // A emissão segura mantém SHARE da configuração até commit. OFF concorre e revoga o link recém-criado.
 await abrirDono(a);
 expect((await a.query(linkSql,[contrato,ids.lojaA,etag,"2".repeat(64)])).rows[0]?.v).toBe(true);
 const desligar=b.query("update privado.locacao_solicitacao_config set habilitada=false");
 try{await aguardar(pid);await a.query("commit");await desligar;}finally{await a.query("rollback").catch(()=>{});await desligar.catch(()=>{});}
 await admin.query("update privado.locacao_solicitacao_config set habilitada=true");
 expect(await anon(abrirSql,["2".repeat(64),"3".repeat(64)])).toBe(false);
 // Um link novo pode ser emitido. Se o OFF concorre com troca, a sessão que nasceu é revogada.
 expect(await chamar(dono,linkSql,[contrato,ids.lojaA,etag,"4".repeat(64)])).toBe(true);
 await a.query("begin");await a.query("set local role anon");
 expect((await a.query(abrirSql,["4".repeat(64),"5".repeat(64)])).rows[0]?.v).toBe(true);
 const desligar2=b.query("update privado.locacao_solicitacao_config set habilitada=false");
 try{await aguardar(pid);await a.query("commit");await desligar2;}finally{await a.query("rollback").catch(()=>{});await desligar2.catch(()=>{});}
 await admin.query("update privado.locacao_solicitacao_config set habilitada=true");
 expect(await anon("select public.locacao_solicitacao_sessao($1) v",["5".repeat(64)])).toBe(false);
 expect(await chamar(dono,linkSql,[contrato,ids.lojaA,etag,"6".repeat(64)])).toBe(true);
 expect(await anon(abrirSql,["6".repeat(64),"7".repeat(64)])).toBe(true);
});
