// Os mais vendidos do Início da gestão (T5a, ORA-REPORT-001). public.vendas_mais_vendidos soma o fato por item da
// vendas_painel por produto, em quantidade líquida (vendido menos cancelado menos devolvido), com as regras de leitura
// de quem chama. Os valores esperados estão conferidos à mão nos comentários. Dados fictícios.
import type { PGlite } from "@electric-sql/pglite";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { comoUsuario, criarBanco, type Sessao } from "./banco-de-teste";
import { prepararPagamentosLegados } from "./financeiras-legadas-de-teste";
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
async function naLoja(usuario: string, unidade: string): Promise<Sessao> {
  const s = { usuario, sessao: `68000000-0000-4000-8000-${String(++sessoes).padStart(12, "0")}` };
  await comoUsuario(db, s, () => db.query("select public.selecionar_unidade($1)", [unidade]));
  return s;
}
const linhas = async <T>(s: Sessao | null, sql: string, params: unknown[] = []) =>
  comoUsuario(db, s, async () => {
    await db.exec("savepoint passo");
    try {
      const { rows } = await db.query<T>(sql, params);
      await db.exec("release savepoint passo");
      return rows;
    } catch (e) {
      await db.exec("rollback to savepoint passo");
      await db.exec("release savepoint passo");
      throw new Error(`${sql.slice(0, 70)} → ${(e as Error).message} (${(e as { code?: string }).code})`, { cause: e });
    }
  });
const valor = async <T>(s: Sessao, sql: string, params: unknown[] = []) => (await linhas<{ v: T }>(s, sql, params))[0]?.v as T;
const erroDe = (s: Sessao | null, sql: string, params: unknown[]) =>
  linhas(s, sql, params).then(() => null, (e: { cause?: { code?: string } }) => e.cause?.code ?? "sem-codigo");

const abrirCaixa = (s: Sessao, fundo = 10_000) => valor<string>(s, "select public.abrir_caixa($1, $2) as v", [fundo, chave("caixa")]);
const novaVenda = (s: Sessao) => valor<string>(s, "select public.criar_venda($1) as v", [chave("venda")]);
const adicionar = (s: Sessao, venda: string, variante: string, item: string | null, quantidade = 1) =>
  valor<string>(s, "select public.adicionar_item($1, $2, $3, $4, $5) as v", [venda, variante, item, quantidade, chave("item")]);
const concluir = (s: Sessao, venda: string, pagamentos: object[], cliente: object = {}) =>
  prepararPagamentosLegados(db, pagamentos, () => valor(s, "select public.concluir_venda($1, $2::jsonb, $3::jsonb, $4) as v", [venda, JSON.stringify(pagamentos), JSON.stringify(cliente), chave("concluir")]));
const devolver = (s: Sessao, venda: string, itensDevolvidos: object[], reembolsos: object[]) =>
  valor(s, "select public.devolver_itens($1, $2::jsonb, $3::jsonb, $4, $5) as v", [venda, JSON.stringify(itensDevolvidos), JSON.stringify(reembolsos), "Cliente desistiu", chave("dev")]);
const cancelar = (s: Sessao, venda: string) => valor<boolean>(s, "select public.cancelar_venda($1, 'Cliente desistiu da compra') as v", [venda]);

type Produto = { produto_id: string; produto: string; tipo: string; quantidade: number; valor: number };
// Janela em volta de "agora" (as vendas do teste são gravadas com now()); o máximo é 400 dias.
const INICIO = new Date(Date.now() - 2 * 86_400_000).toISOString();
const FIM = new Date(Date.now() + 2 * 86_400_000).toISOString();
const maisVendidos = async (s: Sessao, unidade: string | null = null, limite: number | null = 10, inicio = INICIO, fim = FIM) =>
  (await valor<{ produtos: Produto[] }>(s, "select public.vendas_mais_vendidos($1, $2, $3, $4) as v", [inicio, fim, unidade, limite])).produtos;
const resumo = (produtos: Produto[]) => produtos.map((p) => [p.produto, p.quantidade, p.valor]);

