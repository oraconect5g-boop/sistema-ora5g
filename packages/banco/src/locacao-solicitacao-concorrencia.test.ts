// PostgreSQL 17 descartável e duas conexões reais. Nenhum dado real ou provedor.
import type pg from "pg";
import { afterAll,beforeAll,expect,it } from "vitest";
import { amrDaSenha } from "./banco-de-teste";
import { ids,montarCenario } from "./cenario";
import { cat,itens,montarCatalogo } from "./cenario-catalogo";
import { executor,iniciarPostgresReal,type PostgresReal } from "./postgres-real";
let servidor:PostgresReal,admin:pg.Client,a:pg.Client,b:pg.Client;
type Sessao={usuario:string;sessao:string};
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
 const dono=await sessao(ids.dono,"1"),ana=await sessao(ids.vendedorA,"2");
 const plano=await chamar<string>(dono,"select public.locacao_plano_salvar(null,$1::jsonb,'Plano sintético') v",[JSON.stringify({nome:"Plano fictício",variante_id:cat.aparelho,valor_mensal_centavos:9990,caucao_centavos:20000,prazo_meses:12,versao_contrato:"v1"})]);
 const cliente=(await chamar<{id:string}>(ana,"select public.cliente_salvar(null,$1::jsonb,null,'b1-conc-cli') v",[JSON.stringify({tipo:"pessoa_fisica",nome:"Cliente Fictício",telefone:"41987654321"})])).id;
 const c=await chamar<{id:string}>(ana,"select public.locacao_contrato_criar($1,$2,$3,10,'b1-conc-proposta') v",[cliente,plano,itens.a1]);
 const f=await chamar<{credito:{etag:string}}>(dono,"select public.locacao_contrato($1) v",[c.id]);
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
