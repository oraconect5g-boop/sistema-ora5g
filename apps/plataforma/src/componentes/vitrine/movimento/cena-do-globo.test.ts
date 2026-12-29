// T7 (A35): perdido o contexto do WebGL, o globo ao vivo sai e o parado volta (o CSS mostra .ora-globo-static sem
// .ora-webgl e esconde o canvas sem .is-pronto); o ponto do voo é encerrado, o sinal acende como no início sem WebGL e
// nada mais é desenhado. Sem navegador nem Three.js: globo, roteiro, arrasto e voo são de mentira.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const desenhar = vi.fn();
const vooQuadro = vi.fn();
const vooEncerrar = vi.fn();
let pronto: (() => void) | null = null;
let falhar: (() => void) | null = null;
let falharJa = false;
vi.mock("./globo", () => ({
  criarGlobo: (_c: unknown, op: { aoFicarPronto: () => void; aoFalhar: () => void }) => {
    pronto = op.aoFicarPronto;
    falhar = op.aoFalhar;
    if (falharJa) op.aoFalhar();
    return { medir: () => undefined, desenhar, descartar: () => undefined };
  },
}));
vi.mock("./coreografia", () => ({ criarCoreografia: () => ({ quadro: () => undefined, visivel: () => true, remedir: () => undefined, acender: () => undefined }) }));
vi.mock("./arrasto", () => ({ criarArrasto: () => ({ quadro: () => undefined }) }));
vi.mock("./voo", () => ({ criarVoo: () => ({ quadro: vooQuadro, encerrar: vooEncerrar }) }));

import { iniciarCenaDoGlobo } from "./cena-do-globo";

class Classes {
  private s = new Set<string>();
  add = (c: string) => { this.s.add(c); };
  remove = (c: string) => { this.s.delete(c); };
  contains = (c: string) => this.s.has(c);
}
function elemento() {
  const ouvintes = new Map<string, ((e: unknown) => void)[]>();
  return {
    classList: new Classes(),
    addEventListener: (t: string, f: (e: unknown) => void) => { ouvintes.set(t, [...(ouvintes.get(t) ?? []), f]); },
    disparar: (t: string) => (ouvintes.get(t) ?? []).forEach((f) => f({ preventDefault: () => undefined })),
  };
}

let quadro: ((dt: number, t: number) => void) | null;
beforeEach(() => {
  quadro = null;
  pronto = null;
  falhar = null;
  falharJa = false;
  for (const f of [desenhar, vooQuadro, vooEncerrar]) f.mockClear();
  vi.stubGlobal("getComputedStyle", () => ({ getPropertyValue: () => "#0af" }));
  vi.stubGlobal("navigator", { hardwareConcurrency: 8 });
});
afterEach(() => vi.unstubAllGlobals());

function montar() {
  const raiz = elemento();
  const canvas = elemento();
  const sinalOra = { luz: {} as HTMLElement, pousar: vi.fn() };
  iniciarCenaDoGlobo({
    raiz: raiz as unknown as HTMLElement, canvas: canvas as unknown as HTMLCanvasElement, tela: { w: 360, h: 640, celular: true } as never,
    L: { hero: {} } as never, aCadaQuadro: (f) => { quadro = f; return () => undefined; }, sinal: new AbortController().signal, sinalOra,
  });
  return { raiz, canvas, sinalOra };
}

describe("T7: o globo volta ao parado quando o WebGL cai", () => {
  it("pronto: liga o globo ao vivo, desenha e move o voo a cada quadro", () => {
    const { raiz, canvas } = montar();
    pronto?.();
    expect(raiz.classList.contains("ora-webgl")).toBe(true);
    expect(canvas.classList.contains("is-pronto")).toBe(true);
    quadro?.(0.016, 1);
    expect(desenhar).toHaveBeenCalledTimes(1);
    expect(vooQuadro).toHaveBeenCalledTimes(1);
  });

  it("contexto perdido depois de pronto: tira o ao vivo, encerra o voo, acende o sinal e para tudo", () => {
    const { raiz, canvas, sinalOra } = montar();
    pronto?.();
    quadro?.(0.016, 1);
    canvas.disparar("webglcontextlost");
    expect(raiz.classList.contains("ora-webgl")).toBe(false);
    expect(canvas.classList.contains("is-pronto")).toBe(false);
    expect(vooEncerrar).toHaveBeenCalledTimes(1);
    expect(sinalOra.pousar).toHaveBeenLastCalledWith(true);
    quadro?.(0.016, 2);
    expect(desenhar).toHaveBeenCalledTimes(1);
    expect(vooQuadro).toHaveBeenCalledTimes(1);
  });

  it("contexto perdido antes de ficar pronto: o pronto atrasado não liga o globo ao vivo", () => {
    const { raiz, canvas } = montar();
    canvas.disparar("webglcontextlost");
    pronto?.();
    expect(raiz.classList.contains("ora-webgl")).toBe(false);
    expect(canvas.classList.contains("is-pronto")).toBe(false);
  });
});

describe("J09: as texturas do globo", () => {
  it("enquanto as texturas não chegam, o voo não começa (o globo ainda não está na tela)", () => {
    montar();
    quadro?.(0.016, 1);
    expect(vooQuadro).not.toHaveBeenCalled();
  });

  it("uma textura falha com o WebGL ativo: fica o parado, o voo não começa, o sinal acende e nada é desenhado", () => {
    const { raiz, canvas, sinalOra } = montar();
    falhar?.();
    expect(raiz.classList.contains("ora-webgl")).toBe(false);
    expect(canvas.classList.contains("is-pronto")).toBe(false);
    expect(sinalOra.pousar).toHaveBeenLastCalledWith(true);
    quadro?.(0.016, 1);
    expect(desenhar).not.toHaveBeenCalled();
    expect(vooQuadro).not.toHaveBeenCalled();
    // um pronto atrasado depois da falha não liga o ao vivo
    pronto?.();
    expect(raiz.classList.contains("ora-webgl")).toBe(false);
  });

  it("falha avisada ainda dentro da criação do globo: sem erro de voo por criar, e o voo nunca anda", () => {
    falharJa = true;
    const { raiz, sinalOra } = montar();
    expect(sinalOra.pousar).toHaveBeenLastCalledWith(true);
    quadro?.(0.016, 1);
    expect(vooQuadro).not.toHaveBeenCalled();
    expect(desenhar).not.toHaveBeenCalled();
    expect(raiz.classList.contains("ora-webgl")).toBe(false);
  });
});
