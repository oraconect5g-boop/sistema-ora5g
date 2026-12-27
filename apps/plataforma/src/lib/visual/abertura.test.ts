// A abertura do Sinal (porte de 27/12): regras puras, a pintura do servidor vazia (o conteúdo não espera a lente) e o CSS
// sem cliques e com "reduzir movimento". O navegador de verdade fica para o aceite tela a tela (o /inicio pede login).
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { AberturaSinal } from "../../componentes/AberturaSinal";
import { CHAVE_DA_ABERTURA, deveAbrir, raioDaLente, TEMPOS_DA_ABERTURA } from "./abertura";

const ler = (caminho: string) => readFileSync(join(__dirname, "..", "..", caminho), "utf8");

describe("a abertura do Sinal", () => {
  it("abre só sem reduzir movimento e uma vez por aba", () => {
    expect(deveAbrir({ reduzido: false, jaAbriu: false })).toBe(true);
    expect(deveAbrir({ reduzido: true, jaAbriu: false })).toBe(false);
    expect(deveAbrir({ reduzido: false, jaAbriu: true })).toBe(false);
  });

  it("a lente passa dos cantos (meia diagonal) e tudo acaba antes do teto", () => {
    expect(raioDaLente(360, 800)).toBe("438.6px");
    const { marca, saida, lente, maximo } = TEMPOS_DA_ABERTURA;
    expect(marca + saida + lente).toBeLessThan(maximo);
  });

  it("no servidor não desenha nada: o conteúdo e o teclado não esperam a abertura", () => {
    expect(renderToString(createElement(AberturaSinal))).toBe("");
  });

  it("a camada é enfeite: sem cliques, escondida dos leitores de tela, fora com reduzir movimento", () => {
    const css = ler("componentes/abertura-sinal.css");
    expect(css).toMatch(/\.ora-abertura \{[^}]*pointer-events: none/);
    expect(css).toMatch(/@media \(prefers-reduced-motion: reduce\) \{\s*\.ora-abertura \{ display: none; \}/);
    // Escopo: toda regra do arquivo é da abertura.
    const seletores = css.replace(/\/\*[\s\S]*?\*\//g, "").match(/^[^@\s{}][^{]*\{/gm) ?? [];
    for (const s of seletores) expect(s, s).toMatch(/^\.ora-abertura|^(from|to|\d+%)\b/);
    const componente = ler("componentes/AberturaSinal.tsx");
    expect(componente).toContain('aria-hidden="true"');
    expect(componente).toContain("clearTimeout");
    expect(componente).not.toMatch(/innerHTML|dangerouslySetInnerHTML/);
  });

  it("a tela de entrada apaga a marca: o próximo login vê de novo; só o /inicio monta a abertura", () => {
    expect(ler("componentes/EsquecerLembrancas.tsx")).toContain("sessionStorage.removeItem(CHAVE_DA_ABERTURA)");
    expect(CHAVE_DA_ABERTURA).toBe("ora-sinal-abriu");
    expect(ler("app/inicio/page.tsx")).toContain("<AberturaSinal />");
  });
});
