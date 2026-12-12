// Testes do módulo de inadimplência (FIN-007b): leitura, validação e totais.

import { describe, expect, it } from "vitest";

import { lerInadimplencia, type InadimplenciaDaLoja } from "./inadimplencia";

const HOJE = "2026-12-11";
const VENCIDO = "2026-12-01";
const VENCE_EM_BREVE = "2026-12-20";

const DADOS_VALIDOS: unknown = {
  hoje: HOJE,
  pode_registrar_acao: true,
  totais: {
    contas: 2,
    valor_total: 100_000,
    valor_em_aberto: 100_000,
    maior_atraso: 10,
    situacao_aberta: 1,
    situacao_parcial: 1,
    situacao_paga: 0,
    situacao_cancelada: 0,
    valor_aberta: 50_000,
    valor_parcial: 50_000,
    valor_paga: 0,
    valor_cancelada: 0,
  },
  faixas: [
    { rotulo: "até 7 dias", minimo: 1, maximo: 7, contas: 1, valor: 50_000 },
    { rotulo: "8 a 30 dias", minimo: 8, maximo: 30, contas: 1, valor: 50_000 },
  ],
  por_loja: [
    { unidade_id: "00000001-0000-4000-9000-000000000001", nome: "Loja 1", contas: 2, valor: 100_000, maior_atraso: 10 },
  ],
  contas: [
    {
      id: "00000001-0000-4000-9000-000000000002",
      venda_id: "00000001-0000-4000-9000-000000000003",
      venda_numero: 1,
      cliente_id: "00000001-0000-4000-9000-000000000004",
      cliente_nome: "Cliente A",
      cliente_telefone: "11999999999",
      unidade_id: "00000001-0000-4000-9000-000000000001",
      unidade_nome: "Loja 1",
      valor: 50_000,
      vencimento: VENCIDO,
      atraso: 10,
      situacao: "aberta",
      acoes: [],
    },
    {
      id: "00000002-0000-4000-9000-000000000002",
      venda_id: "00000002-0000-4000-9000-000000000003",
      venda_numero: 2,
      cliente_id: "00000002-0000-4000-9000-000000000004",
      cliente_nome: "Cliente B",
      cliente_telefone: null,
      unidade_id: "00000001-0000-4000-9000-000000000001",
      unidade_nome: "Loja 1",
      valor: 50_000,
      vencimento: VENCE_EM_BREVE,
      atraso: 0,
      situacao: "parcial",
      acoes: [
        { id: "00000002-0000-4000-9000-000000000005", quando: "2026-12-05T10:00:00Z", tipo: "promessa", resumo: "Prometeu pagar dia 12", por: "João" },
      ],
    },
  ],
};

describe("inadimplencia", () => {
  it("lê os dados de exemplo", () => {
    const resultado = lerInadimplencia(DADOS_VALIDOS);
    expect(resultado.hoje).toBe(HOJE);
    expect(resultado.totais.contas).toBe(2);
    expect(resultado.contas).toHaveLength(2);
    const [contaA, contaB] = resultado.contas;
    expect(contaA!.clienteNome).toBe("Cliente A");
    expect(contaB!.acoes).toHaveLength(1);
  });

  it("rejeita objeto vazio", () => {
    expect(() => lerInadimplencia({})).toThrow("hoje");
  });

  it("rejeita data inválida", () => {
    expect(() => lerInadimplencia({ ...JSON.parse(JSON.stringify(DADOS_VALIDOS)), hoje: "nao-eh-data" })).toThrow("hoje");
  });

  it("rejeita situação desconhecida", () => {
    const dados = JSON.parse(JSON.stringify(DADOS_VALIDOS)) as Record<string, unknown>;
    (dados.contas as Record<string, unknown>[])[0]!.situacao = "x";
    expect(() => lerInadimplencia(dados)).toThrow("situacao");
  });

  it("aceita maximo nulo em faixas", () => {
    const dados = JSON.parse(JSON.stringify(DADOS_VALIDOS)) as Record<string, unknown>;
    (dados.faixas as Record<string, unknown>[])[0]!.maximo = null;
    const resultado = lerInadimplencia(dados);
    expect(resultado.faixas[0]!.maximo).toBeNull();
  });

  it("rejeita tipos não objeto", () => {
    expect(() => lerInadimplencia("texto" as unknown as InadimplenciaDaLoja)).toThrow("inadimplencia");
  });
});
