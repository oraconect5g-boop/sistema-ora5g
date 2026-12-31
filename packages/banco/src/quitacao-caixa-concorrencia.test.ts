import { randomUUID } from "node:crypto";
import type pg from "pg";
import { afterAll,afterEach,beforeAll,expect,it } from "vitest";
import { amrDaSenha,reversao } from "./banco-de-teste";
import { ids,montarCenario } from "./cenario";
import { executor,iniciarPostgresReal,type PostgresReal } from "./postgres-real";
type Sessao={usuario:string;sessao:string};
let srv:PostgresReal, admin:pg.Client,a:pg.Client,b:pg.Client;
let p1:number,p2:number;
const pedir="select public.caixa_pedir_saida_classificada(4000,'Parcela do motoboy',$1,'conta',$2) as v";
const quitar="select public.caixa_quitar_conta($1,$2,4000,$3,$4,$5) as v";
// O pagamento externo usa a mesma data de negócio do RPC, não o fuso da conexão do CI.
const pagar="select public.conta_pagar_pagar($1,(now() at time zone 'America/Sao_Paulo')::date,4000,'PIX externo') as v";
async function abrir(c:pg.Client,s:Sessao,amr=amrDaSenha()){await c.query("begin");await c.query("select set_config('request.jwt.claims',$1,true)",[JSON.stringify({sub:s.usuario,session_id:s.sessao,role:"authenticated",amr})]);await c.query("set local role authenticated");}
async function como(s:Sessao,sql:string,args:unknown[]=[]){await abrir(admin,s);try{const r=await admin.query(sql,args);await admin.query("commit");return r.rows[0]?.v;}catch(e){await admin.query("rollback");throw e;}}
async function entrar(usuario:string,unidade:string){const s={usuario,sessao:randomUUID()};await admin.query("insert into auth.sessions(id,user_id) values($1,$2)",[s.sessao,s.usuario]);expect(await como(s,"select public.selecionar_unidade($1) as v",[unidade])).toBe(true);return s;}
beforeAll(async()=>{srv=await iniciarPostgresReal();admin=await srv.conectar();a=await srv.conectar();b=await srv.conectar();await montarCenario(executor(admin));p1=(await a.query("select pg_backend_pid() as v")).rows[0]?.v;p2=(await b.query("select pg_backend_pid() as v")).rows[0]?.v;},120000);
afterEach(async()=>{for(const c of [a,b])await c.query("rollback").catch(()=>{});});
afterAll(async()=>{for(const c of [a,b,admin])await c?.end().catch(()=>{});await srv?.parar();});
const dinheiro=async(caixa:string)=>(await admin.query("select privado.dinheiro_no_caixa($1)::int as v",[caixa])).rows[0]?.v;
async function conta(dono:Sessao,unidade:string|null){const cat=(await admin.query("select id from public.contas_pagar_categorias where organizacao_id=$1 and nome='Outras'",[ids.organizacao])).rows[0]?.id;const venc=(await admin.query("select ((now() at time zone 'America/Sao_Paulo')::date+3)::text as v")).rows[0]?.v;const grupo=await como(dono,"select public.conta_pagar_lancar($1::jsonb,$2) as v",[JSON.stringify({categoria:cat,descricao:"Conta fictícia",valor:4000,forma:"unica",vencimento:venc,unidade}),randomUUID()]);return (await admin.query("select id,vencimento::text as venc,atualizada_em::text as versao from public.contas_a_pagar where grupo_id=$1",[grupo])).rows[0];}
async function aguarda(){await expect.poll(async()=>(await admin.query("select $1::int=any(pg_blocking_pids($2)) as v",[p1,p2])).rows[0]?.v,{timeout:5000}).toBe(true);}
it("D037 data de negócio distingue a virada UTC da meia-noite de São Paulo",async()=>{
 const r=await admin.query(`select
   ('2026-12-31T01:00:00Z'::timestamptz at time zone 'UTC')::date::text as utc,
   ('2026-12-31T01:00:00Z'::timestamptz at time zone 'America/Sao_Paulo')::date::text as negocio,
   ('2026-12-31T03:00:00Z'::timestamptz at time zone 'America/Sao_Paulo')::date::text as virada`);
 expect(r.rows).toEqual([{utc:"2026-12-31",negocio:"2026-12-30",virada:"2026-12-31"}]);
});
it("D037 duas saídas com a mesma parcela: uma quitação, outra espera e recusa; externo também recusa",async()=>{
 const ana=await entrar(ids.vendedorA,ids.lojaA), dono=await entrar(ids.dono,ids.lojaA), dono2=await entrar(ids.dono,ids.lojaA);
 const caixa=await como(ana,"select public.abrir_caixa(10000,$1) as v",[randomUUID()]);
 const c=await conta(dono,ids.lojaA), p1=await como(ana,pedir,[randomUUID(),ids.lojaA]), p2=await como(ana,pedir,[randomUUID(),ids.lojaA]);
 const arg=(p:string)=>[p,c.id,c.venc,c.versao,ids.lojaA];
 await abrir(a,dono); expect((await a.query(quitar,arg(p1))).rows[0]?.v).toBe("autorizada");
 await abrir(b,dono2); const tentativa=b.query(quitar,arg(p2)).then(()=>null,(e:{code:string})=>e.code);
 try{await aguarda();}finally{await a.query("commit");}
 expect(await tentativa).toBe("22023");await b.query("rollback");expect(await dinheiro(caixa)).toBe(6000);
 expect(await como(dono,quitar,arg(p1))).toBe("autorizada");
 await expect(como(dono,pagar,[c.id])).rejects.toMatchObject({code:"OR030"});
 const c2=await conta(dono,ids.lojaA);
 // O dia seguinte comercial é inválido, mesmo quando já virou o dia em UTC.
 const estadoC2=async()=> (await admin.query("select situacao,paga_em,valor_pago_centavos,referencia_pagamento from public.contas_a_pagar where id=$1",[c2.id])).rows;
 const antesFuturo=await estadoC2();
 await expect(como(dono,"select public.conta_pagar_pagar($1,(now() at time zone 'America/Sao_Paulo')::date+1,4000,'PIX futuro') as v",[c2.id])).rejects.toMatchObject({code:"22023"});
 expect(await estadoC2()).toEqual(antesFuturo);expect(await dinheiro(caixa)).toBe(6000);
 await abrir(a,dono);expect((await a.query(pagar,[c2.id])).rows[0]?.v).toBe(true);
 await abrir(b,dono2);const externa=b.query(quitar,[p2,c2.id,c2.venc,c2.versao,ids.lojaA]).then(()=>null,(e:{code:string})=>e.code);
 try{await aguarda();}finally{await a.query("commit");}
 expect(await externa).toBe("22023");await b.query("rollback");expect(await dinheiro(caixa)).toBe(6000);
 const central=await conta(dono,null);await expect(como(dono,quitar,[p2,central.id,central.venc,central.versao,ids.lojaA])).rejects.toMatchObject({code:"P0002"});
 await expect(como(dono,quitar,[p2,c.id,c.venc,c.versao,ids.lojaB])).rejects.toMatchObject({code:"42501"});
 expect((await admin.query("select count(*)::int n from public.caixa_saidas where conta_pagar_id is not null")).rows).toEqual([{n:1}]);
 await admin.query("begin");try{await expect(admin.query(reversao("20261230213000_quitacao_conta_no_caixa.sql"))).rejects.toMatchObject({code:"55000"});}finally{await admin.query("rollback");}
 expect(await dinheiro(caixa)).toBe(6000);
 expect(await como(ana,"select public.caixa_cancelar_saida($1) as v",[p2])).toBe(true);
 const c3=await conta(dono,ids.lojaA), p3=await como(ana,pedir,[randomUUID(),ids.lojaA]);
 await abrir(a,dono);expect((await a.query(quitar,[p3,c3.id,c3.venc,c3.versao,ids.lojaA])).rows[0]?.v).toBe("autorizada");
 await abrir(b,ana);const fechar=b.query("select esperado::int,diferenca::int from public.fechar_caixa(2000,null)");
 try{await aguarda();}finally{await a.query("commit");}
 expect((await fechar).rows).toEqual([{esperado:2000,diferenca:0}]);await b.query("commit");
 expect(await dinheiro(caixa)).toBe(2000);
});

