// J07/J08: duas decisões da mesma avaria em PostgreSQL 17 descartável (dados fictícios).
import type pg from "pg";
import { afterAll, beforeAll, expect, it } from "vitest";
import { amrDaSenha } from "./banco-de-teste";
import { criarDefeitos, ids, montarCenario } from "./cenario";
import { cat, montarCatalogo } from "./cenario-catalogo";
import { executor, iniciarPostgresReal, type PostgresReal } from "./postgres-real";

let servidor: PostgresReal;
let admin: pg.Client;
let a: pg.Client;
let b: pg.Client;
type Sessao = { usuario: string; sessao: string };
let numero = 0;
beforeAll(async () => {
  servidor = await iniciarPostgresReal();
  admin = await servidor.conectar();
  a = await servidor.conectar();
  b = await servidor.conectar();
  await montarCenario(executor(admin));
  await montarCatalogo(executor(admin));
  await criarDefeitos(executor(admin));
}, 120_000);
afterAll(async () => {
  for (const c of [a,b,admin]) await c?.end().catch(() => {});
  await servidor?.parar();
});
async function abrir(c: pg.Client, s: Sessao) {
  await c.query("begin");
  await c.query("select set_config('request.jwt.claims',$1,true)",[JSON.stringify({sub:s.usuario,session_id:s.sessao,role:"authenticated",amr:amrDaSenha()})]);
  await c.query("set local role authenticated");
}
async function chamada<T>(c: pg.Client,s:Sessao,sql:string,args:unknown[]=[]):Promise<T> {
  await abrir(c,s);
  try {
    const r=await c.query<{v:T}>(sql,args);
    await c.query("commit");
    return r.rows[0]?.v as T;
  } catch(e) {
    await c.query("rollback").catch(()=>{});
    throw e;
  }
}
async function naLoja(usuario:string):Promise<Sessao> {
  const s={usuario,sessao:`5e710000-0000-4000-8000-${String(++numero).padStart(12,"0")}`};
  await admin.query("insert into auth.sessions(id,user_id) values($1,$2)",[s.sessao,s.usuario]);
  await chamada(admin,s,"select public.selecionar_unidade($1) as v",[ids.lojaA]);
  return s;
}
it("a segunda baixa espera e devolve o mesmo movimento, sem perda duplicada",async()=>{
  const ana=await naLoja(ids.vendedorA);
  const dono=await naLoja(ids.dono);
  const outro=await naLoja(ids.dono);
  await chamada(admin,ana,"select public.abrir_caixa(10000,'caixa-A') as v");
  const venda=await chamada<string>(admin,ana,"select public.criar_venda('venda-A') as v");
  const item=await chamada<string>(admin,ana,"select public.adicionar_item($1,$2,null,1,'item-A') as v",[venda,cat.capa]);
  await chamada(admin,ana,"select public.concluir_venda($1,$2::jsonb,'{}'::jsonb,'fim-A') as v",[venda,JSON.stringify([{meio:"dinheiro",valor:7900}])]);
  await chamada(admin,dono,"select public.abrir_caixa(10000,'caixa-D') as v");
  await chamada(admin,dono,"select public.devolver_itens($1,$2::jsonb,$3::jsonb,'Cliente devolveu avariado','devolver-A') as v",[venda,JSON.stringify([{item,quantidade:1,condicao:"avariado"}]),JSON.stringify([{meio:"dinheiro",valor:7900}])]);
  const pedido=(await admin.query<{id:string}>("select transferencia_id as id from privado.avarias_da_devolucao")).rows[0]?.id;
  await chamada(admin,dono,"select public.transferencia_encerrar($1,'cancelada','Fica na origem') as v",[pedido]);
  const reserva=(await admin.query<{id:string}>("select id from public.estoque_reservas where origem='avaria' and situacao='ativa'")).rows[0]?.id;
  expect(reserva).toBeTruthy();
  const sql="select public.avaria_baixar($1,'Descarte definitivo') as v";
  const pid=(await b.query<{pid:number}>("select pg_backend_pid() as pid")).rows[0]?.pid;
  await abrir(a,dono);
  const primeiro=await a.query<{v:string}>(sql,[reserva]);
  await abrir(b,outro);
  const segundo=b.query<{v:string}>(sql,[reserva]);
  let espera=false;
  try {
    for(let i=0;i<200;i++){
      const estado=(await admin.query<{espera:string|null}>("select wait_event_type as espera from pg_stat_activity where pid=$1",[pid])).rows[0]?.espera;
      if(estado==="Lock"){espera=true;break;}
      await new Promise(r=>setTimeout(r,25));
    }
  }finally{
    await a.query("commit");
  }
  expect((await segundo).rows[0]?.v).toBe(primeiro.rows[0]?.v);
  await b.query("commit");
  expect(espera).toBe(true);
  expect((await admin.query("select count(*)::int as n from public.perdas_avaria")).rows).toEqual([{n:1}]);
  expect((await admin.query("select count(*)::int as n from public.estoque_movimentos where tipo='perda' and referencia_tipo='avaria'")).rows).toEqual([{n:1}]);
  expect((await admin.query("select regra from privado.divergencias_estoque()")).rows).toEqual([]);
},30000);