const GALAXY = { produto_id: cat.produtoAparelho, produto: "Galaxy A15", tipo: "aparelho" };
const CAPA = { produto_id: cat.produtoCapa, produto: "Capa de proteção", tipo: "acessorio" };

// O dia da rede (o mesmo de vendas-painel.test.ts). Loja A: V1 (1 capa), V2 (2 capas com R$ 1,00 de desconto; uma
// devolvida, 7.850), V3 (aparelho), V5 (aparelho e capa), todas da Ana, e V4 (1 capa do Beto, cancelada). Loja B: V6
// (aparelho do Beto, 139.900).
//   Capa, na rede: 5 vendidas − 1 cancelada − 1 devolvida = 3; 39.400 − 7.900 − 7.850 = 23.650
//   Galaxy A15, na rede: 3 (V3, V5 e V6); 149.900 + 149.900 + 139.900 = 439.700
async function diaDaRede() {
  await db.query("update public.categorias set desconto_teto_pb = 1000, margem_minima_pb = 3000 where id = $1", [cat.acessorios]);
  const ana = await naLoja(ids.vendedorA, ids.lojaA);
  await abrirCaixa(ana);
  const v1 = await novaVenda(ana);
  await adicionar(ana, v1, cat.capa, null);
  await concluir(ana, v1, [{ meio: "dinheiro", valor: 10_000 }]);
  const v2 = await novaVenda(ana);
  const itemV2 = await adicionar(ana, v2, cat.capa, null, 2);
  expect(await valor<string>(ana, "select public.aplicar_desconto($1, 100) as v", [itemV2])).toBe("precisa_aprovacao");
  const pedidoDesconto = await valor<string>(ana, "select public.pedir_aprovacao($1, 'Desconto sintético') as v", [itemV2]);
  expect(await valor(await naLoja(ids.dono, ids.lojaA), "select public.decidir_aprovacao($1, true, null) as v", [pedidoDesconto])).toBe(true);
  await concluir(ana, v2, [{ meio: "pix_picpay", valor: 5_700, comprovante: "123456" }, { meio: "dinheiro", valor: 10_000 }]);
  const v3 = await novaVenda(ana);
  await adicionar(ana, v3, cat.aparelho, itens.a1);
  await concluir(ana, v3, [{ meio: "payjoy", valor: 149_900, entrada: 20_000, meio_entrada: "dinheiro", parcelas: 12 }], { nome: "Cliente Teste", email: "cliente@teste.invalid" });
  const v5 = await novaVenda(ana);
  await adicionar(ana, v5, cat.aparelho, itens.a2);
  await adicionar(ana, v5, cat.capa, null);
  await concluir(ana, v5, [
    { meio: "dinheiro", valor: 50_000 }, { meio: "pix_direto", valor: 57_800, comprovante: "E2E-FICTICIO-5" }, { meio: "pix_picpay", valor: 50_000, comprovante: "654321" },
  ]);
  const beto = await naLoja(ids.vendedorAB, ids.lojaA);
  await abrirCaixa(beto);
  const v4 = await novaVenda(beto);
  await adicionar(beto, v4, cat.capa, null);
  await concluir(beto, v4, [{ meio: "pix_direto", valor: 7_900, comprovante: "E2E-FICTICIO-9" }]);
  const dono = await naLoja(ids.dono, ids.lojaA);
  await abrirCaixa(dono);
  await devolver(dono, v2, [{ item: itemV2, quantidade: 1, condicao: "novo" }], [{ meio: "dinheiro", valor: 7_850 }]);
  await cancelar(dono, v4);
  const betoB = await naLoja(ids.vendedorAB, ids.lojaB);
  await abrirCaixa(betoB);
  const v6 = await novaVenda(betoB);
  await adicionar(betoB, v6, cat.aparelho, itens.b1);
  await concluir(betoB, v6, [{ meio: "dinheiro", valor: 139_900 }]);
  return { v1, v2, v3, v4, v5, v6 };
}

