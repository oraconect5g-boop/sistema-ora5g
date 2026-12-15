// As telas com guias (T5f, T5h e T5g; pedido do dono de 14/12): o que cada papel vê em cada conjunto, a guia acesa, o número
// do que espera em cada guia, a loja que passa de uma guia do financeiro para outra e que cada tela do conjunto desenha as
// guias com o próprio endereço. Sem sessão real nem banco: só as permissões de cada papel (as do banco que estas guias usam).
// O next/link é trocado por um que repassa o aria-current, como em menu-aceso.test.ts.
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/link", () => ({
  default: (props: { href: string; "aria-current"?: string; children?: unknown }) =>
    createElement("a", { href: props.href, "aria-current": props["aria-current"] }, props.children as never),
}));

import { Guias, guiasVisiveis, TELAS_COM_GUIAS, type TelaComGuias } from "./Guias";

// Só as permissões que estas guias perguntam (papel_permissoes no banco: fundação, fotos, importação, a central e as do
// financeiro, as mesmas de lib/acesso/menu.test.ts).
const FINANCEIRO_DO_DONO = ["venda.ver_unidade", "venda.ver_todas", "metas.gerir", "metas.ver_unidade", "metas.ver_propria", "conta_pagar.gerir", "resultado.ver", "previsao.ver", "pagamento.conciliar", "terminal.gerir"];
const PAPEL = {
  dono: ["catalogo.gerir", "catalogo.fotos", "importacao.aprovar", "desconto.aprovar", "nota.aprovar", "usuarios.gerir", "unidades.gerir", "integracoes.chaves", ...FINANCEIRO_DO_DONO],
  administrador: ["catalogo.gerir", "importacao.executar", "usuarios.gerir", "unidades.gerir", "venda.ver_todas"],
  gerente: ["catalogo.fotos", "desconto.aprovar", "nota.aprovar", "venda.ver_unidade", "metas.gerir", "metas.ver_unidade", "conta_pagar.gerir", "pagamento.conciliar", "terminal.gerir"],
  vendedor: ["venda.registrar", "metas.ver_propria"],
  tecnico: [],
} as const;
type Papel = keyof typeof PAPEL;
const rotulos = (tela: TelaComGuias, papel: Papel) => guiasVisiveis(tela, new Set(PAPEL[papel])).map((g) => g.rotulo);
const sessao = (papel: Papel, pendencias = { aprovacoes: 0, notas: 0 }) => ({ molde: { permissoes: new Set<string>(PAPEL[papel]), nome: null, vinculos: [], pendencias } });
const desenhar = (tela: TelaComGuias, ativa: string, s: ReturnType<typeof sessao>, loja?: string | null) =>
  renderToStaticMarkup(createElement(Guias, { tela, ativa, sessao: s, loja }));
const enderecos = (html: string) => [...html.matchAll(/<a href="([^"]+)"/g)].map((m) => m[1]);
const acesa = (html: string) => [...html.matchAll(/<a href="([^"]+)" aria-current="true"/g)].map((m) => m[1]);
const app = join(new URL(".", import.meta.url).pathname, "..", "app");

