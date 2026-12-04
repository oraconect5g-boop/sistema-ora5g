// Setor 03 do fechamento de 04/12 (etapa 3 do roteiro do proprietário): os cenários de estoque pelo caminho do balcão
// (adicionar_item, remover_item, concluir_venda) que ainda não tinham prova própria: 7, 11, 13, 14, 15 e 17. Os outros
// 13 já têm teste; o mapa está em docs/analises/fechamento-2026-12-04/DIAGNOSTICO_ESTOQUE_LOCAL.md. Banco em memória
// com todas as migrations, dados fictícios; cada teste roda numa transação desfeita no fim.
import type { PGlite } from "@electric-sql/pglite";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { comoUsuario, criarBanco, type Sessao } from "./banco-de-teste";
import { ids, montarCenario } from "./cenario";
import { cat, itens, montarCatalogo } from "./cenario-catalogo";

let db: PGlite;
beforeAll(async () => {
  db = await criarBanco();
  await montarCenario(db);
  await montarCatalogo(db);
});
beforeEach(async () => { await db.exec("begin"); });
afterEach(async () => { await db.exec("rollback"); });
afterAll(async () => { await db.close(); });

let sessoes = 0;
let chaves = 0;
const chave = (prefixo: string) => `${prefixo}:${++chaves}`;

// A chamada que falha desfaz só o que ela fez, como o pedido do app, que roda numa transação própria.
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

const abrirCaixa = (s: Sessao) => valor<string>(s, "select public.abrir_caixa(10000, $1) as v", [chave("caixa")]);
const novaVenda = (s: Sessao) => valor<string>(s, "select public.criar_venda($1) as v", [chave("venda")]);
const ADICIONAR = "select public.adicionar_item($1, $2, $3, $4, $5) as v";
const adicionar = (s: Sessao, venda: string, variante: string, item: string | null, quantidade = 1) =>
  valor<string>(s, ADICIONAR, [venda, variante, item, quantidade, chave("item")]);
const CONCLUIR = "select public.concluir_venda($1, $2::jsonb, '{}'::jsonb, $3) as v";
type Resultado = { venda: string; numero: number; repetida: boolean };
const concluir = (s: Sessao, venda: string, dinheiro: number, k = chave("concluir")) =>
  valor<Resultado>(s, CONCLUIR, [venda, JSON.stringify([{ meio: "dinheiro", valor: dinheiro }]), k]);
const item = async (id: string) =>
  (await db.query<{ situacao: string; em_estoque: boolean }>("select situacao, em_estoque from public.itens_serializados where id = $1", [id])).rows[0];
const saldo = async (unidade: string, variante: string) =>
  (await db.query<{ quantidade: number; reservado: number }>("select quantidade, reservado from public.estoque_saldos where unidade_id = $1 and variante_id = $2", [unidade, variante])).rows[0];
const dinheiroNoCaixa = async (caixa: string) =>
  Number((await db.query<{ v: string }>("select coalesce(sum(valor_centavos), 0) as v from public.caixa_movimentos where caixa_id = $1 and meio = 'dinheiro'", [caixa])).rows[0]?.v);
const divergencias = async () => (await db.query("select regra from privado.divergencias_estoque()")).rows;

// Na fixture, a Loja A tem 2 aparelhos (R$ 1.499,00) e 10 capas (R$ 79,00); a Loja B, 1 aparelho e 3 capas.
const APARELHO = 149_900;
const CAPA = 7_900;

