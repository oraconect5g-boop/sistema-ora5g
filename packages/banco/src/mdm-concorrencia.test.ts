// MDM-F1: concorrência em PostgreSQL 17 descartável, apenas ativos fictícios.
import { randomUUID } from "node:crypto";
import type pg from "pg";
import { afterAll,afterEach,beforeAll,expect,it } from "vitest";
import { amrDaSenha } from "./banco-de-teste";
import { ids,montarCenario } from "./cenario";
import { executor,iniciarPostgresReal,type PostgresReal } from "./postgres-real";

const rpc="select public.mdm_registrar_ativo($1,$2,$3,$4,$5,$6) as v";
type Ativo={id:string;patrimonio:string;plataforma:string;situacao:string};
let servidor:PostgresReal,admin:pg.Client,c1:pg.Client,c2:pg.Client;
const sessao=randomUUID();
async function entrar(c:pg.Client){
  await c.query("begin");
  await c.query("select set_config('request.jwt.claims',$1,true)",[JSON.stringify({sub:ids.dono,session_id:sessao,role:"authenticated",amr:amrDaSenha()})]);
  await c.query("set local role authenticated");
}
beforeAll(async()=>{
  servidor=await iniciarPostgresReal();admin=await servidor.conectar();c1=await servidor.conectar();c2=await servidor.conectar();
  await montarCenario(executor(admin));
  await admin.query("insert into auth.sessions(id,user_id) values($1,$2)",[sessao,ids.dono]);
  await entrar(admin);
  await admin.query("select public.selecionar_unidade($1)",[ids.lojaA]);
  await admin.query("commit");
},120_000);
afterEach(async()=>{for(const c of [c1,c2])await c?.query("rollback");});
afterAll(async()=>{for(const c of [c1,c2,admin])await c?.end();await servidor?.parar();});
const dados=(patrimonio:string,chave:string,plataforma="android")=>[patrimonio,plataforma,"TERMO-FICTICIO",true,chave,ids.lojaA];
async function disputar(primeiro:unknown[],segundo:unknown[]){
  const aPid=(await c1.query<{pid:number}>("select pg_backend_pid() as pid")).rows[0]!.pid;
  const bPid=(await c2.query<{pid:number}>("select pg_backend_pid() as pid")).rows[0]!.pid;
  await entrar(c1);await entrar(c2);
  const a=(await c1.query<{v:Ativo}>(rpc,primeiro)).rows[0]!.v;
  const segunda=c2.query<{v:Ativo}>(rpc,segundo).then(r=>r.rows[0]!.v,(e:{code:string})=>e.code);
  try{
    await expect.poll(async()=>(await admin.query<{bloqueada:boolean}>("select $1::int=any(pg_blocking_pids($2)) as bloqueada",[aPid,bPid])).rows[0]?.bloqueada,{timeout:5000}).toBe(true);
  }finally{await c1.query("commit");}
  const b=await segunda;
  await c2.query(typeof b==="string"?"rollback":"commit");
  return {a,b};
}
async function conta(a:Ativo){
  expect((await admin.query("select id from public.mdm_ativos where patrimonio=$1",[a.patrimonio])).rows).toEqual([{id:a.id}]);
  expect((await admin.query("select count(*)::int n from public.auditoria where acao='mdm.ativo_registrado' and alvo_id=$1",[a.id])).rows).toEqual([{n:1}]);
}
it("replay simultâneo da mesma chave e payload espera e devolve o mesmo ID",async()=>{
  const d=dados("FICTICIO-001",randomUUID());const {a,b}=await disputar(d,d);
  expect(b).toEqual(a);await conta(a);
});
it("mesma chave, payload diferente: segundo espera e recebe OR004",async()=>{
  const k=randomUUID();const {a,b}=await disputar(dados("FICTICIO-002",k),dados("FICTICIO-002",k,"apple"));
  expect(b).toBe("OR004");await conta(a);
});
it("chaves diferentes e mesmo patrimônio: uma inscrição local declarada e 23505",async()=>{
  const {a,b}=await disputar(dados("FICTICIO-003",randomUUID()),dados("FICTICIO-003",randomUUID()));
  expect(b).toBe("23505");await conta(a);
});

async function turno(c:pg.Client,unidade:string){await c.query("select public.selecionar_unidade($1)",[unidade]);}
async function resetA(){await entrar(admin);await turno(admin,ids.lojaA);await admin.query("commit");}
async function esperaBloqueio(a:pg.Client){
  const aPid=(await a.query<{pid:number}>("select pg_backend_pid() as pid")).rows[0]!.pid;
  // PID de b é obtido antes do pedido pendente; consultar via admin.
  const bPid=(await admin.query<{pid:number}>("select pid from pg_stat_activity where datname=current_database() and application_name='ora5g-mdm-turno-b'")).rows[0]?.pid;
  expect(bPid).toBeTruthy();
  await expect.poll(async()=>(await admin.query<{bloqueada:boolean}>("select $1::int=any(pg_blocking_pids($2)) as bloqueada",[aPid,bPid])).rows[0]?.bloqueada,{timeout:5000}).toBe(true);
}
it("troca de unidade em curso bloqueia cadastro anterior e recusa sem registro",async()=>{
  await resetA();await c2.query("set application_name='ora5g-mdm-turno-b'");
  const d=dados("FICTICIO-TURNO-001",randomUUID());
  await entrar(c1);await turno(c1,ids.lojaB);await entrar(c2);
  const r=c2.query(rpc,d).then(v=>({v:v.rows[0]?.v}),(e:{code:string})=>({erro:e.code}));
  try{await esperaBloqueio(c1);await c1.query("commit");expect(await r).toEqual({erro:"42501"});}
  finally{await c1.query("rollback");await r;await c2.query("rollback");}
  expect((await admin.query("select count(*)::int n from public.mdm_ativos where patrimonio=$1",[d[0]])).rows).toEqual([{n:0}]);
});
it("cadastro que fixa o turno primeiro mantém origem e bloqueia troca até confirmar",async()=>{
  await resetA();await c2.query("set application_name='ora5g-mdm-turno-b'");
  const d=dados("FICTICIO-TURNO-002",randomUUID());
  await entrar(c1);const ativo=(await c1.query<{v:Ativo}>(rpc,d)).rows[0]!.v;
  await entrar(c2);
  const r=turno(c2,ids.lojaB);
  try{await esperaBloqueio(c1);await c1.query("commit");await r;await c2.query("commit");}
  finally{await c1.query("rollback");await r.catch(()=>{});await c2.query("rollback");}
  expect((await admin.query("select unidade_id from public.mdm_ativos where id=$1",[ativo.id])).rows).toEqual([{unidade_id:ids.lojaA}]);
  await conta(ativo);
});