describe("as guias do catálogo (T5f)", () => {
  it("cada papel vê só as guias que a permissão dele abre", () => {
    expect(rotulos("catalogo", "dono")).toEqual(["Catálogo e fotos", "Fotos em lote", "Cadastro", "Importar planilha"]);
    expect(rotulos("catalogo", "administrador")).toEqual(["Catálogo e fotos", "Cadastro", "Importar planilha"]);
    expect(rotulos("catalogo", "gerente")).toEqual(["Catálogo e fotos", "Fotos em lote"]);
    expect(rotulos("catalogo", "vendedor")).toEqual(["Catálogo e fotos"]);
    expect(rotulos("catalogo", "tecnico")).toEqual(["Catálogo e fotos"]);
  });

  it("os endereços são as telas de sempre; os Preços ficam dentro do Cadastro", () => {
    expect(TELAS_COM_GUIAS.catalogo.guias.map((g) => g.href)).toEqual(["/catalogo", "/catalogo/lote", "/produtos", "/produtos/importar"]);
  });

  it("desenha as guias com a acesa; com uma guia só (o vendedor), nada aparece", () => {
    const html = desenhar("catalogo", "/produtos", sessao("dono"));
    expect(html).toContain('aria-label="Telas do catálogo"');
    expect(enderecos(html)).toEqual(["/catalogo", "/catalogo/lote", "/produtos", "/produtos/importar"]);
    expect(acesa(html)).toEqual(["/produtos"]);
    // Fora da impressão, como as abas da Connect.
    expect(html.startsWith('<div class="nao-imprimir">')).toBe(true);
    expect(desenhar("catalogo", "/catalogo", sessao("vendedor"))).toBe("");
  });
});

