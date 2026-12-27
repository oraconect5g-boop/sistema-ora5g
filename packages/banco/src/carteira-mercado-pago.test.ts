// S3 (26/12): o livro manual da carteira Mercado Pago (20261226123000). Banco em memória com todas as migrations; dados
// fictícios; cada teste numa transação desfeita no fim. A disputa real do saldo está em concorrencia.test.ts.
// Parcial de propósito: sem ligação ao extrato, às taxas ou aos pagamentos, e sem lançamento de correção.
import type { PGlite } from "@electric-sql/pglite";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { comoUsuario, criarBanco, reversao, type Sessao } from "./banco-de-teste";
import { ids, montarCenario } from "./cenario";

let db: PGlite;
beforeAll(async () => {
  db = await criarBanco();
  await montarCenario(db);
});
beforeEach(async () => { await db.exec("begin"); });
afterEach(async () => { await db.exec("rollback"); });
afterAll(async () => { await db.close(); });

let sessoes = 0;
async function erroDe(acao: () => Promise<unknown>): Promise<string | null> {
  await db.exec("savepoint tentativa");
  try {
    await acao();
    await db.exec("release savepoint tentativa");
    return null;
  } catch (e) {
    await db.exec("rollback to savepoint tentativa");
    await db.exec("release savepoint tentativa");
    return (e as { code?: string }).code ?? "sem-codigo";
  }
}
async function naLoja(usuario: string, unidade: string): Promise<Sessao> {
  const s = { usuario, sessao: `46000000-0000-4000-8000-${String(++sessoes).padStart(12, "0")}` };
  await comoUsuario(db, s, () => db.query("select public.selecionar_unidade($1)", [unidade]));
  return s;
}
const valor = async <T>(s: Sessao, sql: string, params: unknown[] = []) =>
  comoUsuario(db, s, async () => (await db.query<{ v: T }>(sql, params)).rows[0]?.v as T);
const errou = (s: Sessao, sql: string, params: unknown[] = []) => comoUsuario(db, s, () => erroDe(() => db.query(sql, params)));

const REGISTRAR = "select public.carteira_registrar('mercado_pago', $1, $2, $3, $4::date, 'Conferido no app do Mercado Pago') as v";
const SALDO = "select public.carteira_saldo('mercado_pago') as v";
type Saldo = { liberado: number; transferido: number; saldo: number };

