// V6.1 (porte de 27/12): os 6 cenários do teste original (Ora-5G-Vitrine-V6.1-Animacoes, tests/movimento.test.mjs) contra
// o módulo em TypeScript, com uma cena e um objeto de mentira. Movimento reduzido: o chamador (iniciar.ts) não inicia.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

import { iniciarObjetosNaRolagem } from "./objeto-na-rolagem";
import type { Quadro } from "./rolagem";

function cenario({ mobile = false, inicio = 0, topo = 1600, altura = 450, hero = false } = {}) {
  let quadro: Quadro | undefined;
  let entradas = 0, tirado = false, desconectado = false;
  const classes = new Set<string>();
  const classList = { add: (n: string) => { expect(n).toBe("ora-objeto-despertar"); entradas++; classes.add(n); }, remove: (n: string) => { classes.delete(n); } };
  const objeto = { style: { transform: "" }, firstElementChild: { classList } };
  const controle = new AbortController();
  const tela = { y: inicio, w: mobile ? 390 : 1280, h: mobile ? 844 : 900, celular: mobile };
  const cena = { dataset: { objetoCena: hero ? "hero" : "" }, offsetHeight: altura, querySelector: () => objeto, getBoundingClientRect: () => ({ top: topo - tela.y }) };
  vi.stubGlobal("window", { get scrollY() { return tela.y; }, addEventListener: () => undefined });
  vi.stubGlobal("document", { fonts: { ready: Promise.resolve() } });
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() { desconectado = true; } });
  const raiz = { querySelectorAll: () => [cena], querySelector: () => null };
  iniciarObjetosNaRolagem(raiz as never, tela as never, (f) => { quadro = f; return () => { tirado = true; }; }, controle.signal);
  return {
    objeto, classes, abortar: () => controle.abort(),
    get tirado() { return tirado; }, get desconectado() { return desconectado; },
    rolar(y: number) { tela.y = y; for (let i = 0; i < 120; i++) quadro?.(1 / 60, 0); },
    y: () => Number(objeto.style.transform.match(/,(-?[\d.]+)px/)?.[1]),
    get entradas() { return entradas; },
  };
}

afterEach(() => { vi.unstubAllGlobals(); });

describe("V6.1: o objeto na rolagem", () => {
  it("a peça sobe mais devagar que o conteúdo e volta à mesma pose", () => {
    const c = cenario();
    c.rolar(840);
    const inicial = c.y();
    c.rolar(950);
    expect(c.y()).toBeGreaterThan(inicial);
    expect(c.y() - inicial).toBeLessThan(110);
    c.rolar(840);
    expect(c.y()).toBe(inicial);
  });

  it("entrada única, inclusive ao voltar pela rolagem", () => {
    const c = cenario();
    c.rolar(750);
    expect(c.entradas).toBe(0);
    for (const y of [850, 1200, 500, 850]) c.rolar(y);
    expect(c.entradas).toBe(1);
  });

  it("no celular o deslocamento fica no enquadramento (até 34 px)", () => {
    const c = cenario({ mobile: true });
    c.rolar(850);
    const a = c.y();
    c.rolar(1770);
    const b = c.y();
    expect(Math.abs(a)).toBeLessThanOrEqual(34);
    expect(Math.abs(b)).toBeLessThanOrEqual(34);
    expect(b).toBeGreaterThan(a);
  });

  it("link direto ou salto de seção não toca a entrada fora de hora", () => {
    const a = cenario({ topo: 3200, inicio: 0 });
    a.rolar(3050);
    expect(a.entradas).toBe(0);
    expect(Number.isFinite(a.y())).toBe(true);
    const b = cenario({ inicio: 1900 });
    b.rolar(1900);
    expect(b.entradas).toBe(0);
  });

  it("movimento reduzido: o início não liga a coreografia e o CSS desliga entrada e trajetória", () => {
    const pasta = join(__dirname, "..");
    expect(readFileSync(join(__dirname, "iniciar.ts"), "utf8")).toContain("if (!reduzido) iniciarObjetosNaRolagem(");
    const css = readFileSync(join(pasta, "vitrine.css"), "utf8");
    expect(css).toMatch(/prefers-reduced-motion:reduce\) \{\s*\.ora-site \.ora-objeto-despertar \{\s*animation: none\s*\}\s*\.ora-site \[data-objeto\] \{\s*transform: none !important/);
    expect(css).toMatch(/\[data-objeto\]:has\(:focus-visible\)>\.ora-objeto-despertar \{\s*animation: none/);
  });

  it("no computador o deslocamento para em 74 px (12% da cena e 9% da tela dariam mais)", () => {
    const c = cenario({ altura: 900 });
    let maior = 0;
    for (let y = 710; y <= 2490; y += 10) {
      c.rolar(y);
      expect(Number.isFinite(c.y())).toBe(true);
      maior = Math.max(maior, Math.abs(c.y()));
    }
    expect(maior).toBeLessThanOrEqual(74);
    expect(maior).toBeGreaterThan(73);
  });

  it("abort: tira o quadro e o observador, limpa a pose e a classe da entrada", () => {
    const c = cenario();
    c.rolar(850);
    expect(c.classes.has("ora-objeto-despertar")).toBe(true);
    expect(c.objeto.style.transform).not.toBe("");
    c.abortar();
    expect(c.tirado).toBe(true);
    expect(c.desconectado).toBe(true);
    expect(c.objeto.style.transform).toBe("");
    expect(c.classes.has("ora-objeto-despertar")).toBe(false);
  });

  it("destaque da loja emerge uma vez; rolar e voltar não reinicia", () => {
    const c = cenario({ hero: true, topo: 70 });
    c.rolar(0);
    const y = c.y();
    c.rolar(300);
    expect(c.y()).toBeGreaterThan(y);
    c.rolar(0);
    expect(c.y()).toBe(y);
    expect(c.entradas).toBe(1);
  });
});