describe("as guias das aprovações e da equipe (T5h)", () => {
  it("aprovações: Desconto e Notas para o dono e o gerente; ninguém mais", () => {
    for (const papel of ["dono", "gerente"] as const) expect(rotulos("aprovacoes", papel)).toEqual(["Desconto", "Notas"]);
    for (const papel of ["administrador", "vendedor", "tecnico"] as const) expect(rotulos("aprovacoes", papel)).toEqual([]);
    expect(TELAS_COM_GUIAS.aprovacoes.guias.map((g) => g.href)).toEqual(["/aprovacoes", "/notas"]);
    // Sem o aprovar nota (como o gerente depois do T4b), uma guia só: a tela fica como era.
    expect(guiasVisiveis("aprovacoes", new Set(["desconto.aprovar"])).map((g) => g.rotulo)).toEqual(["Desconto"]);
  });

  it("cada guia das aprovações mostra o número do que espera nela; o zero não aparece", () => {
    const html = desenhar("aprovacoes", "/notas", sessao("gerente", { aprovacoes: 2, notas: 5 }));
    expect(html).toContain('aria-label="Telas das aprovações"');
    expect(html).toMatch(/Desconto<span[^>]*>2<\/span>/);
    expect(html).toMatch(/Notas<span[^>]*>5<\/span>/);
    expect(acesa(html)).toEqual(["/notas"]);
    const semDesconto = desenhar("aprovacoes", "/aprovacoes", sessao("dono", { aprovacoes: 0, notas: 1 }));
    expect(semDesconto).not.toMatch(/Desconto<span/);
    expect(semDesconto).toMatch(/Notas<span[^>]*>1<\/span>/);
  });

  it("equipe e lojas: as três para o dono; o administrador sem a central; a gerência e o vendedor sem nenhuma", () => {
    expect(rotulos("equipe", "dono")).toEqual(["Equipe e acessos", "Lojas da rede", "Central de integrações"]);
    expect(rotulos("equipe", "administrador")).toEqual(["Equipe e acessos", "Lojas da rede"]);
    for (const papel of ["gerente", "vendedor", "tecnico"] as const) expect(rotulos("equipe", papel)).toEqual([]);
    const html = desenhar("equipe", "/integracoes", sessao("dono"));
    expect(enderecos(html)).toEqual(["/equipe", "/lojas", "/integracoes"]);
    expect(acesa(html)).toEqual(["/integracoes"]);
    // A equipe e as lojas não têm número.
    expect(html).not.toMatch(/<span class="numeros/);
  });
});

describe("as guias do financeiro (T5g)", () => {
  const LOJA = "00000000-0000-4000-8000-0000000000cc";
  it("na ordem do pedido do dono; cada papel vê só as telas que abre", () => {
    expect(rotulos("financeiro", "dono")).toEqual([
      "Visão geral", "Metas e desempenho", "Contas a pagar", "Resultado do mês", "Previsão de caixa", "Relatórios", "Conciliação", "Recebíveis",
      "Financeiras", "Maquininhas", "Saúde da operação",
    ]);
    // A gerência sem o resultado e a previsão (só do dono); o administrador sem as telas da loja (conciliar, maquininhas,
    // contas e metas).
    expect(rotulos("financeiro", "gerente")).toEqual([
      "Visão geral", "Metas e desempenho", "Contas a pagar", "Relatórios", "Conciliação", "Recebíveis", "Financeiras", "Maquininhas", "Saúde da operação",
    ]);
    expect(rotulos("financeiro", "administrador")).toEqual(["Visão geral", "Relatórios", "Saúde da operação"]);
    // O vendedor só abre as próprias metas: uma guia só, nada aparece (as metas dele ficam no menu, sozinhas).
    expect(rotulos("financeiro", "vendedor")).toEqual(["Metas e desempenho"]);
    expect(desenhar("financeiro", "/metas", sessao("vendedor"))).toBe("");
    expect(rotulos("financeiro", "tecnico")).toEqual([]);
  });

  it("os endereços são as telas de sempre", () => {
    expect(TELAS_COM_GUIAS.financeiro.guias.map((g) => g.href)).toEqual([
      "/financeiro", "/metas", "/contas-a-pagar", "/resultado", "/previsao", "/relatorios", "/pagamentos/conciliacao", "/pagamentos/recebiveis",
      "/pagamentos/financeiras", "/pagamentos/maquininhas", "/operacao",
    ]);
  });

  it("a loja escolhida passa para as telas que aceitam a loja no endereço; a rede e o padrão de cada tela, não", () => {
    const html = desenhar("financeiro", "/relatorios", sessao("dono"), LOJA);
    expect(html).toContain('aria-label="Telas do financeiro"');
    expect(enderecos(html)).toEqual([
      `/financeiro?loja=${LOJA}`, `/metas?loja=${LOJA}`, `/contas-a-pagar?loja=${LOJA}`, `/resultado?loja=${LOJA}`, `/previsao?loja=${LOJA}`,
      `/relatorios?loja=${LOJA}`, "/pagamentos/conciliacao", `/pagamentos/recebiveis?loja=${LOJA}`, "/pagamentos/financeiras", "/pagamentos/maquininhas", "/operacao",
    ]);
    expect(acesa(html)).toEqual([`/relatorios?loja=${LOJA}`]);
    for (const loja of ["rede", "todas", null, undefined, "x' onmouseover='1"]) {
      expect(enderecos(desenhar("financeiro", "/financeiro", sessao("dono"), loja)).filter((e) => e?.includes("?"))).toEqual([]);
    }
  });
});

describe("toda tela de um conjunto desenha as guias, com a própria guia acesa", () => {
  for (const [tela, { guias }] of Object.entries(TELAS_COM_GUIAS)) {
    for (const { href } of guias) {
      it(`${href} (${tela})`, () => {
        const pagina = readFileSync(join(app, ...href.split("/").filter(Boolean), "page.tsx"), "utf8");
        expect(pagina).toContain(`<Guias tela="${tela}" ativa="${href}" sessao={sessao}`);
      });
    }
  }
});

describe("as telas de um conjunto têm a mesma largura (trocar de guia não mexe no topo)", () => {
  /** A largura da tela: a primeira que ela passa ao molde (a da tela com dados; o aviso de sem permissão fica na padrão), como
   * em esqueletos.test.ts; sem nenhuma, a padrão. */
  const largura = (href: string) => /\blargura="([^"]+)"/.exec(readFileSync(join(app, ...href.split("/").filter(Boolean), "page.tsx"), "utf8"))?.[1] ?? "max-w-3xl";
  for (const [tela, { guias }] of Object.entries(TELAS_COM_GUIAS)) {
    it(tela, () => {
      expect(new Set(guias.map((g) => largura(g.href))).size).toBe(1);
    });
  }
});
