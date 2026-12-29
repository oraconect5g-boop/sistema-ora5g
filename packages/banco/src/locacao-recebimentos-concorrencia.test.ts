// PostgreSQL 17 descartável, duas conexões reais, sem rede externa nem credenciais comerciais.
import type pg from "pg";
import { afterAll, afterEach, beforeAll, expect, it } from "vitest";
import { amrDaSenha,comDigitoLuhn,type Amr } from "./banco-de-teste";
import { ids, montarCenario } from "./cenario";
import { cat, itens, montarCatalogo } from "./cenario-catalogo";
import { executor, iniciarPostgresReal, type PostgresReal } from "./postgres-real";

type Sessao={usuario:string;sessao:string};
type Resultado={id:string;repetida:boolean;valor_centavos:number;parcelas:number};
let servidor:PostgresReal,admin:pg.Client,a:pg.Client,b:pg.Client;
let dono:Sessao,ana:Sessao,caixa:string,hoje:string;
let c1:string,c2:string,bpid:number;
const GRUPO="select public.locacao_recebimento_agrupado($1,$2,$3,$4,$5::date,$6::uuid[]) as v";
const INDIVIDUAL="select public.locacao_parcela_baixar($1,$2,$3,$4,$5::date) as v";
async function abrir(c:pg.Client,s:Sessao,amr:Amr=amrDaSenha()){
  await c.query("begin");
  await c.query("select set_config('request.jwt.claims',$1,true)",[JSON.stringify({sub:s.usuario,session_id:s.sessao,role:"authenticated",amr})]);
  await c.query("set local role authenticated");
}
async function chamar<T>(c:pg.Client,s:Sessao,sql:string,params:unknown[]):Promise<T>{
  await abrir(c,s);
  try{
    const r=(await c.query<{v:T}>(sql,params)).rows[0]?.v as T;
    await c.query("commit");return r;
  }catch(e){await c.query("rollback");throw e;}
}
async function sessao(usuario:string,sufixo:string,unidade=ids.lojaA){
  const s={usuario,sessao:"4e720000-0000-4000-8000-"+sufixo.padStart(12,"0")};
  await admin.query("insert into auth.sessions(id,user_id) values($1,$2)",[s.sessao,usuario]);
  await chamar(admin,s,"select public.selecionar_unidade($1) as v",[unidade]);
  return s;
}
async function esperarTrava(){
  for(let i=0;i<400;i++){
    const r=(await admin.query<{espera:string}>("select wait_event_type as espera from pg_stat_activity where pid=$1",[bpid])).rows[0];
    if(r?.espera==="Lock")return;
    await new Promise(r=>setTimeout(r,25));
  }
  throw new Error("a segunda conexão não esperou a trava");
}
const ler=async<T>(sql:string,params:unknown[]=[]) => (await admin.query<{v:T}>(sql,params)).rows[0]?.v as T;
const parcelas=async(c:string,numeros:number[]) => (await admin.query<{id:string}>("select id from public.locacao_parcelas where contrato_id=$1 and tipo='mensalidade' and numero=any($2::int[]) order by numero",[c,numeros])).rows.map(r=>r.id);
const saldo=()=>ler<number>("select coalesce(sum(valor_centavos),0)::int as v from public.caixa_movimentos where caixa_id=$1 and meio='dinheiro'",[caixa]);
async function disputa<T>(primeiroSql:string,primeiros:unknown[],segundoSql:string,segundos:unknown[]){
  await abrir(a,dono);
  const primeiro=(await a.query(primeiroSql,primeiros)).rows[0]?.v;
  await abrir(b,dono);
  const segundo=b.query<{v:T}>(segundoSql,segundos).then(r=>({ok:r.rows[0]?.v}),e=>({erro:(e as {code?:string}).code}));
  try{await esperarTrava();await a.query("commit");}
  catch(e){await a.query("rollback");await segundo;await b.query("rollback");throw e;}
  const fim=await segundo;
  await b.query("erro" in fim?"rollback":"commit");
  return {primeiro,fim};
}
beforeAll(async()=>{
  servidor=await iniciarPostgresReal();
  admin=await servidor.conectar();a=await servidor.conectar();b=await servidor.conectar();
  bpid=(await b.query<{pid:number}>("select pg_backend_pid() as pid")).rows[0]!.pid;
  await montarCenario(executor(admin));await montarCatalogo(executor(admin));
  dono=await sessao(ids.dono,"1");ana=await sessao(ids.vendedorA,"2");
  caixa=await chamar(admin,dono,"select public.abrir_caixa(10000,'loc-conc-caixa') as v",[]);
  const plano=await chamar<string>(admin,dono,"select public.locacao_plano_salvar(null,$1::jsonb,'Plano sintético') as v",[JSON.stringify({nome:"Plano concorrência",variante_id:cat.aparelho,valor_mensal_centavos:9990,caucao_centavos:20000,prazo_meses:12,versao_contrato:"v1"})]);
  const cliente=(await chamar<{id:string}>(admin,ana,"select public.cliente_salvar(null,$1::jsonb,null,'loc-conc-cli') as v",[JSON.stringify({tipo:"pessoa_fisica",nome:"Cliente Fictício",telefone:"41987654321"})])).id;
  const criar=async(item:string,n:number)=>{
    const c=await chamar<{id:string}>(admin,ana,"select public.locacao_contrato_criar($1,$2,$3,10,$4) as v",[cliente,plano,item,"loc-conc-proposta-"+n]);
    const f=await chamar<{credito:{etag:string}}>(admin,dono,"select public.locacao_contrato($1) as v",[c.id]);
    await chamar(admin,dono,"select public.locacao_credito_decidir($1,'aprovada','Aprovação fictícia',$2) as v",[c.id,f.credito.etag]);
    await chamar(admin,ana,"select public.locacao_contrato_entregar($1,'assinatura-ficticia',$2::jsonb) as v",[c.id,JSON.stringify({meio:"pix",referencia:"LOC-CONC-ENTRADA-"+n,valor_centavos:29990})]);
    return c.id;
  };
  c1=await criar(itens.a1,1);c2=await criar(itens.a2,2);
  hoje=await ler<string>("select privado.locacao_hoje()::text as v");
},120000);
afterEach(async()=>{for(const c of [a,b])await c?.query("rollback").catch(()=>{});});
afterAll(async()=>{for(const c of [a,b,admin])await c?.end().catch(()=>{});await servidor?.parar();});

