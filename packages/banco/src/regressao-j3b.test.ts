// Setor 06 do fechamento de 04/12 (etapa 6 do roteiro do proprietário): o cenário de regressão J3-b no banco descartável,
// sem gravar nada no site. Capa de R$ 79,00 com R$ 5,00 de desconto aprovado pelo gerente: R$ 74,00 pagos com R$ 30,00 em
// dinheiro, R$ 20,00 em Pix direto e R$ 24,00 no cartão da PicPay (comprovantes fictícios). Antes da conclusão, os erros
// de soma do roteiro. A prova de ponta a ponta no site é apps/plataforma/e2e/venda-com-desconto-real.spec.ts (as vendas
// nº 9 a 11 da loja de teste, em 21/11). O último teste cancela a mesma venda (o fluxo G do roteiro). Banco em memória com
// todas as migrations; a transação é desfeita no fim.
import type { PGlite } from "@electric-sql/pglite";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { comoUsuario, criarBanco, type Sessao } from "./banco-de-teste";
import { comFinanceirasLegadas } from "./financeiras-legadas-de-teste";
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
  const s = { usuario, sessao: `47000000-0000-4000-8000-${String(++sessoes).padStart(12, "0")}` };
  await comoUsuario(db, s, () => db.query("select public.selecionar_unidade($1)", [unidade]));
  return s;
}
const valor = async <T>(s: Sessao, sql: string, params: unknown[] = []) =>
  comoUsuario(db, s, async () => (await db.query<{ v: T }>(sql, params)).rows[0]?.v as T);
const errou = (s: Sessao, sql: string, params: unknown[] = []) => comoUsuario(db, s, () => erroDe(() => db.query(sql, params)));

const CONCLUIR = "select public.concluir_venda($1, $2::jsonb, '{}'::jsonb, $3) as v";
const tentar = (s: Sessao, venda: string, pagamentos: object[]) => errou(s, CONCLUIR, [venda, JSON.stringify(pagamentos), chave("concluir")]);
type Resultado = { venda: string; numero: number; total: number; troco: number; recebido: number; a_receber: number; repetida: boolean };
type Linha = Record<string, string | number | null>;
type Painel = { totais: Record<string, number>; vendedores: Linha[] };

const DINHEIRO = { meio: "dinheiro", valor: 3_000 };
const PIX = { meio: "pix_direto", valor: 2_000, comprovante: "E2E-J3B-PIX" };
const CARTAO = { meio: "cartao_picpay", valor: 2_400, comprovante: "J3B-0001" };