describe("vendas_mais_vendidos: por produto, em quantidade líquida, sem contar nada duas vezes", () => {
  it("a rede: o cancelado e o devolvido saem; no empate de quantidade, o de maior valor vem antes", async () => {
    await diaDaRede();
    const dono = await naLoja(ids.dono, ids.lojaA);
    expect(await maisVendidos(dono)).toEqual([
      { ...GALAXY, quantidade: 3, valor: 439_700 },
      { ...CAPA, quantidade: 3, valor: 23_650 },
    ]);
  });

  it("a mesma conta da vendas_painel: a quantidade e o valor líquidos de cada tipo batem com o mix", async () => {
    await diaDaRede();
    const dono = await naLoja(ids.dono, ids.lojaA);
    const painel = await valor<{ tipos: { tipo: string; itens: number; vendido: number; itens_cancelados: number; cancelado: number; itens_devolvidos: number; devolvido: number }[] }>(
      dono, "select public.vendas_painel($1, $2) as v", [INICIO, FIM]);
    const doMix = painel.tipos.map((t) => [t.tipo, t.itens - t.itens_cancelados - t.itens_devolvidos, t.vendido - t.cancelado - t.devolvido]);
    expect((await maisVendidos(dono)).map((p) => [p.tipo, p.quantidade, p.valor]).sort()).toEqual(doMix.sort());
  });

  it("p_unidade fica na loja da venda; p_limite corta a lista na ordem (de 1 a 50, nulo vale 10)", async () => {
    await diaDaRede();
    const dono = await naLoja(ids.dono, ids.lojaA);
    // Loja A: capa 3 (23.650); Galaxy 2 (V3 e V5: 299.800). Loja B: Galaxy 1 (139.900).
    expect(resumo(await maisVendidos(dono, ids.lojaA))).toEqual([["Capa de proteção", 3, 23_650], ["Galaxy A15", 2, 299_800]]);
    expect(resumo(await maisVendidos(dono, ids.lojaB))).toEqual([["Galaxy A15", 1, 139_900]]);
    expect(resumo(await maisVendidos(dono, ids.lojaA, 1))).toEqual([["Capa de proteção", 3, 23_650]]);
    expect(resumo(await maisVendidos(dono, ids.lojaA, 0))).toEqual([["Capa de proteção", 3, 23_650]]);
    expect(await maisVendidos(dono, null, null)).toHaveLength(2);
  });

  it("cada fato na própria data; produto que só teve devolução ou cancelamento no período fica fora", async () => {
    const { v2, v4 } = await diaDaRede();
    // As vendas da V2 e da V4 em 20/10; a devolução da V2 em 21/10; a V4 cancelada em 22/10. A devolução só aceita
    // inserção: a data é fabricada com as travas desligadas só neste comando (o fato em si é real).
    await db.query("update public.vendas set concluida_em = '2025-10-20T13:15:00Z' where id = $1", [v2]);
    await db.exec("set session_replication_role = replica");
    await db.query("update public.venda_devolucoes set criado_em = '2025-10-21T12:00:00Z' where venda_id = $1", [v2]);
    await db.exec("set session_replication_role = origin");
    await db.query("update public.vendas set concluida_em = '2025-10-20T14:00:00Z', cancelada_em = '2025-10-22T15:00:00Z' where id = $1", [v4]);
    const dono = await naLoja(ids.dono, ids.lojaA);
    const dia = (d: number) => [`2025-10-${d}T03:00:00Z`, `2025-10-${d + 1}T03:00:00Z`] as const;

    // 20/10: 2 capas da V2 (15.700) e 1 da V4 (7.900), sem o que foi desfeito depois.
    expect(resumo(await maisVendidos(dono, ids.lojaA, 10, ...dia(20)))).toEqual([["Capa de proteção", 3, 23_600]]);
    // 21/10 só tem a devolução e 22/10, só o cancelamento: nenhum mais vendido (nada de quantidade negativa).
    expect(await maisVendidos(dono, ids.lojaA, 10, ...dia(21))).toEqual([]);
    expect(await maisVendidos(dono, ids.lojaA, 10, ...dia(22))).toEqual([]);
    // Os três dias juntos: 3 − 1 − 1 = 1 capa (23.600 − 7.850 − 7.900 = 7.850).
    expect(resumo(await maisVendidos(dono, ids.lojaA, 10, "2025-10-20T03:00:00Z", "2025-10-23T03:00:00Z"))).toEqual([["Capa de proteção", 1, 7_850]]);
    // Hoje fica o resto da loja A: os aparelhos da V3 e da V5 (299.800) e as capas da V1 e da V5 (15.800); empate de
    // quantidade, o de maior valor antes.
    expect(resumo(await maisVendidos(dono, ids.lojaA))).toEqual([["Galaxy A15", 2, 299_800], ["Capa de proteção", 2, 15_800]]);
  });

  it("período sem fatos devolve a lista vazia, não um erro", async () => {
    const dono = await naLoja(ids.dono, ids.lojaA);
    expect(await maisVendidos(dono)).toEqual([]);
    expect(await maisVendidos(dono, ids.lojaA)).toEqual([]);
  });

  it("período sem datas, invertido ou maior que 400 dias é recusado", async () => {
    const dono = await naLoja(ids.dono, ids.lojaA);
    const sql = "select public.vendas_mais_vendidos($1, $2, $3)";
    expect(await erroDe(dono, sql, [FIM, INICIO, ids.lojaA])).toBe("22023");
    expect(await erroDe(dono, sql, [INICIO, INICIO, ids.lojaA])).toBe("22023");
    expect(await erroDe(dono, sql, [null, FIM, ids.lojaA])).toBe("22023");
    expect(await erroDe(dono, sql, ["2025-01-01T00:00:00Z", "2026-03-01T00:00:00Z", ids.lojaA])).toBe("22023");
  });
});

