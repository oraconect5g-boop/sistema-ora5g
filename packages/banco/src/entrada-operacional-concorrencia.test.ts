import { randomUUID } from "node:crypto";
import type pg from "pg";
import { afterAll, afterEach, beforeAll, expect, it } from "vitest";
import { amrDaSenha, reversao } from "./banco-de-teste";
import { ids, montarCenario } from "./cenario";
import { executor, iniciarPostgresReal, type PostgresReal } from "./postgres-real";

type Sessao = { usuario:string; sessao:string };
let srv: PostgresReal, admin: pg.Client, a: pg.Client, b: pg.Client;
const registrar="select public.entrada_operacional_registrar($1) as v";
const atual="select public.entrada_operacional_atual($1) as v";
const selecionar="select public.selecionar_unidade($1) as v";
async function abrir(c:pg.Client,s:Sessao){
  await c.query("begin");
  await c.query("select set_config('request.jwt.claims',$1,true)",[JSON.stringify({sub:s.usuario,session_id:s.sessao,role:"authenticated",amr:amrDaSenha()})]);
  await c.query("set local role authenticated");
}
async function como(s:Sessao, sql:string,args:unknown[]=[]){
  await abrir(admin,s);
  try { const r=await admin.query(sql,args); await admin.query("commit"); return r.rows[0]?.v; }
  catch(e){ await admin.query("rollback"); throw e; }
}
async function sessao(usuario:string,unidade:string){
  const s={usuario,sessao:randomUUID()};
  await admin.query("insert into auth.sessions(id,user_id) values($1,$2)",[s.sessao,s.usuario]);
  expect(await como(s,selecionar,[unidade])).toBe(true); return s;
}
const total=async()=>Number((await admin.query("select count(*) n from privado.entradas_operacionais")).rows[0]?.n);
beforeAll(async()=>{srv=await iniciarPostgresReal(); admin=await srv.conectar(); a=await srv.conectar(); b=await srv.conectar(); await montarCenario(executor(admin));},120000);
afterEach(async()=>{for(const c of [a,b]) await c.query("rollback").catch(()=>{});});
afterAll(async()=>{for(const c of [a,b,admin]) await c?.end().catch(()=>{}); await srv?.parar();});
it("duplo clique na mesma sessão espera e grava apenas um evento; troca de pessoa/caixa nunca marca automaticamente",async()=>{
  const aa=await sessao(ids.vendedorA,ids.lojaA);
  const bb=await sessao(ids.vendedorAB,ids.lojaA);
  expect(await total()).toBe(0);
  expect(await como(aa,atual,[ids.lojaA])).toEqual({estado:"sem_entrada"});
  await abrir(a,aa); const r=(await a.query(registrar,[ids.lojaA])).rows[0]?.v;
  expect(r).toMatchObject({estado:"registrada",registrada_em:expect.any(String)});
  const p1=(await a.query("select pg_backend_pid() as pid")).rows[0]?.pid;
  const p2=(await b.query("select pg_backend_pid() as pid")).rows[0]?.pid;
  await abrir(b,aa); const segunda=b.query(registrar,[ids.lojaA]);
  try { await expect.poll(async()=>(await admin.query("select $1::int=any(pg_blocking_pids($2)) as v",[p1,p2])).rows[0]?.v,{timeout:5000}).toBe(true); }
  finally{await a.query("commit");}
  expect((await segunda).rows[0]?.v).toEqual(r); await b.query("commit");
  expect(await total()).toBe(1);
  expect(await como(aa,atual,[ids.lojaA])).toEqual(r);
  await como(aa,"select public.abrir_caixa(0,$1) as v",[randomUUID()]);
  await como(aa,"select * from public.fechar_caixa(0,'Troca de operador')");
  expect(await total()).toBe(1);
  expect(await como(bb,atual,[ids.lojaA])).toEqual({estado:"sem_entrada"});
  await como(bb,registrar,[ids.lojaA]); expect(await total()).toBe(2);
  const nova=await sessao(ids.vendedorAB,ids.lojaA);
  expect(await como(nova,atual,[ids.lojaA])).toEqual({estado:"sem_entrada"});
  expect(await total()).toBe(2);
  expect((await admin.query("select usuario_id,unidade_id from public.auditoria where acao='equipe.entrada_operacional' order by id")).rows).toEqual([{usuario_id:aa.usuario,unidade_id:ids.lojaA},{usuario_id:bb.usuario,unidade_id:ids.lojaA}]);
  await expect(como(bb,registrar,[ids.lojaB])).rejects.toMatchObject({code:"42501"});
  await admin.query("update auth.sessions set created_at=now()-interval '13 hours' where id=$1",[nova.sessao]);
  await expect(como(nova,registrar,[ids.lojaA])).rejects.toMatchObject({code:"42501"});
  expect(await total()).toBe(2);
  const gerente=await sessao(ids.gerenteB,ids.lojaB);
  await expect(como(gerente,registrar,[ids.lojaB])).rejects.toMatchObject({code:"42501"});
  const dono=await sessao(ids.dono,ids.lojaA);
  await expect(como(dono,registrar,[ids.lojaA])).rejects.toMatchObject({code:"42501"});
  expect(await como(dono,"select count(*)::int as v from public.auditoria where acao='equipe.entrada_operacional'",[])).toBe(2);
  expect(await como(gerente,"select count(*)::int as v from public.auditoria where acao='equipe.entrada_operacional'",[])).toBe(0);
  await expect(como(aa,"select count(*)::int as v from privado.entradas_operacionais",[])).rejects.toMatchObject({code:"42501"});
  expect(await total()).toBe(2);
  await admin.query("begin");
  try { await expect(admin.query(reversao("20261230172000_entrada_operacional_vendedor.sql"))).rejects.toMatchObject({code:"55000"}); }
  finally { await admin.query("rollback"); }
  expect(await total()).toBe(2);
});