describe("carteira Mercado Pago (S3, livro manual)", () => {
  it("58 + 92 liberados, 100 transferidos ao banco: saldo 50; reenvio não duplica; outra referência com outro conteúdo é OR004; passar do saldo é OR061", async () => {
    const dono = await naLoja(ids.dono, ids.lojaA);
    const primeira = await valor<{ id: string; repetida: boolean }>(dono, REGISTRAR, ["liberacao", 5_800, "MP-LIB-001", "2026-12-20"]);
    await valor(dono, REGISTRAR, ["liberacao", 9_200, "MP-LIB-002", "2026-12-21"]);
    await valor(dono, REGISTRAR, ["transferencia_banco", 10_000, "MP-TRF-001", "2026-12-22"]);
    expect(await valor<Saldo>(dono, SALDO)).toEqual({ liberado: 15_000, transferido: 10_000, saldo: 5_000 });
    // O mesmo registro enviado de novo (replay): o mesmo id, nada a mais.
    expect(await valor(dono, REGISTRAR, ["liberacao", 5_800, "MP-LIB-001", "2026-12-20"])).toEqual({ id: primeira.id, repetida: true });
    expect(await errou(dono, REGISTRAR, ["liberacao", 5_900, "MP-LIB-001", "2026-12-20"])).toBe("OR004");
    expect(await errou(dono, REGISTRAR, ["transferencia_banco", 5_001, "MP-TRF-002", "2026-12-23"])).toBe("OR061");
    expect(await valor<Saldo>(dono, SALDO)).toEqual({ liberado: 15_000, transferido: 10_000, saldo: 5_000 });
    expect(Number((await db.query<{ n: string }>("select count(*) as n from public.carteira_movimentos")).rows[0]?.n)).toBe(3);
    // Valores e carteira fora da regra.
    for (const args of [["liberacao", 0, "MP-X", "2026-12-20"], ["saque", 100, "MP-Y", "2026-12-20"], ["liberacao", 100, " ", "2026-12-20"]]) {
      expect(await errou(dono, REGISTRAR, args), JSON.stringify(args)).toBe("22023");
    }
  });

  it("só inserção: não se altera nem apaga, nem como o dono, nem por fora do app", async () => {
    const dono = await naLoja(ids.dono, ids.lojaA);
    await valor(dono, REGISTRAR, ["liberacao", 5_800, "MP-LIB-010", "2026-12-20"]);
    expect(await errou(dono, "update public.carteira_movimentos set valor_centavos = 1")).toBe("42501");
    expect(await erroDe(() => db.query("update public.carteira_movimentos set valor_centavos = 1"))).toBe("42501");
    expect(await erroDe(() => db.query("delete from public.carteira_movimentos"))).toBe("42501");
  });

  it("alçada da rede: gerente, vendedor, administrador sem conciliação e outra rede não registram nem leem; outra rede não vê o saldo desta", async () => {
    const dono = await naLoja(ids.dono, ids.lojaA);
    await valor(dono, REGISTRAR, ["liberacao", 5_800, "MP-LIB-020", "2026-12-20"]);
    for (const [usuario, loja] of [[ids.gerenteB, ids.lojaB], [ids.vendedorA, ids.lojaA], [ids.administrador, ids.lojaA]] as const) {
      const s = await naLoja(usuario, loja);
      expect(await errou(s, REGISTRAR, ["liberacao", 100, `MP-INTRUSO-${usuario}`, "2026-12-20"]), usuario).toBe("42501");
      expect(await errou(s, SALDO), usuario).toBe("42501");
      expect(await comoUsuario(db, s, async () => (await db.query("select id from public.carteira_movimentos")).rows), usuario).toEqual([]);
    }
    const outraRede = await naLoja(ids.donoOutraOrg, ids.lojaOutraOrg);
    expect(await valor<Saldo>(outraRede, SALDO)).toEqual({ liberado: 0, transferido: 0, saldo: 0 });
    expect(await comoUsuario(db, outraRede, async () => (await db.query("select id from public.carteira_movimentos")).rows)).toEqual([]);
    // A mesma referência na outra rede é outro movimento.
    expect(await valor<{ repetida: boolean }>(outraRede, REGISTRAR, ["liberacao", 100, "MP-LIB-020", "2026-12-20"])).toMatchObject({ repetida: false });
    expect(await errou(outraRede, REGISTRAR, ["transferencia_banco", 101, "MP-TRF-020", "2026-12-21"])).toBe("OR061");
  });

  it("não é receita: o financeiro, a previsão de caixa e as conciliações ficam iguais", async () => {
    const dono = await naLoja(ids.dono, ids.lojaA);
    const retrato = async () => JSON.stringify([
      await valor(dono, "select public.financeiro_painel(now() - interval '30 days', now() + interval '1 hour', null, false) as v"),
      await valor(dono, "select public.previsao_de_caixa(8, null) as v"),
      (await db.query("select count(*) as n from public.extrato_linhas where situacao = 'conciliada'")).rows,
    ]);
    const antes = await retrato();
    await valor(dono, REGISTRAR, ["liberacao", 15_000, "MP-LIB-030", "2026-12-20"]);
    await valor(dono, REGISTRAR, ["transferencia_banco", 10_000, "MP-TRF-030", "2026-12-22"]);
    expect(await retrato()).toBe(antes);
  });

  it("reversão: sem movimento, tira tudo; com histórico, recusa (55000) e nada sai", async () => {
    const existe = async () => (await db.query<{ t: string | null }>("select to_regclass('public.carteira_movimentos')::text as t")).rows[0]?.t;
    const dono = await naLoja(ids.dono, ids.lojaA);
    await valor(dono, REGISTRAR, ["liberacao", 5_800, "MP-LIB-040", "2026-12-20"]);
    expect(await erroDe(() => db.exec(reversao("20261226123000_carteira_mercado_pago.sql")))).toBe("55000");
    expect(await existe()).toBe("carteira_movimentos");
    expect(Number((await db.query<{ n: string }>("select count(*) as n from public.carteira_movimentos")).rows[0]?.n)).toBe(1);
  });

  it("reversão com o livro vazio tira a tabela e as duas funções", async () => {
    expect(await erroDe(() => db.exec(reversao("20261226123000_carteira_mercado_pago.sql")))).toBeNull();
    expect((await db.query<{ t: string | null }>("select to_regclass('public.carteira_movimentos')::text as t")).rows[0]?.t).toBeNull();
    expect(Number((await db.query<{ n: string }>("select count(*) as n from pg_proc where proname in ('carteira_registrar', 'carteira_saldo')")).rows[0]?.n)).toBe(0);
  });
});
