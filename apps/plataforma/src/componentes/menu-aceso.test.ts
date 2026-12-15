// Aceite de 09/12: num menu com pai e filho (Funil em /crm, Agenda em /crm/agenda), só o item mais específico acende, no
// menu lateral do computador e na barra do celular, contando os atalhos e o "Mais" juntos. O teste da regra está em
// LinkNavegacao.test.ts; este confere que os dois menus usam a regra. O next/link é trocado por um que repassa o aria-current.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

const rota = vi.hoisted(() => ({ atual: "/" }));
vi.mock("next/navigation", () => ({ usePathname: () => rota.atual }));
vi.mock("next/link", () => ({
  default: (props: { href: string; "aria-current"?: string; children?: unknown }) =>
    createElement("a", { href: props.href, "aria-current": props["aria-current"] }, props.children as never),
}));

import { NavegacaoCelular, type ItemNavegacao } from "./NavegacaoCelular";
import { Trilho } from "./Trilho";

const item = (href: string): ItemNavegacao => ({ href, titulo: href.slice(1), curto: href.slice(1), icone: "inicio" });
const acesos = (html: string) => [...html.matchAll(/<a href="([^"]+)" aria-current="page"/g)].map((m) => m[1]);
/** O botão "Mais" aceso ganha o círculo azul. */
const maisAceso = (html: string) => /aria-haspopup="dialog"[^>]*><span class="[^"]*\bbg-acao"/.test(html);

describe("o menu lateral do computador", () => {
  const trilho = (caminho: string) => {
    rota.atual = caminho;
    const grupos = [{ grupo: "Clientes", itens: ["/inicio", "/clientes", "/crm", "/crm/agenda"].map(item) }];
    return renderToStaticMarkup(createElement(Trilho, { inicio: "/inicio", grupos, pessoa: "Ana", papel: "Gerente", versao: "v0" }));
  };

  it("na Agenda, só a Agenda acende; numa oportunidade, só o Funil", () => {
    expect(acesos(trilho("/crm/agenda"))).toEqual(["/crm/agenda"]);
    expect(acesos(trilho("/crm/123"))).toEqual(["/crm"]);
    expect(acesos(trilho("/inicio"))).toEqual(["/inicio"]);
  });

  it("T5f: numa guia (o Cadastro, em /produtos), acende o item da tela com guias (o Catálogo)", () => {
    rota.atual = "/produtos/importar";
    const grupos = [{ grupo: "Estoque e catálogo", itens: [item("/inicio"), { ...item("/catalogo"), tambem: ["/produtos"] }] }];
    expect(acesos(renderToStaticMarkup(createElement(Trilho, { inicio: "/inicio", grupos, pessoa: "Ana", papel: "Dono", versao: "v0" })))).toEqual(["/catalogo"]);
  });
});

describe("a barra do celular", () => {
  const barra = (caminho: string, atalhos: string[], doMais: string[]) => {
    rota.atual = caminho;
    return renderToStaticMarkup(createElement(NavegacaoCelular, {
      atalhos: atalhos.map(item), grupos: [{ grupo: "Clientes", itens: doMais.map(item) }], pessoa: "Ana", papel: "Gerente", loja: "Loja",
    }));
  };

  it("com Funil e Agenda no \"Mais\" (o menu de hoje), só a Agenda acende, e o \"Mais\" também", () => {
    const html = barra("/crm/agenda", ["/inicio", "/vender", "/vendas"], ["/crm", "/crm/agenda"]);
    expect(acesos(html)).toEqual(["/crm/agenda"]);
    expect(maisAceso(html)).toBe(true);
  });

  it("T5f: numa guia, acende o item da tela com guias, nos atalhos ou no \"Mais\"", () => {
    rota.atual = "/produtos";
    const catalogo = { ...item("/catalogo"), tambem: ["/produtos"] };
    const noMais = renderToStaticMarkup(createElement(NavegacaoCelular, {
      atalhos: [item("/inicio"), item("/vender")], grupos: [{ grupo: "Estoque e catálogo", itens: [catalogo] }], pessoa: "Ana", papel: "Dono", loja: "Loja",
    }));
    expect(acesos(noMais)).toEqual(["/catalogo"]);
    expect(maisAceso(noMais)).toBe(true);
    const nosAtalhos = renderToStaticMarkup(createElement(NavegacaoCelular, {
      atalhos: [item("/inicio"), catalogo], grupos: [{ grupo: "Operação", itens: [item("/vendas")] }], pessoa: "Ana", papel: "Dono", loja: "Loja",
    }));
    expect(acesos(nosAtalhos)).toEqual(["/catalogo"]);
    expect(maisAceso(nosAtalhos)).toBe(false);
  });

  it("com a Agenda nos atalhos e o Funil no \"Mais\", acende só o atalho; numa oportunidade, só o Funil e o \"Mais\"", () => {
    const agenda = barra("/crm/agenda", ["/inicio", "/crm/agenda"], ["/crm", "/financeiro"]);
    expect(acesos(agenda)).toEqual(["/crm/agenda"]);
    expect(maisAceso(agenda)).toBe(false);
    const oportunidade = barra("/crm/123", ["/inicio", "/crm/agenda"], ["/crm", "/financeiro"]);
    expect(acesos(oportunidade)).toEqual(["/crm"]);
    expect(maisAceso(oportunidade)).toBe(true);
  });
});
