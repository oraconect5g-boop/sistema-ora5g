import { describe, expect, it } from "vitest";

import { hrefAtivo } from "./LinkNavegacao";

// Aceite de 09/12: em /crm/agenda o menu lateral acendia o Funil (/crm) e a Agenda ao mesmo tempo.
describe("hrefAtivo: o item aceso do menu", () => {
  const menu = ["/inicio", "/vender", "/crm", "/crm/agenda", "/estoque"];

  it("acende só o item mais específico quando pai e filho estão no menu", () => {
    expect(hrefAtivo("/crm/agenda", menu)).toBe("/crm/agenda");
    expect(hrefAtivo("/crm", menu)).toBe("/crm");
    expect(hrefAtivo("/crm/123", menu)).toBe("/crm");
    expect(hrefAtivo("/estoque/carga/9", menu)).toBe("/estoque");
  });

  it("não acende nada fora do menu nem por prefixo parecido; o Início só na própria tela", () => {
    expect(hrefAtivo("/conta", menu)).toBeUndefined();
    expect(hrefAtivo("/crmx", menu)).toBeUndefined();
    expect(hrefAtivo("/inicio", menu)).toBe("/inicio");
    expect(hrefAtivo("/inicio/qualquer", menu)).toBeUndefined();
  });

  it("a ordem dos itens no menu não muda o resultado", () => {
    expect(hrefAtivo("/crm/agenda", [...menu].reverse())).toBe("/crm/agenda");
  });
});