it("dois cliques concorrentes no mesmo grupo geram um recebimento e uma entrada no caixa",async()=>{
  const idsP=await parcelas(c1,[2,3]),antes=await saldo();
  const args=[c1,"dinheiro","LOC-CONC-GRUPO",19980,hoje,idsP];
  const r=await disputa<Resultado>(GRUPO,args,GRUPO,args);
  expect(r.primeiro).toMatchObject({repetida:false,parcelas:2});
  expect(r.fim).toEqual({ok:{...r.primeiro,repetida:true}});
  expect(await saldo()).toBe(antes+19980);
  expect(await ler<number>("select count(*)::int as v from privado.locacao_recebimentos where referencia='LOC-CONC-GRUPO'")).toBe(1);
});
it("baixa individual e agrupada disputam a mesma obrigação; a segunda não quita a outra parcela",async()=>{
  const ps=await parcelas(c1,[4,5]);
  const r=await disputa<Resultado>(INDIVIDUAL,[ps[0],"pix","LOC-CONC-INDIVIDUAL",9990,hoje],GRUPO,[c1,"pix","LOC-CONC-GRUPO-2",19980,hoje,ps]);
  expect(r.primeiro).toBe("paga");expect(r.fim).toEqual({erro:"OR092"});
  expect(await ler<string>("select situacao as v from public.locacao_parcelas where id=$1",[ps[1]])).toBe("aberta");
  expect(await ler<number>("select count(*)::int as v from privado.locacao_recebimentos where referencia='LOC-CONC-GRUPO-2'")).toBe(0);
});
it("a mesma referência disputada por dois contratos não permite dupla alocação",async()=>{
  const ps1=await parcelas(c1,[6,7]),ps2=await parcelas(c2,[2,3]);
  const args=(c:string,ps:string[])=>[c,"pix","LOC-CONC-REFERENCIA",19980,hoje,ps];
  const r=await disputa<Resultado>(GRUPO,args(c1,ps1),GRUPO,args(c2,ps2));
  expect(r.primeiro).toMatchObject({repetida:false});expect(r.fim).toEqual({erro:"OR004"});
  expect(await ler<number>("select count(*)::int as v from privado.locacao_recebimentos where referencia='LOC-CONC-REFERENCIA'")).toBe(1);
  expect(await ler<number>("select count(*)::int as v from public.locacao_parcelas where id=any($1::uuid[]) and situacao='aberta'",[ps2])).toBe(2);
});

