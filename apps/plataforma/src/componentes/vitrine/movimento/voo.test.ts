// T7 (A35): o ponto que voa do globo ao sinal. No meio do voo ele está visível (is-voando) e posicionado por estilo
// inline; se o WebGL cai, encerrar() o tira da tela sem congelar. Um globo e um ponto de mentira, um quadro só.
import { describe, expect, it, vi } from "vitest";

import { criarVoo } from "./voo";

function ponto() {
  const classes = new Set<string>();
  return {
    style: { transform: "", width: "", height: "" },
    classList: { toggle: (c: string, ligar: boolean) => { if (ligar) classes.add(c); else classes.delete(c); }, remove: (c: string) => { classes.delete(c); }, contains: (c: string) => classes.has(c) },
  };
}

describe("T7: o ponto do voo", () => {
  it("no meio do voo aparece e se move; encerrar() o tira da tela e limpa a posição", () => {
    const el = ponto();
    const raiz = { querySelector: () => el };
    const globo = { projetar: (_i: number, p: { x: number; y: number }) => { p.x = 100; p.y = 200; } };
    const coreografia = { segurar: vi.fn() };
    const sinal = { luz: { getBoundingClientRect: () => ({ left: 300, top: 500, width: 10, height: 10 }) } as unknown as HTMLElement, pousar: vi.fn() };
    const tela = { y: 1500, h: 640, celular: true };
    const L = { hero: { topo: 0, altura: 640 }, regioes: { topo: 640, altura: 800 }, busca: { topo: 2400 } };
    const voo = criarVoo(raiz as never, globo as never, coreografia as never, sinal, 3, tela as never, L as never, false);

    voo.quadro();
    expect(el.classList.contains("is-voando")).toBe(true);
    expect(el.style.transform).toMatch(/^translate3d\(/);
    expect(el.style.width).not.toBe("");

    voo.encerrar();
    expect(el.classList.contains("is-voando")).toBe(false);
    expect(el.style).toEqual({ transform: "", width: "", height: "" });
  });

  it("sem o ponto na página, quadro() e encerrar() não fazem nada", () => {
    const voo = criarVoo({ querySelector: () => null } as never, {} as never, {} as never, { luz: {} as HTMLElement, pousar: vi.fn() }, 0, {} as never, {} as never, false);
    expect(() => { voo.quadro(); voo.encerrar(); }).not.toThrow();
  });
});
