// A abertura do Sinal (porte de 27/12): regras puras, a pintura do servidor vazia (o conteúdo não espera a lente) e o CSS
// sem cliques e com "reduzir movimento". O navegador de verdade fica para o aceite tela a tela (o /inicio pede login).
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { AberturaSinal } from "../../componentes/AberturaSinal";
import { CHAVE_DA_ABERTURA, deveAbrir, programarAbertura, raioDaLente, TEMPOS_DA_ABERTURA, type FaseDaAbertura } from "./abertura";

/** Relógio e sessionStorage falsos: os temporizadores só correm quando o teste manda. */
function ambienteFalso(o: { reduzido?: boolean; ler?: "falha"; gravar?: "falha"; guardado?: string } = {}) {
  const guardado = new Map<string, string>(o.guardado ? [[CHAVE_DA_ABERTURA, o.guardado]] : []);
  const pendentes = new Map<number, { ms: number; f: () => void }>();
  let proximo = 1;
  const fases: (FaseDaAbertura | null)[] = [];
  const ambiente = {
    reduzido: () => Boolean(o.reduzido),
    armazenamento: () => ({
      getItem: (c: string) => { if (o.ler === "falha") throw new Error("SecurityError"); return guardado.get(c) ?? null; },
      setItem: (c: string, v: string) => { if (o.gravar === "falha") throw new Error("QuotaExceededError"); guardado.set(c, v); },
    }),
    depois: (ms: number, f: () => void) => { pendentes.set(proximo, { ms, f }); return proximo++; },
    cancelar: (r: number) => void pendentes.delete(r),
    tela: () => ({ largura: 360, altura: 800 }),
  };
  const montar = () => programarAbertura(ambiente, (fase) => fases.push(fase));
  /** Corre, em ordem de tempo, os temporizadores até `ate` ms. */
  const correr = (ate = Infinity) => {
    for (const [r, t] of [...pendentes].sort((a, b) => a[1].ms - b[1].ms)) if (t.ms <= ate) { pendentes.delete(r); t.f(); }
  };
  return { montar, correr, fases, guardado, pendentes };
}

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

  it("StrictMode: a montagem desfeita antes do primeiro temporizador não grava; a segunda abre e grava ao aparecer", () => {
    const a = ambienteFalso();
    const limpar = a.montar();
    limpar();
    expect(a.pendentes.size).toBe(0);
    expect(a.guardado.has(CHAVE_DA_ABERTURA)).toBe(false);
    a.montar();
    expect(a.guardado.has(CHAVE_DA_ABERTURA)).toBe(false);
    a.correr(0);
    expect(a.fases).toEqual(["marca"]);
    expect(a.guardado.get(CHAVE_DA_ABERTURA)).toBe("1");
    a.correr();
    expect(a.fases).toEqual(["marca", "saindo", "lente", null]);
  });

  it("os tempos e as fases de antes: 0, 650, 810 e o fim em 2.060 (abaixo do teto)", () => {
    const a = ambienteFalso();
    a.montar();
    expect([...a.pendentes.values()].map((t) => t.ms)).toEqual([0, 650, 810, 2_060]);
  });

  it("sair da tela no meio cancela o que falta", () => {
    const a = ambienteFalso();
    const limpar = a.montar();
    a.correr(650);
    limpar();
    expect(a.pendentes.size).toBe(0);
    expect(a.fases).toEqual(["marca", "saindo"]);
  });

  it("não abre nem grava: já vista nesta aba, reduzir movimento, ou armazenamento que falha ao ler", () => {
    for (const o of [{ guardado: "1" }, { reduzido: true }, { ler: "falha" as const }]) {
      const a = ambienteFalso(o);
      a.montar();
      expect(a.pendentes.size, JSON.stringify(o)).toBe(0);
      expect(a.fases).toEqual([]);
    }
    const reduzido = ambienteFalso({ reduzido: true });
    reduzido.montar();
    expect(reduzido.guardado.has(CHAVE_DA_ABERTURA)).toBe(false);
  });

  it("só a gravação falha: a camada já apareceu e segue as fases", () => {
    const a = ambienteFalso({ gravar: "falha" });
    a.montar();
    expect(() => a.correr()).not.toThrow();
    expect(a.fases).toEqual(["marca", "saindo", "lente", null]);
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