it("duas compensações simultâneas do mesmo numerário registram uma única saída",async()=>{
  const ps=await parcelas(c2,[8,9]);
  const antes=await saldo();
  const r=await chamar<Resultado>(admin,dono,GRUPO,[c2,"dinheiro","LOC-CONC-COMPENSAR",19980,hoje,ps]);
  const sql="select public.locacao_recebimento_compensar($1,$2,$3,$4,$5) as v";
  const args=[c2,r.id,"devolucao_confirmada","Devolução fictícia conferida","PROVA-CONC"];
  const d=await disputa<Resultado>(sql,args,sql,args);
  expect(d.primeiro).toMatchObject({repetida:false});
  expect(d.fim).toEqual({ok:{...d.primeiro,repetida:true}});
  expect(await saldo()).toBe(antes);
  expect(await ler<number>("select count(*)::int as v from privado.locacao_recebimentos_desfeitos where recebimento_id=$1",[r.id])).toBe(1);
  expect(await ler<number>("select count(*)::int as v from public.locacao_parcelas where id=any($1::uuid[]) and situacao='aberta'",[ps])).toBe(2);
});

it("restituições concorrentes não excedem a caução e replay não duplica caixa",async()=>{
  await chamar(admin,dono,"select public.locacao_contrato_devolver($1,'seminovo','Retorno fictício') as v",[c2]);
  const sql="select public.locacao_caucao_restituir($1,$2,$3,$4,$5::date,$6,$7,$8) as v";
  const args=(v:number,ref:string,key:string)=>[c2,v,"dinheiro",ref,hoje,"Restituição fictícia","AUT-CONC",key];
  const antes=await saldo();
  const d=await disputa<Resultado>(sql,args(12000,"CAUCAO-CONC-1","caucao-conc-1"),sql,args(9000,"CAUCAO-CONC-2","caucao-conc-2"));
  expect(d.primeiro).toMatchObject({repetida:false,valor_centavos:12000});
  expect(d.fim).toEqual({erro:"22023"});
  expect(await chamar(admin,dono,sql,args(12000,"CAUCAO-CONC-1","caucao-conc-1"))).toMatchObject({repetida:true});
  expect(await saldo()).toBe(antes-12000);
  expect(await ler<number>("select sum(valor_centavos)::int as v from privado.locacao_caucoes_restituidas where contrato_id=$1",[c2])).toBe(12000);
});