describe("regressão J3-b (setor 06)", () => {
  it("R$ 79 − R$ 5 aprovados = R$ 74 em dinheiro, Pix e cartão: caixa, pagamentos, estoque, vendedor e painel, uma vez só", async () => {
    const bia = await naLoja(ids.vendedorAB, ids.lojaB);
    const caixa = await valor<string>(bia, "select public.abrir_caixa(10000, $1) as v", [chave("caixa")]);
    const venda = await valor<string>(bia, "select public.criar_venda($1) as v", [chave("venda")]);
    const capa = await valor<string>(bia, "select public.adicionar_item($1, $2, null, 1, $3) as v", [venda, cat.capa, chave("item")]);
    expect(await valor<string>(bia, "select public.aplicar_desconto($1, 500) as v", [capa])).toBe("precisa_aprovacao");
    const pedido = await valor<string>(bia, "select public.pedir_aprovacao($1, 'Cliente antigo da loja') as v", [capa]);
    expect(await tentar(bia, venda, [DINHEIRO, PIX, CARTAO])).toBe("OR010");
    const gerente = await naLoja(ids.gerenteB, ids.lojaB);
    expect(await valor<boolean>(gerente, "select public.decidir_aprovacao($1, true, 'Ok') as v", [pedido])).toBe(true);

    // Os erros de soma do roteiro: menor que o total, excedente sem dinheiro para o troco, valor zero e negativo.
    expect(await tentar(bia, venda, [DINHEIRO, PIX])).toBe("OR009");
    expect(await tentar(bia, venda, [{ ...PIX, valor: 5_000 }, { ...CARTAO, valor: 2_500 }])).toBe("OR009");
    expect(await tentar(bia, venda, [DINHEIRO, PIX, CARTAO, { meio: "dinheiro", valor: 0 }])).toBe("OR009");
    expect(await tentar(bia, venda, [{ ...DINHEIRO, valor: 3_100 }, PIX, { ...CARTAO, valor: -100 }, { ...CARTAO, valor: 2_400 }])).toBe("OR009");
    expect(await valor<number>(bia, "select count(*)::int as v from public.caixa_movimentos where caixa_id = $1", [caixa])).toBe(1);

    const k = chave("concluir");
    const pagar = JSON.stringify([DINHEIRO, PIX, CARTAO]);
    const r = await valor<Resultado>(bia, CONCLUIR, [venda, pagar, k]);
    expect(r).toMatchObject({ total: 7_400, troco: 0, recebido: 7_400, a_receber: 0, repetida: false });
    // O clique duplo em concluir: a mesma venda, nada lançado de novo.
    expect(await valor<Resultado>(bia, CONCLUIR, [venda, pagar, k])).toMatchObject({ venda: r.venda, numero: r.numero, repetida: true });

    expect((await db.query("select vendedor_id, unidade_id, situacao, subtotal_centavos, desconto_centavos, total_centavos from public.vendas where id = $1", [venda])).rows)
      .toEqual([{ vendedor_id: ids.vendedorAB, unidade_id: ids.lojaB, situacao: "concluida", subtotal_centavos: 7_900, desconto_centavos: 500, total_centavos: 7_400 }]);
    expect((await db.query("select meio, valor_centavos, comprovante from public.venda_pagamentos where venda_id = $1 order by ordem", [venda])).rows).toEqual([
      { meio: "dinheiro", valor_centavos: 3_000, comprovante: null },
      { meio: "pix_direto", valor_centavos: 2_000, comprovante: "E2E-J3B-PIX" },
      { meio: "cartao_picpay", valor_centavos: 2_400, comprovante: "J3B-0001" },
    ]);
    expect((await db.query("select tipo, meio, valor_centavos from public.caixa_movimentos where caixa_id = $1 order by tipo, meio", [caixa])).rows).toEqual([
      { tipo: "fundo", meio: "dinheiro", valor_centavos: 10_000 },
      { tipo: "recebimento", meio: "cartao_picpay", valor_centavos: 2_400 },
      { tipo: "recebimento", meio: "dinheiro", valor_centavos: 3_000 },
      { tipo: "recebimento", meio: "pix_direto", valor_centavos: 2_000 },
    ]);
    expect((await db.query("select quantidade, reservado from public.estoque_saldos where unidade_id = $1 and variante_id = $2", [ids.lojaB, cat.capa])).rows)
      .toEqual([{ quantidade: 2, reservado: 0 }]);
    expect((await db.query("select regra from privado.divergencias_estoque()")).rows).toEqual([]);

    const dono = await naLoja(ids.dono, ids.lojaB);
    const inicio = new Date(Date.now() - 86_400_000).toISOString();
    const fim = new Date(Date.now() + 86_400_000).toISOString();
    const painel = await valor<Painel>(dono, "select public.vendas_painel($1, $2, $3, $4, $5) as v", [inicio, fim, ids.lojaB, false, null]);
    expect(painel.totais).toEqual({
      vendas: 1, vendido: 7_400, subtotal: 7_900, descontos: 500, vendas_com_desconto: 1, cancelamentos: 0, cancelado: 0, devolucoes: 0, devolvido: 0,
    });
    expect(painel.vendedores).toEqual([{ vendedor_id: ids.vendedorAB, vendas: 1, vendido: 7_400, cancelamentos: 0, cancelado: 0, devolucoes: 0, devolvido: 0 }]);
  });

  it("as combinações 5 e 9 do roteiro: dois cartões de maquininhas diferentes; o celular pela Aiva com a entrada no cartão", async () => {
    const ana = await naLoja(ids.vendedorA, ids.lojaA);
    const caixa = await valor<string>(ana, "select public.abrir_caixa(10000, $1) as v", [chave("caixa")]);
    const pagamentos = async (venda: string) =>
      (await db.query<{ meio: string; valor_centavos: number; parcelas: number | null; entrada_do_financiamento: boolean }>(
        "select meio, valor_centavos, parcelas, entrada_do_financiamento from public.venda_pagamentos where venda_id = $1 order by ordem", [venda])).rows;

    const capas = await valor<string>(ana, "select public.criar_venda($1) as v", [chave("venda")]);
    await valor(ana, "select public.adicionar_item($1, $2, null, 1, $3) as v", [capas, cat.capa, chave("item")]);
    const duasMaquininhas = [{ meio: "cartao_picpay", valor: 4_000, comprovante: "NSU-J3B-A" }, { meio: "cartao_pagseguro", valor: 3_900, comprovante: "NSU-J3B-B" }];
    expect(await valor<Resultado>(ana, CONCLUIR, [capas, JSON.stringify(duasMaquininhas), chave("concluir")])).toMatchObject({ total: 7_900, troco: 0, recebido: 7_900 });
    expect((await pagamentos(capas)).map((p) => [p.meio, p.valor_centavos])).toEqual([["cartao_picpay", 4_000], ["cartao_pagseguro", 3_900]]);

    const celular = await valor<string>(ana, "select public.criar_venda($1) as v", [chave("venda")]);
    await valor(ana, "select public.adicionar_item($1, $2, $3, 1, $4) as v", [celular, cat.aparelho, itens.a1, chave("item")]);
    const aiva = [
      { meio: "aiva", valor: 119_900, parcelas: 10 },
      { meio: "cartao_picpay", valor: 30_000, comprovante: "NSU-J3B-C", entrada_do_financiamento: true },
    ];
    expect(await comFinanceirasLegadas(db, () => valor<Resultado>(ana, CONCLUIR, [celular, JSON.stringify(aiva), chave("concluir")]))).toMatchObject({ total: 149_900, recebido: 30_000, a_receber: 119_900 });
    expect((await pagamentos(celular)).map((p) => [p.meio, p.parcelas, p.entrada_do_financiamento])).toEqual([["aiva", 10, false], ["cartao_picpay", 1, true]]); // o cartão sem parcelas informadas é à vista

    // Nenhum dos dois põe dinheiro na gaveta.
    expect(await valor<number>(ana, "select coalesce(sum(valor_centavos), 0)::int as v from public.caixa_movimentos where caixa_id = $1 and meio = 'dinheiro'", [caixa])).toBe(10_000);
  });

  it("testes adicionais do roteiro: caixa fechado, desconto negado e aprovação vencida não concluem; sem o desconto, conclui pelo preço cheio", async () => {
    const bia = await naLoja(ids.vendedorAB, ids.lojaB);
    const venda = await valor<string>(bia, "select public.criar_venda($1) as v", [chave("venda")]);
    const capa = await valor<string>(bia, "select public.adicionar_item($1, $2, null, 1, $3) as v", [venda, cat.capa, chave("item")]);
    expect(await valor<string>(bia, "select public.aplicar_desconto($1, 500) as v", [capa])).toBe("precisa_aprovacao");
    const gerente = await naLoja(ids.gerenteB, ids.lojaB);
    const situacao = async (pedido: string) =>
      (await db.query<{ situacao: string }>("select situacao from public.aprovacoes_desconto where id = $1", [pedido])).rows[0]?.situacao;

    const negado = await valor<string>(bia, "select public.pedir_aprovacao($1, 'Cliente pediu') as v", [capa]);
    expect(await valor<boolean>(gerente, "select public.decidir_aprovacao($1, false, 'Fora da política') as v", [negado])).toBe(true);
    expect(await situacao(negado)).toBe("negada");
    expect(await tentar(bia, venda, [{ meio: "dinheiro", valor: 7_400 }])).toBe("OR008");
    await valor(bia, "select public.abrir_caixa(10000, $1) as v", [chave("caixa")]);
    expect(await tentar(bia, venda, [{ meio: "dinheiro", valor: 7_400 }])).toBe("OR010");

    const vencido = await valor<string>(bia, "select public.pedir_aprovacao($1, 'Cliente pediu de novo') as v", [capa]);
    await db.query("update public.aprovacoes_desconto set expira_em = now() - interval '1 minute' where id = $1", [vencido]);
    expect(await valor<boolean>(gerente, "select public.decidir_aprovacao($1, true, 'Ok') as v", [vencido])).toBe(false);
    expect(await situacao(vencido)).toBe("invalidada");
    expect(await tentar(bia, venda, [{ meio: "dinheiro", valor: 7_400 }])).toBe("OR010");

    expect(await valor<string>(bia, "select public.aplicar_desconto($1, 0) as v", [capa])).toBe("sem_desconto");
    expect(await valor<Resultado>(bia, CONCLUIR, [venda, JSON.stringify([{ meio: "dinheiro", valor: 7_900 }]), chave("concluir")])).toMatchObject({ total: 7_900, recebido: 7_900 });
  });

  it("fluxo G do roteiro: cancelar a venda do J3-b; o dinheiro volta do caixa de quem cancela, o Pix e o cartão ficam a estornar até o comprovante, a capa volta no retorno conferido; repetir não lança nada", async () => {
    const bia = await naLoja(ids.vendedorAB, ids.lojaB);
    const caixaBia = await valor<string>(bia, "select public.abrir_caixa(10000, $1) as v", [chave("caixa")]);
    const venda = await valor<string>(bia, "select public.criar_venda($1) as v", [chave("venda")]);
    const capa = await valor<string>(bia, "select public.adicionar_item($1, $2, null, 1, $3) as v", [venda, cat.capa, chave("item")]);
    await valor(bia, "select public.aplicar_desconto($1, 500) as v", [capa]);
    const pedido = await valor<string>(bia, "select public.pedir_aprovacao($1, 'Cliente antigo da loja') as v", [capa]);
    const gerente = await naLoja(ids.gerenteB, ids.lojaB);
    await valor(gerente, "select public.decidir_aprovacao($1, true, 'Ok') as v", [pedido]);
    expect(await valor<Resultado>(bia, CONCLUIR, [venda, JSON.stringify([DINHEIRO, PIX, CARTAO]), chave("concluir")])).toMatchObject({ total: 7_400, recebido: 7_400 });

    const CANCELAR = "select public.cancelar_venda($1, 'Cliente desistiu na hora') as v";
    // Concluída, só a gerência cancela; quem cancela devolve o dinheiro do próprio caixa, e precisa ter o bastante nele.
    expect(await errou(bia, CANCELAR, [venda])).toBe("P0002");
    expect(await errou(gerente, CANCELAR, [venda])).toBe("OR008");
    const caixaGerente = await valor<string>(gerente, "select public.abrir_caixa(2000, $1) as v", [chave("caixa")]);
    expect(await errou(gerente, CANCELAR, [venda])).toBe("23514");
    await valor(gerente, "select public.movimentar_caixa('suprimento', 1000, 'Troco do cofre', $1) as v", [chave("m")]);
    expect(await valor<boolean>(gerente, CANCELAR, [venda])).toBe(true);

    const dinheiro = async (caixa: string) =>
      Number((await db.query<{ v: string }>("select coalesce(sum(valor_centavos), 0) as v from public.caixa_movimentos where caixa_id = $1 and meio = 'dinheiro'", [caixa])).rows[0]?.v);
    const pagamentos = async () => (await db.query<{ meio: string; situacao: string }>("select meio, situacao from public.venda_pagamentos where venda_id = $1 order by ordem", [venda])).rows;
    const estornos = async () => (await db.query<{ id: string; meio: string; valor_centavos: number; situacao: string }>(
      "select id, meio, valor_centavos, situacao from public.estornos_externos where venda_id = $1 order by meio", [venda])).rows;
    const capaNaLoja = async () => (await db.query("select quantidade, reservado from public.estoque_saldos where unidade_id = $1 and variante_id = $2", [ids.lojaB, cat.capa])).rows;

    // Cada forma do seu jeito: o dinheiro sai do caixa da gerente; o caixa da vendedora fica como estava.
    expect(await dinheiro(caixaGerente)).toBe(0);
    expect(await dinheiro(caixaBia)).toBe(13_000);
    expect(await pagamentos()).toEqual([
      { meio: "dinheiro", situacao: "estornado" },
      { meio: "pix_direto", situacao: "estorno_pendente" },
      { meio: "cartao_picpay", situacao: "estorno_pendente" },
    ]);
    expect((await estornos()).map((e) => [e.meio, e.valor_centavos, e.situacao])).toEqual([["cartao_picpay", 2_400, "pendente"], ["pix_direto", 2_000, "pendente"]]);
    expect((await db.query("select situacao from public.vendas where id = $1", [venda])).rows).toEqual([{ situacao: "cancelada" }]);
    // O cancelamento não repõe o estoque sozinho: a capa espera o retorno conferido.
    expect(await capaNaLoja()).toEqual([{ quantidade: 2, reservado: 0 }]);

    // Repetir o cancelamento não lança nada de novo.
    expect(await valor<boolean>(gerente, CANCELAR, [venda])).toBe(false);
    expect(await dinheiro(caixaGerente)).toBe(0);
    expect(await estornos()).toHaveLength(2);

    // O Pix e o cartão só viram estornados com o comprovante, pela gerência.
    const [cartao, pix] = await estornos();
    expect(await errou(bia, "select public.confirmar_estorno_externo($1, 'EST-PIX-1', null)", [pix?.id])).toBe("P0002");
    await valor(gerente, "select public.confirmar_estorno_externo($1, 'EST-PIX-1', null) as v", [pix?.id]);
    await valor(gerente, "select public.confirmar_estorno_externo($1, 'EST-CARTAO-1', null) as v", [cartao?.id]);
    expect((await pagamentos()).map((p) => p.situacao)).toEqual(["estornado", "estornado", "estornado"]);

    const retorno = (await db.query<{ id: string }>("select id from public.venda_retornos where venda_id = $1 and situacao = 'pendente'", [venda])).rows[0]?.id;
    expect(await valor(gerente, "select public.conferir_retorno($1, true, null, 'novo', null) as v", [retorno])).toBe("recebido");
    expect(await capaNaLoja()).toEqual([{ quantidade: 3, reservado: 0 }]);
    expect((await db.query("select regra from privado.divergencias_estoque()")).rows).toEqual([]);

    const dono = await naLoja(ids.dono, ids.lojaB);
    const inicio = new Date(Date.now() - 86_400_000).toISOString();
    const fim = new Date(Date.now() + 86_400_000).toISOString();
    const painel = await valor<Painel>(dono, "select public.vendas_painel($1, $2, $3, $4, $5) as v", [inicio, fim, ids.lojaB, false, null]);
    expect(painel.totais).toMatchObject({ cancelamentos: 1, cancelado: 7_400 });
    expect(painel.vendedores).toEqual([expect.objectContaining({ vendedor_id: ids.vendedorAB, cancelamentos: 1, cancelado: 7_400 })]);
  });
});
