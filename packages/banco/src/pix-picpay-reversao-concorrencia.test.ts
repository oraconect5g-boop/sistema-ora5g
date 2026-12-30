// PostgreSQL 17 descartável: comprova a janela entre a validação e a inserção do pagamento.
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { amrDaSenha, migrations, reversao } from "./banco-de-teste";
import { ids, montarCenario } from "./cenario";
import { cat, montarCatalogo } from "./cenario-catalogo";
import { executor, iniciarPostgresReal, type PostgresReal } from "./postgres-real";

const nome = "20261230170000_pix_picpay_no_balcao.sql";
const rollbackSql = reversao(nome);
const migracao = migrations().find(m => m.nome === nome);
if (!migracao) throw new Error("Migração Pix PicPay ausente");

let servidor: PostgresReal;
let admin: pg.Client;
let a: pg.Client;
let b: pg.Client;
let c: pg.Client;

beforeAll(async () => {
  servidor = await iniciarPostgresReal();
  admin = await servidor.conectar();
  await montarCenario(executor(admin));
  await montarCatalogo(executor(admin));
  [a, b, c] = await Promise.all([servidor.conectar(), servidor.conectar(), servidor.conectar()]);
}, 120_000);

afterAll(async () => {
  for (const cliente of [a, b, c, admin]) await cliente?.end().catch(() => {});
  await servidor?.parar();
});

const sessao = "42000000-0000-4000-8000-000000001700";
async function abrirVendedor(cliente: pg.Client) {
  await cliente.query("begin");
  await cliente.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({
    sub: ids.vendedorA, session_id: sessao, role: "authenticated", amr: amrDaSenha(),
  })]);
  await cliente.query("set local role authenticated");
}

const hashes = async () => (await admin.query<{ nome: string; hash: string }>(
  "select p.proname as nome, md5(p.prosrc) as hash from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='privado' and p.proname in ('meio_com_comprovante','validar_tender_manual') order by p.proname",
)).rows;
const pagamentosDaVenda = async (venda: string) => (await admin.query(
  "select meio, comprovante, valor_centavos from public.venda_pagamentos where venda_id=$1", [venda],
)).rows;
const pid = async (cliente: pg.Client) => (await cliente.query<{ pid: number }>("select pg_backend_pid() as pid")).rows[0]!.pid;

async function esperarTrava(esperando: number, bloqueador: number, tabela: string, modo: string) {
  for (let i = 0; i < 400; i++) {
    const { rows } = await admin.query<{ esperando: boolean }>(
      "select exists(select 1 from pg_locks l where l.pid=$1 and l.locktype='relation' and l.relation=$3::regclass and l.mode=$4 and not l.granted) and $2=any(pg_blocking_pids($1)) as esperando",
      [esperando, bloqueador, tabela, modo],
    );
    if (rows[0]?.esperando) return;
    await new Promise(r => setTimeout(r, 25));
  }
  throw new Error("A conclusão não chegou à trava esperada");
}

describe("reversão concorrente do Pix PicPay no balcão", () => {
  it("reversão sem fato restaura as regras; ambas as ordens da corrida preservam o histórico", async () => {
    await admin.query("insert into auth.sessions(id,user_id) values($1,$2)", [sessao, ids.vendedorA]);
    await abrirVendedor(admin);
    await admin.query("select public.selecionar_unidade($1)", [ids.lojaA]);
    await admin.query("select public.abrir_caixa(0,'pix-reversao-caixa')");
    const venda = (await admin.query<{ v: string }>("select public.criar_venda('pix-reversao-venda') as v")).rows[0]!.v;
    await admin.query("select public.adicionar_item($1,$2,null,1,'pix-reversao-item')", [venda, cat.capa]);
    await admin.query("commit");
    const vigentes = await hashes();
    const pa = await pid(a), pb = await pid(b), pc = await pid(c);
    const concluir = "select public.concluir_venda($1,$2::jsonb,'{}'::jsonb,'pix-reversao-final') as v";
    const args = [venda, JSON.stringify([{ meio: "pix_picpay", valor: 7900 }])];

    // B começa a reversão válida antes da venda. A não pode passar pela trava da venda.
    await b.query("begin");
    await b.query(rollbackSql);
    await abrirVendedor(a);
    const recusada = a.query(concluir, args).then(() => "aceitou", (e: { code?: string }) => e.code);
    try {
      await esperarTrava(pa, pb, "public.vendas", "RowShareLock");
      await b.query("commit");
      expect(await recusada).toBe("OR009");
      await a.query("rollback");
    } finally {
      await b.query("rollback").catch(() => {});
      await recusada.catch(() => {});
      await a.query("rollback").catch(() => {});
    }
    expect(await pagamentosDaVenda(venda)).toEqual([]);
    expect(await hashes()).toEqual([
      { nome: "meio_com_comprovante", hash: "fb0efed71f60acbb90f6514b0a6f84b3" },
      { nome: "validar_tender_manual", hash: "d3e6e196032c1fa50dd336a34f980258" },
    ]);
    await admin.query(migracao.sql);
    expect(await hashes()).toEqual(vigentes);

    // C impede apenas o INSERT: A passou pela validação, mas ainda não há fato.
    // B deve recusar NOWAIT antes de ler o guard, sem mudar a regra vigente.
    await c.query("begin");
    await c.query("lock table public.venda_pagamentos in share mode");
    await abrirVendedor(a);
    const pendente = a.query<{ v: { total: number; repetida: boolean } }>(concluir, args).then(
      r => ({ ok: r.rows[0]?.v }), (e: { code?: string }) => ({ erro: e.code }),
    );
    try {
      await esperarTrava(pa, pc, "public.venda_pagamentos", "RowExclusiveLock");
      expect(await pagamentosDaVenda(venda)).toEqual([]);
      await b.query("begin");
      await expect(b.query(rollbackSql)).rejects.toMatchObject({ code: "55P03" });
      await b.query("rollback");
      expect(await hashes()).toEqual(vigentes);
      await c.query("commit");
      expect(await pendente).toEqual({ ok: expect.objectContaining({ total: 7900, repetida: false }) });
      await a.query("commit");
    } finally {
      await c.query("rollback").catch(() => {});
      await pendente.catch(() => {});
      await a.query("rollback").catch(() => {});
      await b.query("rollback").catch(() => {});
    }
    expect(await pagamentosDaVenda(venda)).toEqual([{ meio: "pix_picpay", comprovante: null, valor_centavos: "7900" }]);
    await b.query("begin");
    await expect(b.query(rollbackSql)).rejects.toMatchObject({ code: "55000" });
    await b.query("rollback");
    expect(await hashes()).toEqual(vigentes);

    await abrirVendedor(a);
    expect((await a.query<{ v: { repetida: boolean } }>(concluir, args)).rows[0]?.v).toMatchObject({ repetida: true });
    await a.query("commit");
    expect(await pagamentosDaVenda(venda)).toHaveLength(1);
    expect((await admin.query("select count(*)::int n from public.caixa_movimentos where venda_id=$1 and tipo='recebimento'", [venda])).rows).toEqual([{ n: 1 }]);
  }, 45_000);
});
