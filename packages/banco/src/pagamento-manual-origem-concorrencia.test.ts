// Concorrência real (auditoria do Codex de 08/11/2026): duas conexões simultâneas num
// PostgreSQL 17 de verdade disputando o mesmo IMEI, a mesma chave, o último item, a liberação
// e o vencimento. A segunda conexão só continua depois de o teste confirmar que ela está
// parada esperando a trava da primeira (pg_stat_activity), então a disputa acontece sempre.
// Dados fictícios; o banco é descartado no fim.
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { amrDaSenha } from "./banco-de-teste";
import { ids, montarCenario } from "./cenario";
import { cat, montarCatalogo } from "./cenario-catalogo";
import { executor, iniciarPostgresReal, type PostgresReal } from "./postgres-real";

let servidor: PostgresReal;
let admin: pg.Client;
let a: pg.Client;
let b: pg.Client;
const pid = new Map<pg.Client, number>();

beforeAll(async () => {
  servidor = await iniciarPostgresReal();
  admin = await servidor.conectar();
  await montarCenario(executor(admin));
  await montarCatalogo(executor(admin));
  for (const cliente of [(a = await servidor.conectar()), (b = await servidor.conectar())]) {
    pid.set(cliente, (await cliente.query<{ pid: number }>("select pg_backend_pid() as pid")).rows[0]?.pid ?? 0);
  }
}, 120_000);

afterAll(async () => {
  for (const cliente of [a, b, admin]) await cliente?.end().catch(() => {});
  await servidor?.parar();
});

let sessoes = 0;
type Sessao = { usuario: string; sessao: string };

// A unidade da sessão é gravada antes (como no login), fora da disputa.
async function sessaoNaLoja(usuario: string, unidade: string): Promise<Sessao> {
  const sessao = { usuario, sessao: `42000000-0000-4000-8000-${String(++sessoes).padStart(12, "0")}` };
  await admin.query("insert into auth.sessions (id, user_id) values ($1, $2)", [sessao.sessao, usuario]);
  await admin.query("begin");
  await admin.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: usuario, session_id: sessao.sessao, role: "authenticated", amr: amrDaSenha() })]);
  await admin.query("set local role authenticated");
  const { rows } = await admin.query<{ ok: boolean }>("select public.selecionar_unidade($1) as ok", [unidade]);
  await admin.query("commit");
  expect(rows[0]?.ok).toBe(true);
  return sessao;
}

// Abre a transação na conexão; com sessão, como o usuário logado (papel authenticated).
async function abrir(cliente: pg.Client, sessao?: Sessao) {
  await cliente.query("begin");
  if (sessao) {
    await cliente.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: sessao.usuario, session_id: sessao.sessao, role: "authenticated", amr: amrDaSenha() })]);
    await cliente.query("set local role authenticated");
  }
}

