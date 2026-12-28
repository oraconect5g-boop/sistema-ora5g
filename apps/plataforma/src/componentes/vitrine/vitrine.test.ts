// A vitrine V6 (ONLINE-001): para onde leva cada botão da home e do topo da loja, o que o texto promete, que as imagens
// são a ilustração própria (ORA-V6-0054) e onde ficam os pontos do globo. Sem navegador: os componentes não têm estado
// (o Movimento, que liga a animação, não desenha nada).
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { isValidElement, type ReactElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("next/font/google", () => ({ Archivo: () => ({ variable: "fonte-vitrine" }) }));

import Inicio from "../../app/page";
import { ATENDIMENTO } from "./partes";
import { PONTOS_DO_GLOBO_PARADO, REGIOES } from "./regioes";
import { Aparelhos, Credito, HeroDaLoja, Modelos, Rodape } from "./secoes";

type Elemento = ReactElement<Record<string, unknown>>;
// os componentes da vitrine são funções; o Link do Next fica fechado (é um forwardRef, não uma função)
const desenho = (e: Elemento) => (typeof e.type === "function" ? (e.type.name === "Movimento" ? null : (e.type as (p: unknown) => unknown)(e.props)) : undefined);

function elementos(no: unknown): Elemento[] {
  if (Array.isArray(no)) return no.flatMap(elementos);
  if (!isValidElement<Record<string, unknown>>(no)) return [];
  const aberto = desenho(no);
  return aberto === undefined ? [no, ...elementos(no.props.children)] : elementos(aberto);
}
/** o texto lido na tela: sem o que tem aria-hidden (a cópia do rótulo que rola, as palavras gigantes) */
function texto(no: unknown): string {
  if (typeof no === "string" || typeof no === "number") return String(no);
  if (Array.isArray(no)) return no.map(texto).join("");
  if (!isValidElement<Record<string, unknown>>(no) || no.props["aria-hidden"] === "true") return "";
  const aberto = desenho(no);
  return texto(aberto === undefined ? no.props.children : aberto);
}
const destinos = (no: unknown) => elementos(no).filter((e) => typeof e.props.href === "string").map((e) => [texto(e), e.props.href as string] as const);
const topoDaLoja = () => [HeroDaLoja(), Modelos(), Aparelhos({ modelosDoIphone: "#catalogo", modelosDeCelular: "#catalogo" }), Credito()];

afterEach(() => vi.unstubAllEnvs());

describe("a home V6 (ONLINE-001)", () => {
  it("o topo leva quem compra à loja e a equipe à entrada (A01); o link da demonstração só existe com ela no ar (DEMO-a)", () => {
    const acesso = elementos(Inicio()).find((e) => e.props["aria-label"] === "Acesso");
    expect(destinos(acesso)).toEqual([["Entrar", "/entrar"], ["Comprar", "/loja"]]);
    // 27/12: o portão da demo é de falha fechada; a fixture diz o ambiente de desenvolvimento explicitamente.
    vi.stubEnv("APP_ENV", "");
    expect(texto(Inicio())).not.toContain("demonstração");
    vi.stubEnv("APP_ENV", "development");
    expect(texto(Inicio())).toContain("Ver demonstração (dados fictícios)");
    vi.stubEnv("ORA_DEMO_DESLIGADA", "1");
    expect(texto(Inicio())).not.toContain("demonstração");
    expect(destinos(Inicio()).filter(([, href]) => href.startsWith("/demo"))).toEqual([]);
  });

  it("boleto, análise, ativação e portabilidade vão ao atendimento oficial; os modelos, à loja; nenhum outro endereço externo", () => {
    const home = new Map(destinos(Inicio()));
    for (const pedido of ["Solicitar portabilidade", "Pedir ativação", "Pedir análise do iPhone no boleto", "Pedir análise de crédito"]) {
      expect(home.get(pedido), pedido).toBe(ATENDIMENTO);
    }
    expect([home.get("Ver modelos de iPhone no boleto"), home.get("Ver modelos de celular no boleto"), home.get("Ver loja"), home.get("Ir para a loja")])
      .toEqual(["/loja#iphone", "/loja#celular", "/loja", "/loja"]);
    const externos = new Set([...destinos(Inicio()), ...destinos(topoDaLoja())].map(([, href]) => href).filter((href) => /^https?:/.test(href)));
    expect([...externos]).toEqual([ATENDIMENTO]);
  });

  it("a home tem um título só; o topo da loja tem o dele e leva ao catálogo real", () => {
    expect(elementos(Inicio()).filter((e) => e.type === "h1").map(texto)).toEqual(["Seu próximo celular. Sua linha com a Ora."]);
    expect(elementos(topoDaLoja()).filter((e) => e.type === "h1").map(texto)).toEqual(["Troque de celular."]);
    const loja = new Map(destinos(topoDaLoja()));
    expect([loja.get("Explorar catálogo"), loja.get("Ver modelos de iPhone no boleto"), loja.get("Pedir análise de crédito")]).toEqual(["#catalogo", "#catalogo", ATENDIMENTO]);
  });

  it("nada promete estoque, preço, aprovação ou ativação pelo site", () => {
    for (const pagina of [texto(Inicio()), texto(topoDaLoja())]) {
      expect(pagina).not.toMatch(/em estoque|pronta entrega|R\$|aprovação garantida|aprovado na hora|ativado automaticamente(?! pelo)/i);
      expect(pagina).toContain("sem indicação de modelo nem de estoque");
    }
  });

  it("os aparelhos são a ilustração própria, dita como ilustração, sem modelo nem ficha técnica; cada imagem existe", () => {
    const publico = fileURLToPath(new URL("../../../public", import.meta.url));
    const paginas = [Inicio(), topoDaLoja()];
    const imagens = elementos(paginas).filter((e) => e.type === "img");
    expect(imagens.length).toBeGreaterThanOrEqual(5);
    for (const img of imagens) {
      const caminhos = [img.props.src as string, ...String(img.props.srcSet ?? "").split(",").map((s) => s.trim().split(" ")[0] ?? "").filter(Boolean)];
      for (const caminho of caminhos) {
        expect(caminho).toMatch(/^\/vitrine\/aparelhos\/ilustracao-(iphone|celular)-(800|1600)\.webp$/);
        expect(existsSync(`${publico}${caminho}`), caminho).toBe(true);
      }
      expect(img.props.alt === "" || String(img.props.alt).startsWith("Ilustração"), String(img.props.alt)).toBe(true);
    }
    for (const figura of elementos(paginas).filter((e) => e.type === "figure")) {
      expect(elementos(figura.props.children).filter((e) => e.type === "figcaption").map(texto)).toEqual(["Ilustração, não é foto do aparelho."]);
    }
    for (const pagina of paginas.map(texto)) expect(pagina).not.toMatch(/Pro Max|Ultra|POCO|Galaxy|\d+\s?(GB|MP|mAh|Hz)\b|polegadas|megapixel/i);
    // o CSS só aponta para arquivos que existem (o globo parado; as texturas de fora saíram)
    const css = readFileSync(fileURLToPath(new URL("./vitrine.css", import.meta.url)), "utf8");
    const urls = [...css.matchAll(/url\('(\/vitrine\/[^']+)'\)/g)].map((m) => m[1] ?? "");
    expect(urls).toEqual(["/vitrine/texturas/globo-parado.webp"]);
    for (const url of urls) expect(existsSync(`${publico}${url}`), url).toBe(true);
  });
});

describe("o crédito das imagens do globo (J09)", () => {
  it("o rodapé credita a NASA e o GEBCO em texto lido na tela, sem dizer que o globo é ilustração própria nem sugerir endosso", () => {
    const legal = texto(Rodape({ demonstracao: false }));
    expect(legal).toContain("Globo adaptado de imagens da NASA Earth Observatory (Blue Marble, Reto Stöckli) e do GEBCO 2008 (GEBCO/BODC)");
    expect(legal).toContain("Aparelhos em ilustração própria");
    expect(legal).not.toMatch(/Globo e aparelhos em ilustração própria|parceri|apoio|endoss|oficial da NASA/i);
  });
});

describe("os pontos do globo (ONLINE-001)", () => {
  it("são 60, todos dentro do Brasil, e o globo parado desenha os mesmos 60", () => {
    expect(REGIOES).toHaveLength(60);
    for (const { lat, lon, nome } of REGIOES) expect(lat >= -34 && lat <= 5.3 && lon >= -74 && lon <= -34.7, nome).toBe(true);
    expect(PONTOS_DO_GLOBO_PARADO).toHaveLength(60);
  });
});
