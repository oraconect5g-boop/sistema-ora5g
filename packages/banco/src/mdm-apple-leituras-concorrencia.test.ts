import type pg from "pg";
import { afterAll,beforeAll,expect,it } from "vitest";
import { ids,montarCenario } from "./cenario";
import { reversao } from "./banco-de-teste";
import { executor,iniciarPostgresReal,type PostgresReal } from "./postgres-real";
let servidor:PostgresReal,admin:pg.Client,a:pg.Client,b:pg.Client;
const conta="11111111-0000-4000-8000-000000000001", ativo="33333333-0000-4000-8000-000000000001";
const sessao="44444444-0000-4000-8000-000000000001";
const preSql="select public.mdm_apple_worker_preparar($1,$2,$3) v";
const fimSql="select public.mdm_apple_worker_concluir($1,$2,$3,$4,$5::jsonb) v";
const args=[ids.organizacao,conta,ids.lojaA];
const resultado=JSON.stringify([{ativoId:ativo,inscricaoReportada:true,supervisionado:true}]);
async function pre(){return (await b.query(preSql,args)).rows[0]!.v.rodada as string;}
const fim=(rodada:string)=>b.query(fimSql,[...args,rodada,resultado]).then(r=>r.rows[0]?.v);
async function login(){
 await a.query("begin");
 await a.query("select set_config('request.jwt.claims',$1,true)",[JSON.stringify({sub:ids.dono,session_id:sessao,role:"authenticated"})]);
 await a.query("set local role authenticated");
 await a.query("select public.selecionar_unidade($1)",[ids.lojaA]);await a.query("commit");
}
beforeAll(async()=>{
 servidor=await iniciarPostgresReal();admin=await servidor.conectar();a=await servidor.conectar();b=await servidor.conectar();
 await montarCenario(executor(admin));
 await admin.query("insert into auth.sessions(id,user_id) values($1,$2)",[sessao,ids.dono]);
 await admin.query("insert into public.mdm_ativos(id,organizacao_id,unidade_id,patrimonio,plataforma,termo_referencia,declaracao_corporativa,chave,registrado_por) values($1,$2,$3,'APPLE-TESTE','apple','TERMO-TESTE',true,$1::uuid::text,$4)",[ativo,ids.organizacao,ids.lojaA,ids.dono]);
 await admin.query(`insert into privado.mdm_apple_contas(id,organizacao_id,autoridade_id,ativa,corporativa_confirmada,consulta_confirmada,autorizada_em,autorizacao_expira_em)
 select $1,organizacao_id,id,true,true,true,now()-interval '1 minute',now()+interval '1 day' from public.vinculos where usuario_id=$2 and organizacao_id=$3 and papel='dono' and escopo='organizacao' limit 1`,[conta,ids.dono,ids.organizacao]);
 await admin.query("insert into privado.mdm_apple_vinculos(ativo_id,conta_id,organizacao_id,unidade_id,referencia,confirmado_em) values($1,$2,$3,$4,'PRIVADO-FICTICIO',now())",[ativo,conta,ids.organizacao,ids.lojaA]);
 await b.query("set application_name='mdm-apple-teste'; set role service_role");
},120000);
afterAll(async()=>{for(const c of [a,b,admin])await c?.end().catch(()=>{});await servidor?.parar();});
it("login entre as duas transações não invalida; bloqueio e desbloqueio ou vínculo ABA invalidam antes do registro",async()=>{
 const p=await pre();await login();expect(await fim(p)).toBe(true);
 const q=await pre();await admin.query("update public.perfis_usuario set status='bloqueado' where id=$1",[ids.dono]);
 await admin.query("update public.perfis_usuario set status='ativo' where id=$1",[ids.dono]);
 expect(await fim(q)).toBe(false);
 const r=await pre();
 await admin.query("update public.vinculos set fim=clock_timestamp()+interval '1 hour' where id=(select autoridade_id from privado.mdm_apple_contas where id=$1)",[conta]);
 await admin.query("update public.vinculos set fim=null where id=(select autoridade_id from privado.mdm_apple_contas where id=$1)",[conta]);
 expect(await fim(r)).toBe(false);
 await a.query("begin");
 await a.query("select set_config('request.jwt.claims',$1,true)",[JSON.stringify({sub:ids.dono,session_id:sessao,role:"authenticated"})]);
 await a.query("set local role authenticated");
 try{expect((await a.query("select public.mdm_apple_leituras($1,$2::uuid[]) v",[ids.lojaA,[ativo]])).rows[0]?.v).toEqual([]);}
 finally{await a.query("rollback");}
});
it("expiração após aguardar lock não grava resultado",async()=>{
 const p=await pre();
 await admin.query("update privado.mdm_apple_rodadas set expira_em=clock_timestamp()+interval '700 milliseconds' where id=$1",[p]);
 await a.query("begin");await a.query("select id from privado.mdm_apple_contas where id=$1 for update",[conta]);
 const tarefa=fim(p);
 try{
  await expect.poll(async()=> (await admin.query("select wait_event_type from pg_stat_activity where application_name='mdm-apple-teste'")).rows[0]?.wait_event_type,{timeout:5000}).toBe("Lock");
  await admin.query("select pg_sleep(0.8)");await a.query("commit");expect(await tarefa).toBe(false);
 }finally{await a.query("rollback").catch(()=>{});await tarefa.catch(()=>{});}
 expect((await admin.query("select resultado from privado.mdm_apple_rodadas where id=$1",[p])).rows[0]?.resultado).toBeNull();
});

it("revogação concorrente sob a trava da conta recusa a conclusão e rollback ocupado preserva configuração",async()=>{
 const p=await pre();
 await a.query("begin");await a.query("update privado.mdm_apple_contas set ativa=false where id=$1",[conta]);
 const tarefa=fim(p);
 try{
  await expect.poll(async()=> (await admin.query("select wait_event_type from pg_stat_activity where application_name='mdm-apple-teste'")).rows[0]?.wait_event_type,{timeout:5000}).toBe("Lock");
  await a.query("commit");expect(await tarefa).toBe(false);
 }finally{await a.query("rollback").catch(()=>{});await tarefa.catch(()=>{});}
 const antes=(await admin.query("select id,ativa,revisao from privado.mdm_apple_contas")).rows;
 await expect(admin.query(reversao("20261231060000_mdm_apple_leituras.sql"))).rejects.toMatchObject({code:"55000"});
 await admin.query("rollback");
 expect((await admin.query("select id,ativa,revisao from privado.mdm_apple_contas")).rows).toEqual(antes);
 expect((await admin.query("select resultado from privado.mdm_apple_rodadas where id=$1",[p])).rows[0]?.resultado).toBeNull();
});
