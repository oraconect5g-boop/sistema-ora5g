// T1 (A35, AD-VISUAL): o menu de tela cheia abre em dois quadros (a classe is-aberto anima). Escape, um segundo toque ou o
// fim da página logo depois de abrir, antes desses quadros, fecham sem reabrir e devolvem inert, rolagem e foco. Sem
// navegador: um DOM mínimo de mentira e quadros (requestAnimationFrame) disparados à mão, um a um.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { iniciarNav } from "./nav";

type Ouvinte = (e: { key?: string; target?: unknown }) => void;

class Elemento {
  hidden = false;
  inert = false;
  filhos: Elemento[] = [];
  atributos = new Map<string, string>();
  ouvintes = new Map<string, Ouvinte[]>();
  focado = 0;
  private classes = new Set<string>();
  classList = {
    add: (...c: string[]) => c.forEach((x) => this.classes.add(x)),
    remove: (...c: string[]) => c.forEach((x) => this.classes.delete(x)),
    contains: (c: string) => this.classes.has(c),
    toggle: (c: string, ligar?: boolean) => { if (ligar ?? !this.classes.has(c)) this.classes.add(c); else this.classes.delete(c); },
  };
  constructor(public nome: string) {}
  get children() { return this.filhos; }
  contains(o: Elemento): boolean { return o === this || this.filhos.some((f) => f.contains(o)); }
  getAttribute(n: string) { return this.atributos.get(n) ?? null; }
  setAttribute(n: string, v: string) { this.atributos.set(n, v); }
  addEventListener(tipo: string, f: Ouvinte) { this.ouvintes.set(tipo, [...(this.ouvintes.get(tipo) ?? []), f]); }
  disparar(tipo: string, e: { key?: string; target?: unknown } = {}) { (this.ouvintes.get(tipo) ?? []).forEach((f) => f(e)); }
  focus() { this.focado++; }
  querySelector(sel: string): Elemento | null {
    for (const f of this.filhos) {
      if (f.nome === sel) return f;
      const achado = f.querySelector(sel);
      if (achado) return achado;
    }
    return null;
  }
}

let quadros: Map<number, () => void>;
let proximo: number;
const documento = new Elemento("document");
const lenis = { stop: vi.fn(), start: vi.fn() };

/** Dispara os quadros pendentes agora (os que eles pedirem ficam para a próxima chamada). */
function quadro() {
  const agora = [...quadros.entries()];
  quadros.clear();
  agora.forEach(([, f]) => f());
}

function montar() {
  const raiz = new Elemento("raiz");
  const pular = new Elemento("pular");
  const nav = new Elemento("[data-nav]");
  const botao = new Elemento(".nav__menu");
  botao.setAttribute("aria-controls", "menu-vitrine");
  nav.filhos.push(botao);
  const menu = new Elemento("#menu-vitrine");
  menu.hidden = true;
  const principal = new Elemento("main");
  raiz.filhos.push(pular, nav, menu, principal);
  const controle = new AbortController();
  iniciarNav(raiz as unknown as HTMLElement, { h: 800 } as never, lenis as never, controle.signal);
  return { raiz, nav, botao, menu, atras: [pular, principal], controle };
}

beforeEach(() => {
  quadros = new Map();
  proximo = 0;
  documento.ouvintes.clear();
  lenis.stop.mockClear();
  lenis.start.mockClear();
  vi.useFakeTimers();
  vi.stubGlobal("HTMLElement", Elemento);
  vi.stubGlobal("Element", Elemento);
  vi.stubGlobal("document", documento);
  vi.stubGlobal("window", { scrollY: 0, addEventListener: () => undefined, setTimeout: (f: () => void, ms: number) => setTimeout(f, ms) });
  vi.stubGlobal("requestAnimationFrame", (f: () => void) => { quadros.set(++proximo, f); return proximo; });
  vi.stubGlobal("cancelAnimationFrame", (id: number) => { quadros.delete(id); });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("T1: o menu fecha mesmo antes dos dois quadros da abertura", () => {
  it("abrir normal: dois quadros depois entra is-aberto; o resto fica inerte e a rolagem para", () => {
    const { raiz, botao, menu, atras } = montar();
    botao.disparar("click");
    expect(menu.hidden).toBe(false);
    expect(botao.getAttribute("aria-expanded")).toBe("true");
    expect(atras.every((el) => el.inert)).toBe(true);
    expect(raiz.classList.contains("menu-aberto")).toBe(true);
    expect(lenis.stop).toHaveBeenCalledTimes(1);
    quadro();
    expect(menu.classList.contains("is-aberto")).toBe(false);
    quadro();
    expect(menu.classList.contains("is-aberto")).toBe(true);
  });

  for (const [nome, quantos] of [["antes do primeiro quadro", 0], ["entre os dois quadros", 1]] as const) {
    it(`Escape ${nome}: fecha, devolve o foco e não reabre`, () => {
      const { raiz, botao, menu, atras } = montar();
      botao.disparar("click");
      for (let i = 0; i < quantos; i++) quadro();
      documento.disparar("keydown", { key: "Escape" });
      quadro(); quadro(); quadro();
      expect(menu.classList.contains("is-aberto")).toBe(false);
      expect(botao.getAttribute("aria-expanded")).toBe("false");
      expect(atras.every((el) => !el.inert)).toBe(true);
      expect(raiz.classList.contains("menu-aberto")).toBe(false);
      expect(lenis.start).toHaveBeenCalledTimes(1);
      expect(botao.focado).toBe(1);
      vi.advanceTimersByTime(460);
      expect(menu.hidden).toBe(true);
    });

    it(`segundo toque ${nome}: fecha em vez de abrir de novo`, () => {
      const { botao, menu, atras } = montar();
      botao.disparar("click");
      for (let i = 0; i < quantos; i++) quadro();
      botao.disparar("click");
      quadro(); quadro(); quadro();
      expect(menu.classList.contains("is-aberto")).toBe(false);
      expect(botao.getAttribute("aria-expanded")).toBe("false");
      expect(atras.every((el) => !el.inert)).toBe(true);
      expect(lenis.stop).toHaveBeenCalledTimes(1);
      expect(lenis.start).toHaveBeenCalledTimes(1);
      vi.advanceTimersByTime(460);
      expect(menu.hidden).toBe(true);
    });

    it(`fim da página (abort) ${nome}: devolve inert e rolagem, esconde o menu e nada reabre`, () => {
      const { botao, menu, atras, controle } = montar();
      botao.disparar("click");
      for (let i = 0; i < quantos; i++) quadro();
      controle.abort();
      quadro(); quadro(); quadro();
      expect(menu.classList.contains("is-aberto")).toBe(false);
      expect(menu.hidden).toBe(true);
      expect(atras.every((el) => !el.inert)).toBe(true);
      expect(lenis.start).toHaveBeenCalledTimes(1);
      expect(botao.focado).toBe(0);
      expect(vi.getTimerCount()).toBe(0); // o timer do fechamento não sobra depois do fim da página
    });
  }

  it("fechar e abrir de novo rápido: o timer do fechamento não esconde o menu reaberto", () => {
    const { botao, menu } = montar();
    botao.disparar("click"); quadro(); quadro();
    botao.disparar("click");
    botao.disparar("click");
    vi.advanceTimersByTime(460);
    quadro(); quadro();
    expect(menu.hidden).toBe(false);
    expect(menu.classList.contains("is-aberto")).toBe(true);
  });
});
