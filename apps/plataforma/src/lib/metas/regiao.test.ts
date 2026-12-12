// Testes unitários da agregação de metas por região (PERF-009): montarMetasPorRegiao.

import { describe, expect, it } from "vitest";

import { montarMetasPorRegiao } from "./regiao";

const REGIOES = [
  { id: "r1", nome: "Norte", ativa: true },
  { id: "r2", nome: "Sul", ativa: true },
  { id: "r3", nome: "Inativa", ativa: false },
];

const METAS = {
  mes: "2026-11",
  diasNoMes: 30,
  diasDecorridos: 15,
  lojas: [
    { unidadeId: "r1", metas: { vendido_liquido: 1_000_000, aparelhos: 50 }, realizado: { vendido_liquido: 500_000, aparelhos: 25, chips: 0, acessorios: 0, connect: 0 } },
    { unidadeId: "r1", metas: { vendido_liquido: 500_000, aparelhos: 30 }, realizado: { vendido_liquido: 400_000, aparelhos: 20, chips: 0, acessorios: 0, connect: 0 } },
    { unidadeId: "r2", metas: { vendido_liquido: 800_000, aparelhos: 40 }, realizado: { vendido_liquido: 300_000, aparelhos: 10, chips: 0, acessorios: 0, connect: 0 } },
    { unidadeId: "r2", metas: { vendido_liquido: 200_000, aparelhos: 10 }, realizado: { vendido_liquido: 100_000, aparelhos: 5, chips: 0, acessorios: 0, connect: 0 } },
  ],
};

describe("montarMetasPorRegiao", () => {
  it("agrupa por região e soma metas/realizado", () => {
    const resultado = montarMetasPorRegiao(METAS, REGIOES);
    expect(resultado.regioes).toHaveLength(2); // só ativas

    const norte = resultado.porRegiao.find((r) => r.regiaoNome === "Norte")!;
    expect(norte.lojas).toBe(2);
    expect(norte.total).toBeCloseTo(1_000_000 + 50 + 500_000 + 30, 2);
    expect(norte.parcial).toBeCloseTo(500_000 + 25 + 400_000 + 20, 2);
    expect(norte.percentual).toBeCloseTo((500_000 + 25 + 400_000 + 20) / (1_000_000 + 50 + 500_000 + 30), 2);

    const sul = resultado.porRegiao.find((r) => r.regiaoNome === "Sul")!;
    expect(sul.lojas).toBe(2);
    expect(sul.total).toBeCloseTo(800_000 + 40 + 200_000 + 10, 2);
    expect(sul.parcial).toBeCloseTo(300_000 + 10 + 100_000 + 5, 2);
  });

  it("retorna zero quando não há lojas", () => {
    const resultado = montarMetasPorRegiao({ ...METAS, lojas: [] }, REGIOES);
    expect(resultado.porRegiao).toHaveLength(2);
    expect(resultado.porRegiao.every((r) => r.total === 0 && r.parcial === 0 && r.percentual === 0)).toBe(true);
  });

  it("exclui regiões inativas", () => {
    const resultado = montarMetasPorRegiao(METAS, REGIOES);
    expect(resultado.porRegiao.some((r) => r.regiaoNome === "Inativa")).toBe(false);
  });

  it("calcula percentual zero quando meta é zero", () => {
    const resultado = montarMetasPorRegiao({
      ...METAS,
      lojas: [{ unidadeId: "r1", metas: {}, realizado: { vendido_liquido: 0, aparelhos: 0, chips: 0, acessorios: 0, connect: 0 } }],
    }, REGIOES);
    const norte = resultado.porRegiao.find((r) => r.regiaoNome === "Norte")!;
    expect(norte.percentual).toBe(0);
  });
});
