// PostgreSQL 17 descartável: concorrência real de alias, cadastro e importação (somente dados fictícios).
import { randomUUID } from "node:crypto";
import type pg from "pg";
import { afterAll,afterEach,beforeAll,expect,it } from "vitest";
import { amrDaSenha } from "./banco-de-teste";
import { ids,montarCenario } from "./cenario";
import { cat,montarCatalogo } from "./cenario-catalogo";
import { executor,iniciarPostgresReal,type PostgresReal } from "./postgres-real";

let servidor:PostgresReal,admin:pg.Client,a:pg.Client,b:pg.Client;
const sessao=randomUUID(), sessaoAdmin=randomUUID();
const LIGAR="select public.catalogo_ligar_embalagem($1,$2,$3,true) as v";
const SALVAR="select public.catalogo_salvar_variante($1,null,$2,$2,null,null,$3,0,true,'Teste concorrente') as v";
const APLICAR="select public.importacao_aplicar($1,'Teste lote',1) as v";
async function entrar(c:pg.Client, adm=false) {
  await c.query("begin");
  await c.query("select set_config('request.jwt.claims',$1,true)",[JSON.stringify({sub:adm?ids.administrador:ids.dono,session_id:adm?sessaoAdmin:sessao,role:"authenticated",amr:amrDaSenha()})]);
  await c.query("set local role authenticated");
}
beforeAll(async()=>{
  servidor=await iniciarPostgresReal();admin=await servidor.conectar();a=await servidor.conectar();b=await servidor.conectar();
  await montarCenario(executor(admin));await montarCatalogo(executor(admin));
  await admin.query("insert into auth.sessions(id,user_id) values($1,$2),($3,$4)",[sessao,ids.dono,sessaoAdmin,ids.administrador]);
  for(const adm of [false,true]) { await entrar(admin,adm);await admin.query("select public.selecionar_unidade($1)",[ids.lojaA]);await admin.query("commit"); }
},120000);
afterEach(async()=>{ for(const c of [a,b]) await c?.query("rollback"); });
afterAll(async()=>{for(const c of [a,b,admin]) await c?.end();await servidor?.parar();});
type Acao=[string,unknown[]];
const alias=(codigo:string):Acao=>[LIGAR,[cat.capa,codigo,ids.lojaA]];
const principal=(codigo:string,sku:string):Acao=>[SALVAR,[cat.produtoChip,sku,codigo]];
async function disputar(primeiro:Acao,segundo:Acao) {
  const apid=(await a.query<{pid:number}>("select pg_backend_pid() as pid")).rows[0]!.pid;
  const bpid=(await b.query<{pid:number}>("select pg_backend_pid() as pid")).rows[0]!.pid;
  await entrar(a);await entrar(b);
  const feita=await a.query(...primeiro);
  const segunda=b.query(...segundo).then(r=>({v:r.rows[0]?.v}),(e:{code:string})=>({erro:e.code}));
  try{
    await expect.poll(async()=>(await admin.query<{bloqueada:boolean}>("select $1::int=any(pg_blocking_pids($2)) as bloqueada",[apid,bpid])).rows[0]?.bloqueada,{timeout:5000}).toBe(true);
  } finally { await a.query("commit"); }
  const r=await segunda;
  await b.query("erro" in r?"rollback":"commit");
  expect(feita.rows[0]?.v).toBeTruthy();
  expect(r).toEqual({erro:"23505"});
}
async function previ(codigo:string,sku:string):Promise<Acao> {
  const linha={numero:2,sku,nome:sku,produto:null,tipo:"acessorio",categoria:"Acessórios",marca:null,codigo_barras:codigo,cor:null,capacidade:null,preco:null,custo:null,erros:[]};
  await entrar(admin,true);
  const r=await admin.query<{v:{id:string;totais:{erro:number}}}>("select public.importacao_catalogo_previa($1,$2,$3,$4::jsonb,$5::jsonb) as v",[ids.organizacao,sku+".csv",randomUUID().replaceAll("-","").repeat(2),JSON.stringify({sku:0,nome:1,preco:2}),JSON.stringify([linha])]);
  await admin.query("commit");expect(r.rows[0]!.v.totais.erro).toBe(0);
  return [APLICAR,[r.rows[0]!.v.id]];
}
async function proprietarios(codigo:string,esperado:string) {
  const r=await admin.query<{v:string}>("select id as v from public.variantes where organizacao_id=$1 and codigo_barras=$2 union select variante_id as v from public.variante_codigos_externos where organizacao_id=$1 and canal='embalagem' and codigo=$2 and desligado_em is null",[ids.organizacao,codigo]);
  expect(r.rows).toEqual([{v:esperado}]);
}
it("alias e criação de principal simultâneos: alias ganha, tentativa principal espera e falha",async()=>{
  const cod="0000000999991"; await disputar(alias(cod),principal(cod,"CONC-PR1"));await proprietarios(cod,cat.capa);
});
it("principal e alias simultâneos: principal ganha, alias espera e falha",async()=>{
  const cod="0000000999992"; await disputar(principal(cod,"CONC-PR2"),alias(cod));
  const id=(await admin.query<{id:string}>("select id from public.variantes where sku='CONC-PR2'")).rows[0]!.id;await proprietarios(cod,id);
});
it("alias e importação simultâneos: alias ganha, aplicação espera e não cria item",async()=>{
  const cod="0000000999993";const imp=await previ(cod,"CONC-IMP1");
  await disputar(alias(cod),imp);await proprietarios(cod,cat.capa);
  expect((await admin.query("select id from public.variantes where sku='CONC-IMP1'")).rows).toEqual([]);
});
it("importação e alias simultâneos: importação ganha, alias espera e falha",async()=>{
  const cod="0000000999994";const imp=await previ(cod,"CONC-IMP2");await disputar(imp,alias(cod));
  const id=(await admin.query<{id:string}>("select id from public.variantes where sku='CONC-IMP2'")).rows[0]!.id;await proprietarios(cod,id);
});
