// PostgreSQL 17 descartável: bloqueio real do contexto da mesma sessão, com duas redes e PDV homônimo.
import type pg from "pg";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, it } from "vitest";
import { amrDaSenha } from "./banco-de-teste";
import { ids, montarCenario } from "./cenario";
import { executor, iniciarPostgresReal, type PostgresReal } from "./postgres-real";
let servidor:PostgresReal,admin:pg.Client,a:pg.Client,b:pg.Client;
const sessao=randomUUID();
async function entrar(c:pg.Client){
 await c.query("begin");
 await c.query("select set_config('request.jwt.claims',$1,true)",[JSON.stringify({sub:ids.dono,session_id:sessao,role:"authenticated",amr:amrDaSenha()})]);
 await c.query("set local role authenticated");
}
async function turno(c:pg.Client,unidade:string){
 await c.query("select public.selecionar_unidade($1)",[unidade]);
}
async function resetA(){await entrar(admin);await turno(admin,ids.lojaA);await admin.query("commit");}
beforeAll(async()=>{
 servidor=await iniciarPostgresReal();admin=await servidor.conectar();a=await servidor.conectar();b=await servidor.conectar();
 await montarCenario(executor(admin));
 await admin.query("insert into public.vinculos(usuario_id,organizacao_id,papel,escopo,inicio) values($1,$2,'dono','organizacao',now()-interval '1 day')",[ids.dono,ids.outraOrganizacao]);
 await admin.query("insert into auth.sessions(id,user_id) values($1,$2)",[sessao,ids.dono]);
 for(const org of [ids.organizacao,ids.outraOrganizacao]){
  await admin.query("set role service_role");
  try{await admin.query("select public.connect_worker_gravar_estoque($1,$2::jsonb)",[org,JSON.stringify({pdvs:[{id:7101,nome:org===ids.organizacao?"PDV A":"PDV B"}],mvno:[{iccid:"8955170110000000011",tipo:"esim"}],estoques:[],falhas:0})]);}
  finally{await admin.query("reset role");}
 }
 await resetA();
},120000);
afterAll(async()=>{for(const c of [a,b,admin])await c?.end().catch(()=>{});await servidor?.parar();});
const ligar="select public.connect_ligar_pdv_no_turno($1,7101,$1) v";
const transferir="select public.connect_transferir_chips_no_turno($1,'esim',7101,'conc-transferir',p_quantidade=>1) v";
const acao="select public.connect_pedir_acao('pdv_inativar','conc-acao','Teste turno',$1::jsonb) v";
async function esperaBloqueio(){
 const pid=(await admin.query<{pid:number}>("select pid from pg_stat_activity where datname=current_database() and application_name='ora5g-pdv-b'")).rows[0]?.pid;
 expect(pid).toBeTruthy();
 await expect.poll(async()=>(await admin.query("select wait_event_type from pg_stat_activity where pid=$1",[pid])).rows[0]?.wait_event_type,{timeout:5000}).toBe("Lock");
}
it("troca de turno não confirmada: os três pedidos esperam e recusam a unidade anterior",async()=>{
 await b.query("set application_name='ora5g-pdv-b'");
 for(const [sql,args] of [[ligar,[ids.lojaA]],[transferir,[ids.lojaA]],[acao,[JSON.stringify({pdv:7101,unidade_do_turno:ids.lojaA})]]] as const){
  await resetA();await entrar(a);await turno(a,ids.lojaOutraOrg);
  await entrar(b);
  const resultado=b.query(sql,[...args]).then(r=>({v:r.rows[0]?.v}),(e:{code:string})=>({erro:e.code}));
  try{await esperaBloqueio();await a.query("commit");expect(await resultado).toEqual({erro:"42501"});}
  finally{await a.query("rollback").catch(()=>{});await resultado;await b.query("rollback").catch(()=>{});}
 }
 expect((await admin.query("select count(*)::int n from public.connect_transferencias_chips")).rows[0]?.n).toBe(0);
 expect((await admin.query("select count(*)::int n from public.connect_acoes")).rows[0]?.n).toBe(0);
 expect((await admin.query("select count(*)::int n from public.connect_pdvs where unidade_id is not null")).rows[0]?.n).toBe(0);
});
it("pedido que fixa o turno primeiro impede troca até confirmar e fica só na rede A",async()=>{
 await resetA();await entrar(a);
 const r=await a.query(transferir,[ids.lojaA]);expect(r.rows[0]?.v).toMatchObject({situacao:"registrada"});
 await entrar(b);
 const trocar=turno(b,ids.lojaOutraOrg);
 try{await esperaBloqueio();await a.query("commit");await trocar;await b.query("commit");}
 finally{await a.query("rollback").catch(()=>{});await trocar.catch(()=>{});await b.query("rollback").catch(()=>{});}
 expect((await admin.query("select organizacao_id from public.connect_transferencias_chips")).rows).toEqual([{organizacao_id:ids.organizacao}]);
});