it("a fila da entrada ou replay expira em auth.sessions.not_after durante a espera, sem novo fato",async()=>{
  const vendedor=ids.vendedorA;
  const inicial=await total();
  for(const replay of [false,true]) {
    const s=await sessao(vendedor,ids.lojaA);
    if(replay) await como(s,registrar,[ids.lojaA]);
    const antes=await total();
    const auditoriaAntes=(await admin.query("select count(*)::int n from public.auditoria where acao='equipe.entrada_operacional'")).rows[0]?.n;
    await admin.query("update auth.sessions set not_after=clock_timestamp()+interval '3 seconds' where id=$1",[s.sessao]);
    await a.query("begin");
    await a.query("select pg_advisory_xact_lock(privado.trava_da_chave('equipe_caixa',$1::uuid,$2))",[ids.organizacao,vendedor]);
    const p1=(await a.query("select pg_backend_pid() as pid")).rows[0]?.pid;
    const p2=(await b.query("select pg_backend_pid() as pid")).rows[0]?.pid;
    await abrir(b,s);
    const tentativa=b.query(registrar,[ids.lojaA]).then(r=>({v:r.rows[0]?.v}),(e:{code:string})=>({codigo:e.code}));
    try {
      await expect.poll(async()=>(await admin.query("select $1::int=any(pg_blocking_pids($2)) as v",[p1,p2])).rows[0]?.v,{timeout:2000}).toBe(true);
      await expect.poll(async()=>(await admin.query("select not_after<=clock_timestamp() as v from auth.sessions where id=$1",[s.sessao])).rows[0]?.v,{timeout:5000}).toBe(true);
    } finally { await a.query("commit"); }
    expect(await tentativa).toEqual({codigo:"42501"}); await b.query("rollback");
    expect(await total()).toBe(antes);
    expect((await admin.query("select count(*)::int n from public.auditoria where acao='equipe.entrada_operacional'")).rows[0]?.n).toBe(auditoriaAntes);
  }
  expect(await total()).toBe(inicial+1);
  const limites=(await admin.query(`select privado.turno_valido('2026-11-09 18:00-03','2026-11-09 23:59:59-03') as antes,
    privado.turno_valido('2026-11-09 18:00-03','2026-11-10 00:00-03') as depois`)).rows[0];
  expect(limites).toEqual({antes:true,depois:false});
  expect(await total()).toBe(inicial+1);
},15000);
