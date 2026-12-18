// As regras puras do painel da gestão no Início (T5a). A tela inteira está em src/app/inicio/inicio.test.ts; a soma dos
// mais vendidos, em packages/banco/src/vendas-mais-vendidos.test.ts. Dados fictícios.
import { describe, expect, it } from "vitest";

import { RespostaInesperada } from "../financeiro/painel";
import type { MetasDasLojas } from "../metas/painel";
import { lerMaisVendidos, lojaDestaque, metasBatidas, partesDoAReceber, vendedorDestaque } from "./gestao";

const A = "00000000-0000-4000-8000-0000000000aa";
const B = "00000000-0000-4000-8000-0000000000bb";
const C = "00000000-0000-4000-8000-0000000000cc";
const realizado = (vendido_liquido: number, aparelhos = 0) => ({ vendido_liquido, aparelhos, chips: 0, acessorios: 0, connect: 0 });
const metas = (lojas: MetasDasLojas["lojas"]): MetasDasLojas => ({ mes: "2026-12-01", diasNoMes: 31, diasDecorridos: 15, lojas });

describe("T5a: as regras do painel da gestão", () => {
  it("mais vendidos: a resposta do banco é conferida; quantidade zero, negativa ou fora de ordem é falha, não número", () => {
    const linha = (quantidade: number) => ({ produto_id: A, produto: "Galaxy A15 (teste)", tipo: "aparelho", quantidade, valor: 149_900 * quantidade });
    expect(lerMaisVendidos({ produtos: [linha(3), linha(1)] })).toEqual([
      { produtoId: A, produto: "Galaxy A15 (teste)", tipo: "aparelho", quantidade: 3, valor: 449_700 },
      { produtoId: A, produto: "Galaxy A15 (teste)", tipo: "aparelho", quantidade: 1, valor: 149_900 },
    ]);
    expect(lerMaisVendidos({ produtos: [] })).toEqual([]);
    for (const errado of [{ produtos: [linha(0)] }, { produtos: [linha(-1)] }, { produtos: [linha(1), linha(2)] }, { produtos: null }, null]) {
      expect(() => lerMaisVendidos(errado)).toThrow(RespostaInesperada);
    }
  });

  it("metas batidas: a medida principal de cada loja (o vendido líquido; sem ele, a primeira com meta); loja sem meta fica fora", () => {
    expect(metasBatidas(metas([
      { unidadeId: A, metas: { vendido_liquido: 100_000, aparelhos: 50 }, realizado: realizado(100_000, 1) },
      { unidadeId: B, metas: { aparelhos: 10 }, realizado: realizado(999_999, 9) },
      { unidadeId: C, metas: {}, realizado: realizado(500_000) },
    ]))).toEqual({ batidas: 1, comMeta: 2 });
    expect(metasBatidas(metas([]))).toEqual({ batidas: 0, comMeta: 0 });
  });

  it("loja destaque do mês: o maior vendido líquido, com o nome do cadastro; ninguém vendeu, nenhuma", () => {
    const lojas = [{ id: A, nome: "Loja A (teste)" }, { id: B, nome: "Loja B (teste)" }];
    expect(lojaDestaque(metas([
      { unidadeId: A, metas: {}, realizado: realizado(10_000) },
      { unidadeId: B, metas: {}, realizado: realizado(30_000) },
      { unidadeId: C, metas: {}, realizado: realizado(20_000) },
    ]), lojas)).toEqual({ unidadeId: B, nome: "Loja B (teste)", liquido: 30_000 });
    expect(lojaDestaque(metas([{ unidadeId: C, metas: {}, realizado: realizado(5_000) }]), lojas)?.nome).toBe("Loja não identificada");
    expect(lojaDestaque(metas([{ unidadeId: A, metas: {}, realizado: realizado(0) }]), lojas)).toBeNull();
  });

  it("vendedor destaque do dia: o maior vendido líquido (não o bruto); sem o nome, não identificado; ninguém vendeu, nenhum", () => {
    const sem = { cancelamentos: 0, cancelado: 0, devolucoes: 0, devolvido: 0 };
    const vendedores = [
      { vendedorId: A, vendas: 3, vendido: 300_000, ...sem, devolucoes: 1, devolvido: 120_000 },
      { vendedorId: B, vendas: 1, vendido: 200_000, ...sem },
    ];
    expect(vendedorDestaque(vendedores, new Map([[A, "Ana (teste)"], [B, "Beto (teste)"]]), C)).toMatchObject({ nome: "Beto (teste)", liquido: 200_000, vendas: 1 });
    expect(vendedorDestaque(vendedores, new Map([[A, "Ana (teste)"]]), C)).toMatchObject({ nome: "Vendedor não identificado", liquido: 200_000 });
    expect(vendedorDestaque(vendedores, new Map(), B)).toMatchObject({ nome: "Você", eu: true });
    expect(vendedorDestaque([{ vendedorId: A, vendas: 1, vendido: 10_000, ...sem, cancelamentos: 1, cancelado: 10_000 }], new Map(), C)).toBeNull();
  });

  it("a receber: só quem deve alguma coisa, na ordem e na cor fixas de cada um", () => {
    const linha = (adquirente: "picpay" | "conta" | "aiva" | "pagbank", valor: number) => ({
      unidade: A, adquirente, aReceber: valor > 0 ? 1 : 0, valorAReceber: valor, ate7Dias: valor, de8a30Dias: 0, maisDe30Dias: 0, maisAntigaDias: valor > 0 ? 1 : null,
      recebidos: 1, recebidoBruto: 100, recebidoLiquido: 100, estornos: 0, valorEstornos: 0,
    });
    expect(partesDoAReceber([linha("aiva", 50_000), linha("pagbank", 0), linha("picpay", 20_000), linha("conta", 1_000)])).toEqual([
      { nome: "PicPay", valor: 20_000, serie: 1 }, { nome: "Pix direto na conta", valor: 1_000, serie: 4 }, { nome: "Aiva", valor: 50_000, serie: 6 },
    ]);
  });
});
