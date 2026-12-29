// Duas conexões PostgreSQL real descartável disputam a mesma recepção; só uma obtém cifra.
import {randomUUID} from "node:crypto";
import type pg from "pg";
import {afterAll,beforeAll,expect,it} from "vitest";
import {amrDaSenha} from "./banco-de-teste";
import {ids,montarCenario} from "./cenario";
import {executor,iniciarPostgresReal,type PostgresReal} from "./postgres-real";
let servidor:PostgresReal,admin:pg.Client,a:pg.Client,b:pg.Client;
const desktop=randomUUID(),celular=randomUUID();
async function entrar(c:pg.Client,s:string){
  await c.query("begin");
  await c.query("select set_config('request.jwt.claims',$1,true)",[JSON.stringify({sub:ids.dono,session_id:s,role:"authenticated",amr:amrDaSenha()})]);
  await c.query("set local role authenticated");
}
beforeAll(async()=>{
  servidor=await iniciarPostgresReal();admin=await servidor.conectar();a=await servidor.conectar();b=await servidor.conectar();
  await montarCenario(executor(admin));
  await admin.query("insert into auth.sessions(id,user_id) values($1,$2),($3,$2)",[desktop,ids.dono,celular]);
  for(const s of [desktop,celular]){await entrar(admin,s);await admin.query("select public.selecionar_unidade($1)",[ids.lojaA]);await admin.query("commit");}
},120000);
afterAll(async()=>{for(const c of [a,b,admin])await c?.end();await servidor?.parar();});
const rpc="select public.transferencia_leitura($1,$2::jsonb) as v";
const criar={chave:"a".repeat(64),receber:"b".repeat(64),rascunho:"c".repeat(64),origem:ids.lojaA,destino:ids.lojaB};
const cifra="1".repeat(24)+"."+"2".repeat(40);
it("duas recepções concorrentes: lock observado, só a primeira recebe, segundo replay recusado",async()=>{
  await entrar(admin,desktop);
  await admin.query(rpc,["criar",JSON.stringify(criar)]);
  await admin.query("commit");
  await entrar(admin,celular);
  expect((await admin.query(rpc,["enviar",JSON.stringify({chave:criar.chave,cifra})])).rows[0]?.v).toEqual({estado:"enviada"});
  await admin.query("commit");
  const apid=(await a.query<{pid:number}>("select pg_backend_pid() as pid")).rows[0]!.pid;
  const bpid=(await b.query<{pid:number}>("select pg_backend_pid() as pid")).rows[0]!.pid;
  await entrar(a,desktop);await entrar(b,desktop);
  const args=["ler",JSON.stringify({chave:criar.receber,rascunho:criar.rascunho})];
  expect((await a.query(rpc,args)).rows[0]?.v).toEqual({estado:"recebida",cifra});
  const segundo=b.query(rpc,args).then(r=>({v:r.rows[0]?.v}),(e:{code:string})=>({erro:e.code}));
  try{
    await expect.poll(async()=>(await admin.query<{bloq:boolean}>("select $1::int=any(pg_blocking_pids($2)) as bloq",[apid,bpid])).rows[0]?.bloq,{timeout:5000}).toBe(true);
  }finally{await a.query("commit");}
  expect(await segundo).toEqual({erro:"42501"});
  await b.query("rollback");
  expect((await admin.query<{n:number}>("select count(*)::int as n from privado.transferencia_leitura_temporaria")).rows[0]?.n).toBe(0);
});
