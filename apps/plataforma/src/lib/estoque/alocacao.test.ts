import { describe, expect, it } from "vitest";

import { disponivelComAlocacao } from "./alocacao";

describe("alocação de estoque (INV-012)", () => {
  it("diminui o disponível pelo alocado", () => {
    expect(disponivelComAlocacao(10, 3, 2)).toBe(5);
  });

  it("não fica negativo", () => {
    expect(disponivelComAlocacao(5, 0, 10)).toBe(0);
  });

  it("sem alocação mantém o cálculo original", () => {
    expect(disponivelComAlocacao(10, 3, 0)).toBe(7);
  });

  it("zera com tudo alocado", () => {
    expect(disponivelComAlocacao(5, 5, 0)).toBe(0);
  });
});