it("D037 confirmação recente expira em espera real da conta e do replay da saída",async()=>{
 const ana=await entrar(ids.vendedorAB,ids.lojaA),dono=await entrar(ids.dono,ids.lojaA);
 const caixa=await como(ana,"select public.abrir_caixa(10000,$1) as v",[randomUUID()]);
 for(const replay of [false,true]){
  const c=await conta(dono,ids.lojaA),p=await como(ana,pedir,[randomUUID(),ids.lojaA]);
  const args=[p,c.id,c.venc,c.versao,ids.lojaA];
  if(replay) expect(await como(dono,quitar,args)).toBe("autorizada");
  const estado=async()=>({conta:(await admin.query("select situacao,paga_em,referencia_pagamento from public.contas_a_pagar where id=$1",[c.id])).rows,
    saida:(await admin.query("select situacao,movimento_id,conta_pagar_id from public.caixa_saidas where id=$1",[p])).rows,
    movimentos:(await admin.query("select count(*)::int as n from public.caixa_movimentos where caixa_id=$1",[caixa])).rows,
    gaveta:await dinheiro(caixa)});
  const antes=await estado();
  await a.query("begin");
  if(replay) await a.query("select id from public.caixa_saidas where id=$1 for update",[p]);
  else await a.query("select id from public.contas_a_pagar where id=$1 for update",[c.id]);
  const amr=amrDaSenha(1797);await abrir(b,dono,amr);
  const tenta=b.query(quitar,args).then(()=>null,(e:{code:string})=>e.code);
  try{
   await aguarda();
   await expect.poll(async()=>(await admin.query("select clock_timestamp()>to_timestamp($1::bigint)+interval '30 minutes' as v",[amr[0]!.timestamp])).rows[0]?.v,{timeout:5000}).toBe(true);
  }finally{await a.query("commit");}
  expect(await tenta).toBe("OR033");await b.query("rollback");expect(await estado()).toEqual(antes);
 }
},15000);
