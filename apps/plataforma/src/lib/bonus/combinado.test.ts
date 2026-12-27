// S5 / A31: a regra combinada, só simulação pura (dados fictícios; nada de banco, vigência, folha ou fechamento).
import { describe, expect, it } from "vitest";

import { premioCombinado, simularCombinado, type FatoDeLinha, type Recarga } from "./combinado";

const DEZ = "2026-12-01";
const em = (iso: string) => new Date(iso);
let seq = 0;
const linhas = (vendedorId: string, ativacoes: number, portabilidades: number, unidadeId = "loja-a", quando = "2026-12-10T15:00:00Z"): FatoDeLinha[] => [
  ...Array.from({ length: ativacoes }, () => ({ operacaoId: `op-${++seq}`, tipo: "ativacao" as const, vendedorId, unidadeId, confirmadoEm: em(quando), estornado: false })),
  ...Array.from({ length: portabilidades }, () => ({ operacaoId: `op-${++seq}`, tipo: "portabilidade" as const, vendedorId, unidadeId, confirmadoEm: em(quando), estornado: false })),
];
const recarga = (msisdn: string, vendedorOriginalId: string | null, extra: Partial<Recarga> = {}): Recarga => ({
  operacaoId: `rc-${++seq}`, msisdn, linhaAtiva: true, vendedorOriginalId, unidadeOriginalId: vendedorOriginalId === null ? null : "loja-a",
  confirmadoEm: em("2026-12-12T15:00:00Z"), estornado: false, ...extra,
});
const de = (s: ReturnType<typeof simularCombinado>, id: string) => s.vendedores.find((v) => v.vendedorId === id);