it("decisão e entrega simultâneas aguardam a mesma proposta e geram uma única baixa",async()=>{
  const origem=await ler<{cliente:string;plano:string}>("select jsonb_build_object('cliente',cliente_id,'plano',plano_id) as v from public.locacao_contratos where id=$1",[c1]);
  const item=await ler<string>("select privado.registrar_item_serializado($1,$2,$3,null,null,'entrada_importacao','credito-conc-imei') as v",[ids.lojaA,cat.aparelho,comDigitoLuhn("35209900179991")]);
  const c=await chamar<{id:string}>(admin,ana,"select public.locacao_contrato_criar($1,$2,$3,10,'credito-conc') as v",[origem.cliente,origem.plano,item]);
  const f=await chamar<{credito:{etag:string}}>(admin,dono,"select public.locacao_contrato($1) as v",[c.id]);
  const entrega="select public.locacao_contrato_entregar($1,'assinatura-credito',$2::jsonb) as v";
  const args=[c.id,JSON.stringify({meio:"pix",referencia:"CREDITO-CONC",valor_centavos:29990})];
  await expect(chamar(admin,dono,entrega,args)).rejects.toMatchObject({code:"OR092"});
  const r=await disputa<{id:string;repetida?:boolean}>("select public.locacao_credito_decidir($1,'aprovada','Decisão fictícia',$2) as v",[c.id,f.credito.etag],entrega,args);
  expect(r.primeiro).toBe("aprovada");expect(r.fim).toMatchObject({ok:{id:c.id}});
  expect(await chamar(admin,dono,entrega,args)).toMatchObject({repetida:true});
  expect(await ler<number>("select count(*)::int as v from privado.locacao_recebimentos where contrato_id=$1",[c.id])).toBe(1);
  expect(await ler<number>("select count(*)::int as v from public.estoque_movimentos where referencia_tipo='locacao' and referencia_id=$1",[c.id])).toBe(1);
});

it("revogação concorrente da alçada ganha a trava e gerente não decide depois da revogação",async()=>{
  const donoB=await sessao(ids.dono,"3",ids.lojaB),gerenteB=await sessao(ids.gerenteB,"4",ids.lojaB);
  const vendedorB=await sessao(ids.vendedorAB,"5",ids.lojaB);
  const origem=await ler<{cliente:string;plano:string}>("select jsonb_build_object('cliente',cliente_id,'plano',plano_id) as v from public.locacao_contratos where id=$1",[c1]);
  const c=await chamar<{id:string}>(admin,vendedorB,"select public.locacao_contrato_criar($1,$2,$3,10,'credito-conc-revogar') as v",[origem.cliente,origem.plano,itens.b1]);
  const vinculo=await ler<string>("select id as v from public.vinculos where usuario_id=$1 and papel='gerente'",[ids.gerenteB]);
  const alcada="select public.locacao_credito_alcada_definir($1,$2,$3,'Alçada fictícia') as v";
  expect(await chamar(admin,donoB,alcada,[vinculo,ids.lojaB,true])).toBe(true);
  const f=await chamar<{credito:{etag:string}}>(admin,gerenteB,"select public.locacao_contrato($1) as v",[c.id]);
  await abrir(a,donoB);
  expect((await a.query(alcada,[vinculo,ids.lojaB,false])).rows[0]?.v).toBe(false);
  // AMR também vencido: a revogação deve ganhar da confirmação recente, depois da trava.
  await abrir(b,gerenteB,amrDaSenha(31*60));
  const conc=b.query("select public.locacao_credito_decidir($1,'aprovada','Decisão fictícia',$2)",[c.id,f.credito.etag]).then(()=>({ok:true}),e=>({erro:(e as {code?:string}).code}));
  try { await esperarTrava(); await a.query("commit"); }
  catch(e){ await a.query("rollback");await conc;await b.query("rollback");throw e;}
  expect(await conc).toEqual({erro:"42501"});
  await b.query("rollback");
  expect(await ler<number>("select count(*)::int as v from privado.locacao_credito_decisoes where contrato_id=$1",[c.id])).toBe(0);
  expect(await ler<number>("select count(*)::int as v from privado.locacao_recebimentos where contrato_id=$1",[c.id])).toBe(0);
});
