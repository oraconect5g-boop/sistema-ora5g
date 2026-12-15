import { describe, expect, it } from "vitest";

import { hrefAtivo } from "./LinkNavegacao";

// Aceite de 09/12: em /crm/agenda o menu lateral acendia o Funil (/crm) e a Agenda ao mesmo tempo.
describe("hrefAtivo: o item aceso do menu", () => {
  const menu = ["/inicio", "/vender", "/crm", "/crm/agenda", "/estoque"].map((href) => ({ href }));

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

  // T5f: numa tela com guias, o item do menu (o pai) acende também nas telas das guias.
  it("o item de uma tela com guias acende nas telas das guias, e o item mais específico continua ganhando", () => {
    const comGuias = [{ href: "/inicio" }, { href: "/catalogo", tambem: ["/produtos"] }, { href: "/estoque" }];
    expect(hrefAtivo("/produtos", comGuias)).toBe("/catalogo");
    expect(hrefAtivo("/produtos/importar", comGuias)).toBe("/catalogo");
    expect(hrefAtivo("/catalogo/lote", comGuias)).toBe("/catalogo");
    expect(hrefAtivo("/produtosx", comGuias)).toBeUndefined();
    // Um item próprio mais específico que a guia ganha dela (o pai não "rouba" a tela de dentro).
    expect(hrefAtivo("/pagamentos/recebiveis", [{ href: "/financeiro", tambem: ["/pagamentos"] }, { href: "/pagamentos/recebiveis" }])).toBe("/pagamentos/recebiveis");
  });
});