describe("S5: regra combinada (simulação pura)", () => {
  it("fronteiras: 6 + 4 e R$ 13.000 = 500; 10 e R$ 18.000 = 800 no lugar dos 500; 9 e R$ 18.000 = 0; um centavo abaixo de cada faixa", () => {
    const s = simularCombinado({
      mes: DEZ,
      vendidoProdutos: { ana: 1_300_000, bia: 1_800_000, caio: 1_800_000, duda: 1_299_999, edu: 1_799_999 },
      linhas: [...linhas("ana", 6, 4), ...linhas("bia", 6, 4), ...linhas("caio", 5, 4), ...linhas("duda", 10, 0), ...linhas("edu", 0, 10)],
      recargas: [],
    });
    expect(s.simulacao).toBe(true);
    expect(s.vendedores.map((v) => [v.vendedorId, v.linhas, v.premio, v.conclusivo])).toEqual([
      ["ana", 10, 50_000, true], ["bia", 10, 80_000, true], ["caio", 9, 0, true], ["duda", 10, 0, true], ["edu", 10, 50_000, true],
    ]);
    expect(premioCombinado(10, 5_000_000)).toBe(80_000);
    expect(premioCombinado(10, -10_000)).toBe(0);
  });

  it("cada operação conta uma vez: o reenvio idêntico não soma; o mesmo operacaoId com outro conteúdo fica pendente e não conta", () => {
    const dez = linhas("ana", 10, 0);
    const [primeira, segunda] = dez;
    if (primeira === undefined || segunda === undefined) throw new Error("fixture");
    const s = simularCombinado({
      mes: DEZ,
      vendidoProdutos: { ana: 1_300_000, bia: 0 },
      linhas: [...dez, { ...primeira }, { ...segunda, vendedorId: "bia" }],
      recargas: [],
    });
    expect(de(s, "ana")).toMatchObject({ linhas: 9, premio: 0, conclusivo: false });
    expect(de(s, "bia")).toMatchObject({ linhas: 0, conclusivo: false });
    expect(s.pendencias).toEqual([
      { vendedorId: "ana", motivo: `Operação ${segunda.operacaoId} chegou com conteúdos diferentes; não conta até ser conferida.` },
      { vendedorId: "bia", motivo: `Operação ${segunda.operacaoId} chegou com conteúdos diferentes; não conta até ser conferida.` },
    ]);
  });

  it("o mesmo operacaoId como linha e como recarga é conflito (id único na fonte): nenhum dos dois conta, os dois lados ficam pendentes", () => {
    const dez = linhas("ana", 10, 0);
    const [primeira] = dez;
    if (primeira === undefined) throw new Error("fixture");
    const s = simularCombinado({
      mes: DEZ,
      vendidoProdutos: { ana: 1_300_000, bia: 0 },
      linhas: dez,
      recargas: [recarga("41999990030", "bia", { operacaoId: primeira.operacaoId })],
    });
    expect(de(s, "ana")).toMatchObject({ linhas: 9, premio: 0, conclusivo: false });
    expect(de(s, "bia")).toMatchObject({ linhasRecarregadas: 0, beneficioRecargas: 0, conclusivo: false });
    expect(s.pendencias).toEqual([
      { vendedorId: "ana", motivo: `Operação ${primeira.operacaoId} aparece como linha e como recarga; não conta até ser conferida.` },
      { vendedorId: "bia", motivo: `Operação ${primeira.operacaoId} aparece como linha e como recarga; não conta até ser conferida.` },
    ]);
  });

  it("virada BRT: 31/12 23:59:59 (02:59:59Z) é dezembro; 01/01 00:00 (03:00Z) é janeiro; vendedor e loja originais da operação", () => {
    const fatos = [
      ...linhas("ana", 9, 0, "loja-a"),
      ...linhas("ana", 0, 1, "loja-c", "2027-01-01T02:59:59Z"),
      ...linhas("ana", 1, 0, "loja-c", "2027-01-01T03:00:00Z"),
    ];
    const dez = simularCombinado({ mes: DEZ, vendidoProdutos: { ana: 1_300_000 }, linhas: fatos, recargas: [] });
    expect(de(dez, "ana")).toMatchObject({ unidades: ["loja-a", "loja-c"], linhas: 10, premio: 50_000 });
    const jan = simularCombinado({ mes: "2027-01-01", vendidoProdutos: {}, linhas: fatos, recargas: [] });
    expect(de(jan, "ana")).toMatchObject({ unidades: ["loja-c"], linhas: 1, premio: 0 });
  });

  it("estorno não tem regra aprovada na combinada: a operação estornada não conta e vira pendência (sem inventar desconto)", () => {
    const fatos = [...linhas("ana", 10, 0)];
    const [primeira] = fatos;
    if (primeira === undefined) throw new Error("fixture");
    fatos[0] = { ...primeira, estornado: true };
    const s = simularCombinado({ mes: DEZ, vendidoProdutos: { ana: 1_800_000 }, linhas: fatos, recargas: [] });
    expect(de(s, "ana")).toMatchObject({ linhas: 9, premio: 0, conclusivo: false });
    expect(s.pendencias).toEqual([{ vendedorId: "ana", motivo: `Operação ${primeira.operacaoId} estornada: a regra combinada não tem estorno aprovado; não conta até decisão.` }]);
  });

  it("recarga: R$ 5 uma vez por linha ativa no mês, ao vendedor original; não entra nas 10; replay da mesma recarga não soma", () => {
    const repetida = recarga("41999990001", "ana", { confirmadoEm: em("2026-12-03T15:00:00Z") });
    const s = simularCombinado({
      mes: DEZ,
      vendidoProdutos: { ana: 1_300_000 },
      linhas: linhas("ana", 9, 0),
      recargas: [
        repetida, { ...repetida },
        recarga("41999990001", "ana", { confirmadoEm: em("2026-12-20T15:00:00Z") }), // a mesma linha de novo no mês
        recarga("41999990002", "ana"),
        recarga("41999990003", "ana", { confirmadoEm: em("2026-11-30T15:00:00Z") }), // novembro
        recarga("41999990005", "ana", { linhaAtiva: false }),
      ],
    });
    expect(de(s, "ana")).toEqual({
      vendedorId: "ana", unidades: ["loja-a"], linhas: 9, vendidoProdutos: 1_300_000, premio: 0, linhasRecarregadas: 2, beneficioRecargas: 1_000, total: 1_000, conclusivo: true,
    });
    expect(s.pendencias).toEqual([]);
  });

  it("duas recargas da mesma linha por vendedores diferentes: pagam uma vez ao original; originais divergentes, ausentes ou recarga estornada ficam pendentes", () => {
    const s = simularCombinado({
      mes: DEZ,
      vendidoProdutos: { ana: 0, bia: 0 },
      linhas: [],
      recargas: [
        recarga("41999990010", "ana"), // feita no balcão da bia, mas a linha é da ana
        recarga("41999990010", "ana", { confirmadoEm: em("2026-12-04T15:00:00Z") }),
        recarga("41999990011", "ana"),
        recarga("41999990011", "bia"),
        recarga("41999990012", null),
        recarga("41999990013", "ana", { estornado: true, operacaoId: "rc-estornada" }),
      ],
    });
    expect(de(s, "ana")).toMatchObject({ linhasRecarregadas: 1, beneficioRecargas: 500, total: 500, conclusivo: false });
    expect(de(s, "bia")).toMatchObject({ linhasRecarregadas: 0, beneficioRecargas: 0, total: 0, conclusivo: false });
    expect(s.pendencias).toEqual([
      { vendedorId: "ana", motivo: "Recarga rc-estornada (linha final 0013) estornada: sem regra aprovada; não conta até decisão." },
      { vendedorId: "ana", motivo: "Linha final 0011: recargas com vendedor ou loja originais diferentes; a atribuição precisa de decisão." },
      { vendedorId: "bia", motivo: "Linha final 0011: recargas com vendedor ou loja originais diferentes; a atribuição precisa de decisão." },
      { vendedorId: null, motivo: "Linha final 0012: recarga sem vendedor ou loja originais; não paga até ser atribuída." },
    ]);
  });

  it("prêmio e recarga somam no total sem duplicar; a mesma linha paga em cada mês; entrada inválida é recusada", () => {
    const recargas = [recarga("41999990020", "ana"), recarga("41999990020", "ana", { confirmadoEm: em("2027-01-15T15:00:00Z") })];
    const dez = simularCombinado({ mes: DEZ, vendidoProdutos: { ana: 1_800_000 }, linhas: linhas("ana", 10, 0), recargas });
    expect(de(dez, "ana")).toMatchObject({ premio: 80_000, beneficioRecargas: 500, total: 80_500 });
    expect(de(simularCombinado({ mes: "2027-01-01", vendidoProdutos: {}, linhas: [], recargas }), "ana")?.beneficioRecargas).toBe(500);
    expect(() => simularCombinado({ mes: "2026-13-01", vendidoProdutos: {}, linhas: [], recargas: [] })).toThrow(RangeError);
    expect(() => simularCombinado({ mes: DEZ, vendidoProdutos: { ana: 1.5 }, linhas: [], recargas: [] })).toThrow(RangeError);
  });
});
