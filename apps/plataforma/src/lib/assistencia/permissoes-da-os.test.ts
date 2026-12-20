import { describe, expect, it, vi } from "vitest";

import { unidadesParaEstorno } from "./permissoes-da-os";

describe("unidades de estoque que podem receber o estorno de uma OS aberta", () => {
  const pecas = [
    { unidade_id: "atual", devolvida_em: null },
    { unidade_id: "anterior", devolvida_em: null },
    { unidade_id: "anterior", devolvida_em: null },
    { unidade_id: "outra", devolvida_em: null },
    { unidade_id: "encerrada", devolvida_em: "2026-12-19" },
  ];

  it("o técnico responsável só recebe a opção para peças da assistência em que atua", async () => {
    const consulta = vi.fn(async () => true);
    expect(await unidadesParaEstorno(pecas, "atual", { tecnico: true, gerencia: false }, consulta)).toEqual(new Set(["atual"]));
    expect(consulta).not.toHaveBeenCalled();
  });

  it("a gerência da OS só recebe a opção na assistência anterior se puder geri-la", async () => {
    const consulta = vi.fn(async (unidade: string) => unidade === "anterior");
    expect(await unidadesParaEstorno(pecas, "atual", { tecnico: false, gerencia: true }, consulta)).toEqual(new Set(["atual", "anterior"]));
    expect(consulta.mock.calls.map(([unidade]) => unidade).sort()).toEqual(["anterior", "outra"]);
  });

  it("um leitor não recebe opção de estorno em nenhuma unidade", async () => {
    const consulta = vi.fn(async () => true);
    expect(await unidadesParaEstorno(pecas, "atual", { tecnico: false, gerencia: false }, consulta)).toEqual(new Set());
    expect(consulta).not.toHaveBeenCalled();
  });
});