async function esperarTrava(cliente: pg.Client) {
  for (let i = 0; i < 400; i++) {
    const { rows } = await admin.query<{ espera: string | null }>("select wait_event_type as espera from pg_stat_activity where pid = $1", [pid.get(cliente)]);
    if (rows[0]?.espera === "Lock") return;
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error("a segunda conexão não ficou esperando a trava da primeira");
}

// A primeira faz e segura; a segunda tenta, fica esperando; a primeira confirma; a segunda termina.
async function disputa<T>(primeira: () => Promise<unknown>, segunda: () => Promise<T>): Promise<{ ok: T } | { erro: string }> {
  await primeira();
  const resultado = segunda().then((ok) => ({ ok }), (e: { code?: string }) => ({ erro: e.code ?? "sem-codigo" }));
  await esperarTrava(b);
  await a.query("commit");
  const final = await resultado;
  await b.query("erro" in final ? "rollback" : "commit");
  return final;
}

const valor = async <T>(cliente: pg.Client, sql: string, params: unknown[]) => (await cliente.query<{ v: T }>(sql, params)).rows[0]?.v;

describe("origem gerencial concorrente no PostgreSQL 17",()=>{
  it("mesma venda e mesma evidência: uma associação, reenvio não duplica e outra origem não sobrescreve",async()=>{
    const ana=await sessaoNaLoja(ids.vendedorA,ids.lojaA);
    const dono=await sessaoNaLoja(ids.dono,ids.lojaA);
    await abrir(admin,ana);
    await admin.query("select public.abrir_caixa(0,'conc:origem:caixa')");
    const venda=await valor<string>(admin,"select public.criar_venda('conc:origem:venda') as v",[]);
    await admin.query("select public.adicionar_item($1,$2,null,1,'conc:origem:item')",[venda,cat.capa]);
    await admin.query("select public.concluir_venda($1,$2::jsonb,'{}'::jsonb,'conc:origem:concluir')",[venda,JSON.stringify([{meio:"cartao_indeterminado",valor:7900,modalidade_cartao:"credito",parcelas:1}])]);
    await admin.query("commit");
    const pg=(await admin.query<{id:string}>("select id from public.venda_pagamentos where venda_id=$1",[venda])).rows[0]!.id;
    const associar="select public.pagamento_origem_associar($1,$2,$3) as v";
    await abrir(a,dono);await abrir(b,dono);
    const p=[pg,"pagbank","EVIDENCIA-FICTICIA"];
    const r=await disputa(()=>valor(a,associar,p),()=>valor(b,associar,p));
    expect(r).toEqual({ok:false});
    expect((await admin.query("select count(*)::int n from privado.pagamento_origem where pagamento_id=$1",[pg])).rows).toEqual([{n:1}]);
    expect((await admin.query("select meio,conciliado_em,terminal_id from public.venda_pagamentos where id=$1",[pg])).rows).toEqual([{meio:"cartao_indeterminado",conciliado_em:null,terminal_id:null}]);
    await abrir(a,dono);
    await expect(valor(a,associar,[pg,"picpay","OUTRA-EVIDENCIA"])).rejects.toMatchObject({code:"22023"});
    await a.query("rollback");
  });

  it("mesma evidência em conhecido/neutro disputa nos dois sentidos sem duplicar liquidação",async()=>{
    const ana=await sessaoNaLoja(ids.vendedorA,ids.lojaA);
    const dono=await sessaoNaLoja(ids.dono,ids.lojaA);
    await abrir(admin,ana);
    if(!(await admin.query("select id from public.caixas where operador_id=$1 and situacao='aberto'",[ana.usuario])).rows.length) await admin.query("select public.abrir_caixa(0,'conc:ref:caixa')");
    await admin.query("commit");
    const novo=async(k:string,neutro:boolean)=>{
      await abrir(admin,ana);
      const venda=await valor<string>(admin,"select public.criar_venda($1) as v",[k+":v"]);
      await admin.query("select public.adicionar_item($1,$2,null,1,$3)",[venda,cat.capa,k+":i"]);
      if(neutro) await admin.query("select public.concluir_venda($1,$2::jsonb,'{}'::jsonb,$3)",[venda,JSON.stringify([{meio:"cartao_indeterminado",valor:7900,modalidade_cartao:"credito",parcelas:1}]),k+":fim"]);
      await admin.query("commit");
      const pg=neutro?(await admin.query<{id:string}>("select id from public.venda_pagamentos where venda_id=$1",[venda])).rows[0]!.id:null;
      return {venda,pg};
    };
    const assoc="select public.pagamento_origem_associar($1,'pagbank',$2) as v";
    const concluir="select public.concluir_venda($1,$2::jsonb,'{}'::jsonb,$3) as v";
    const pago=(ref:string)=>JSON.stringify([{meio:"cartao_pagseguro",valor:7900,modalidade_cartao:"credito",parcelas:1,comprovante:ref}]);
    const n1=await novo("conc:ref:n1",true), k1=await novo("conc:ref:k1",false);
    await abrir(a,ana);await abrir(b,dono);
    const r1=await disputa(()=>valor(a,concluir,[k1.venda,pago("NSU-RACE-1"),"conc:ref:k1:fim"]),()=>valor(b,assoc,[n1.pg,"NSU-RACE-1"]));
    expect(r1).toEqual({erro:"22023"});
    const n2=await novo("conc:ref:n2",true), k2=await novo("conc:ref:k2",false);
    await abrir(a,dono);await abrir(b,ana);
    const r2=await disputa(()=>valor(a,assoc,[n2.pg,"NSU-RACE-2"]),()=>valor(b,concluir,[k2.venda,pago("NSU-RACE-2"),"conc:ref:k2:fim"]));
    expect(r2).toMatchObject({ok:{total:7900,repetida:false}});
    await abrir(a,dono);
    await expect(valor(a,"select public.pagamento_conciliar($1,'EXTRATO-DISTINTO',7800,(now() at time zone 'America/Sao_Paulo')::date) as v",[n2.pg])).rejects.toMatchObject({code:"22023"});
    await a.query("rollback");
    expect((await admin.query("select conciliado_em from public.venda_pagamentos where id=$1",[n2.pg])).rows).toEqual([{conciliado_em:null}]);
  });

  it("último estorno pelo extrato espera pagamento do replay de origem, sem ciclo 40P01",async()=>{
    const ana=await sessaoNaLoja(ids.vendedorA,ids.lojaA);
    const dono=await sessaoNaLoja(ids.dono,ids.lojaA);
    await abrir(admin,ana);
    if(!(await admin.query("select id from public.caixas where operador_id=$1 and situacao='aberto'",[ana.usuario])).rows.length) await admin.query("select public.abrir_caixa(0,'conc:est-origem:caixa')");
    const venda=await valor<string>(admin,"select public.criar_venda('conc:est-origem:venda') as v",[]);
    await admin.query("select public.adicionar_item($1,$2,null,1,'conc:est-origem:item')",[venda,cat.capa]);
    await admin.query("select public.concluir_venda($1,$2::jsonb,'{}'::jsonb,'conc:est-origem:fim')",[venda,JSON.stringify([{meio:"cartao_indeterminado",valor:7900,modalidade_cartao:"credito",parcelas:1}])]);
    await admin.query("commit");
    const pg=(await admin.query<{id:string}>("select id from public.venda_pagamentos where venda_id=$1",[venda])).rows[0]!.id;
    const assoc="select public.pagamento_origem_associar($1,'pagbank','ORIGEM-ESTORNO-RACE') as v";
    await abrir(admin,dono);
    if(!(await admin.query("select id from public.caixas where operador_id=$1 and situacao='aberto'",[dono.usuario])).rows.length) await admin.query("select public.abrir_caixa(0,'conc:est-origem:dono')");
    expect(await valor(admin,assoc,[pg])).toBe(true);
    await admin.query("select public.cancelar_venda($1,'Cancelamento fictício')",[venda]);
    const dia=(await admin.query<{d:string}>("select (now() at time zone 'America/Sao_Paulo')::date::text as d")).rows[0]!.d;
    const ext=await valor<{extrato:string}>(admin,"select public.extrato_importar($1,'maquininha','Extrato fictício',array['cartao_pagseguro'],'extrato.csv',$2,$3::jsonb,'{}'::jsonb) as v",[ids.lojaA,"a".repeat(64),JSON.stringify([{numero:1,data:dia,valor:-7900,referencia:"DEB-ESTORNO-RACE"}])]);
    await admin.query("commit");
    const est=(await admin.query<{id:string}>("select id from public.estornos_externos where pagamento_id=$1",[pg])).rows[0]!.id;
    const linha=(await admin.query<{id:string}>("select id from public.extrato_linhas where extrato_id=$1",[ext!.extrato])).rows[0]!.id;
    const casar="select public.extrato_casar_estorno($1,$2,false) as v";

    // B congela a primeira metade do replay: trava o pagamento antes do advisory de evidência.
    // A chega por extrato e deve esperar B no pagamento, sem segurar o advisory que B ainda precisa.
    await b.query("begin");
    await b.query("select id from public.venda_pagamentos where id=$1 for no key update",[pg]);
    await b.query("select set_config('request.jwt.claims',$1,true)",[JSON.stringify({sub:dono.usuario,session_id:dono.sessao,role:"authenticated",amr:amrDaSenha()})]);
    await b.query("set local role authenticated");
    await abrir(a,dono);
    const tentativa=valor(a,casar,[linha,est]).then(ok=>({ok}), (e:{code?:string})=>({erro:e.code}));
    await esperarTrava(a);
    expect(await valor(b,assoc,[pg])).toBe(false);
    await b.query("commit");
    const r=await tentativa;
    await a.query("erro" in r?"rollback":"commit");
    expect(r).toMatchObject({ok:{ligada:true,repetida:false,confirmou:true}});
    await abrir(a,dono);
    expect(await valor(a,casar,[linha,est])).toMatchObject({ligada:true,repetida:true});
    await a.query("commit");
    expect((await admin.query("select count(*)::int n from public.extrato_linhas where estorno_id=$1 and situacao='estorno'",[est])).rows).toEqual([{n:1}]);
    expect((await admin.query("select situacao from public.venda_pagamentos where id=$1",[pg])).rows).toEqual([{situacao:"estornado"}]);
  });
});