describe("estoque pelo caminho do balcão (setor 03)", () => {
  it("7, 13 e 14: o que passa do livre não entra; no carrinho o físico fica e o reservado sobe; a baixa é só na conclusão", async () => {
    const ana = await naLoja(ids.vendedorA, ids.lojaA);
    await abrirCaixa(ana);
    const venda = await novaVenda(ana);
    expect(await errou(ana, ADICIONAR, [venda, cat.capa, null, 11, chave("item")])).toBe("OR001");

    await adicionar(ana, venda, cat.aparelho, itens.a1);
    await adicionar(ana, venda, cat.capa, null, 10);
    expect(await saldo(ids.lojaA, cat.aparelho)).toEqual({ quantidade: 2, reservado: 1 });
    expect(await saldo(ids.lojaA, cat.capa)).toEqual({ quantidade: 10, reservado: 10 });
    expect(await item(itens.a1)).toEqual({ situacao: "reservado", em_estoque: true });

    const colega = await naLoja(ids.vendedorAB, ids.lojaA);
    const outra = await novaVenda(colega);
    expect(await errou(colega, ADICIONAR, [outra, cat.capa, null, 1, chave("item")])).toBe("OR001");

    await concluir(ana, venda, APARELHO + 10 * CAPA);
    expect(await saldo(ids.lojaA, cat.aparelho)).toEqual({ quantidade: 1, reservado: 0 });
    expect(await saldo(ids.lojaA, cat.capa)).toEqual({ quantidade: 0, reservado: 0 });
    expect(await item(itens.a1)).toEqual({ situacao: "vendido", em_estoque: false });
    expect(await divergencias()).toEqual([]);
  });

  it("11: tirar o item da venda devolve a reserva uma vez, e o aparelho tirado pode ir para outro carrinho", async () => {
    const ana = await naLoja(ids.vendedorA, ids.lojaA);
    const venda = await novaVenda(ana);
    const aparelho = await adicionar(ana, venda, cat.aparelho, itens.a2);
    const capas = await adicionar(ana, venda, cat.capa, null, 3);
    expect(await saldo(ids.lojaA, cat.capa)).toEqual({ quantidade: 10, reservado: 3 });

    expect(await valor<boolean>(ana, "select public.remover_item($1) as v", [capas])).toBe(true);
    expect(await valor<boolean>(ana, "select public.remover_item($1) as v", [aparelho])).toBe(true);
    expect(await saldo(ids.lojaA, cat.capa)).toEqual({ quantidade: 10, reservado: 0 });
    expect(await saldo(ids.lojaA, cat.aparelho)).toEqual({ quantidade: 2, reservado: 0 });
    expect(await item(itens.a2)).toEqual({ situacao: "disponivel", em_estoque: true });

    expect(await errou(ana, "select public.remover_item($1)", [capas])).toBe("P0002");
    expect(await saldo(ids.lojaA, cat.capa)).toEqual({ quantidade: 10, reservado: 0 });

    const colega = await naLoja(ids.vendedorAB, ids.lojaA);
    await adicionar(colega, await novaVenda(colega), cat.aparelho, itens.a2);
    expect(await item(itens.a2)).toEqual({ situacao: "reservado", em_estoque: true });
    expect(await divergencias()).toEqual([]);
  });

  it("15: a conclusão recusada não baixa nada nem solta a reserva; a nova tentativa, com a mesma chave, conclui uma vez", async () => {
    const ana = await naLoja(ids.vendedorA, ids.lojaA);
    const caixa = await abrirCaixa(ana);
    const venda = await novaVenda(ana);
    await adicionar(ana, venda, cat.aparelho, itens.a1);
    const k = chave("concluir");

    expect(await errou(ana, CONCLUIR, [venda, JSON.stringify([{ meio: "dinheiro", valor: 100_000 }]), k])).toBe("OR009");
    expect(await item(itens.a1)).toEqual({ situacao: "reservado", em_estoque: true });
    expect(await saldo(ids.lojaA, cat.aparelho)).toEqual({ quantidade: 2, reservado: 1 });
    expect(await dinheiroNoCaixa(caixa)).toBe(10_000);

    const r = await concluir(ana, venda, APARELHO, k);
    expect(r.repetida).toBe(false);
    expect(await concluir(ana, venda, APARELHO, k)).toMatchObject({ venda: r.venda, numero: r.numero, repetida: true });
    expect(await saldo(ids.lojaA, cat.aparelho)).toEqual({ quantidade: 1, reservado: 0 });
    expect(await dinheiroNoCaixa(caixa)).toBe(10_000 + APARELHO);
    expect(await divergencias()).toEqual([]);
  });

  it("17: a venda de quem trabalha nas duas lojas não mexe no estoque da outra, nem pelo IMEI dela", async () => {
    const lojaB = async () => ({ aparelho: await saldo(ids.lojaB, cat.aparelho), capa: await saldo(ids.lojaB, cat.capa), b1: await item(itens.b1) });
    const antes = await lojaB();
    expect(antes).toEqual({ aparelho: { quantidade: 1, reservado: 0 }, capa: { quantidade: 3, reservado: 0 }, b1: { situacao: "disponivel", em_estoque: true } });

    const bia = await naLoja(ids.vendedorAB, ids.lojaA);
    await abrirCaixa(bia);
    const venda = await novaVenda(bia);
    await adicionar(bia, venda, cat.aparelho, itens.a1);
    await adicionar(bia, venda, cat.capa, null, 2);
    expect(await errou(bia, ADICIONAR, [venda, cat.aparelho, itens.b1, 1, chave("item")])).toBe("OR003");
    await concluir(bia, venda, APARELHO + 2 * CAPA);

    expect(await lojaB()).toEqual(antes);
    expect(await saldo(ids.lojaA, cat.capa)).toEqual({ quantidade: 8, reservado: 0 });
    expect(await divergencias()).toEqual([]);
  });
});