describe("vendas_mais_vendidos: cada um soma só o que pode ver", () => {
  it("vendedor soma as próprias vendas; a loja de outro não devolve nada", async () => {
    await diaDaRede();
    // Ana: capas 1 + 2 + 1 − 1 devolvida = 3 (7.900 + 15.700 + 7.900 − 7.850 = 23.650); Galaxy 2 (299.800).
    const ana = await naLoja(ids.vendedorA, ids.lojaA);
    expect(resumo(await maisVendidos(ana))).toEqual([["Capa de proteção", 3, 23_650], ["Galaxy A15", 2, 299_800]]);
    expect(await maisVendidos(ana, ids.lojaB)).toEqual([]);
    // Beto: a capa da V4 foi cancelada (1 − 1 = 0, fica fora); o Galaxy da loja B.
    const beto = await naLoja(ids.vendedorAB, ids.lojaA);
    expect(resumo(await maisVendidos(beto))).toEqual([["Galaxy A15", 1, 139_900]]);
  });

  it("gerente soma a loja dele e nada de outra; o administrador soma a rede", async () => {
    await diaDaRede();
    const gerenteB = await naLoja(ids.gerenteB, ids.lojaB);
    expect(resumo(await maisVendidos(gerenteB))).toEqual([["Galaxy A15", 1, 139_900]]);
    expect(await maisVendidos(gerenteB, ids.lojaA)).toEqual([]);
    const admin = await naLoja(ids.administrador, ids.lojaA);
    expect(resumo(await maisVendidos(admin))).toEqual([["Galaxy A15", 3, 439_700], ["Capa de proteção", 3, 23_650]]);
  });

  it("outra rede, técnico e quem não tem vínculo recebem a lista vazia; visitante não executa", async () => {
    await diaDaRede();
    const outraRede = await naLoja(ids.donoOutraOrg, ids.lojaOutraOrg);
    expect(await maisVendidos(outraRede)).toEqual([]);
    expect(await maisVendidos(outraRede, ids.lojaA)).toEqual([]);
    expect(await maisVendidos(await naLoja(ids.tecnico, ids.assistencia))).toEqual([]);
    expect(await maisVendidos({ usuario: ids.semVinculo, sessao: "68000000-0000-4000-8000-999999999999" })).toEqual([]);
    expect(await erroDe(null, "select public.vendas_mais_vendidos($1, $2)", [INICIO, FIM])).toBe("42501");
  });
});
