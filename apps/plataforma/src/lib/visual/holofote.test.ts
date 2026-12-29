// O holofote do Sinal (M15): a origem medida na lista atual, a mola depois de dois quadros, o observador só depois dela, a
// limpeza, a pintura do servidor e o CSS. Lista, relógio e observador falsos (sem navegador); a prova visual fica para o
// aceite tela a tela.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/link", () => ({
  default: (props: { href: string; className?: string; "aria-current"?: string; children?: unknown }) =>
    createElement("a", { href: props.href, className: props.className, "aria-current": props["aria-current"] }, props.children as never),
}));

import { FiltroSegmentado } from "../../componentes/ui";
import { esquecerHolofotes, ligarHolofote, posicaoRelativa, type ElementoDoHolofote } from "./holofote";

const ler = (caminho: string) => readFileSync(join(__dirname, "..", "..", caminho), "utf8");
type Caixa = { left: number; top: number; width: number; height: number };
const caixa = (left: number, top: number, width: number, height = 44): Caixa => ({ left, top, width, height });

/** Uma lista de guias que o teste muda (quebra de linha, guia que some), o relógio dos quadros e o observador. */
function cena(guias: Record<string, Caixa>) {
  const lista = { ...guias };
  const estilo: Record<string, string> = {};
  const embrulho = {
    getBoundingClientRect: () => caixa(100, 50, 600, 96),
    querySelectorAll: () => Object.keys(lista).map((href) => ({ getAttribute: () => href, getBoundingClientRect: () => lista[href] ?? caixa(0, 0, 0, 0) })),
  };
  const eu: ElementoDoHolofote = { parentElement: embrulho, style: { setProperty: (n, v) => void (estilo[n] = v) }, dataset: {} };
  let proximo = 0;
  const quadros = new Map<number, () => void>();
  const observadores: { medir: () => void; observados: number; desligado: boolean }[] = [];
  const ambiente = {
    quadro: (f: () => void) => { quadros.set(++proximo, f); return proximo; },
    cancelarQuadro: (q: number) => void quadros.delete(q),
    observar: (medir: () => void) => {
      const o = { medir, observados: 0, desligado: false };
      observadores.push(o);
      return { observe: () => void (o.observados += 1), disconnect: () => void (o.desligado = true) };
    },
  };
  const umQuadro = () => { const fila = [...quadros]; quadros.clear(); for (const [, f] of fila) f(); };
  const onde = () => [estilo["--holofote-x"], estilo["--holofote-y"], estilo["--holofote-largura"]];
  const ligar = (ativa: string | null, grupo = "Funções da Ora Connect") => ligarHolofote(eu, grupo, ativa, ambiente);
  return { lista, eu, quadros, observadores, umQuadro, onde, ligar };
}

beforeEach(() => esquecerHolofotes());

describe("o holofote do Sinal sobre as guias", () => {
  it("mede a guia em relação ao embrulho", () => {
    expect(posicaoRelativa(caixa(260.4, 98, 140.6, 40), caixa(100, 50, 600, 96))).toEqual({ x: 160, y: 48, largura: 141, altura: 40 });
  });

  it("primeira vez no grupo: direto na guia acesa, sem mola nem quadro; já observa o embrulho e a guia", () => {
    const c = cena({ "/a": caixa(100, 50, 120), "/b": caixa(228, 50, 140) });
    c.ligar("/b");
    expect(c.onde()).toEqual(["128px", "0px", "140px"]);
    expect(c.eu.dataset).toEqual({ pronto: "" });
    expect(c.quadros.size).toBe(0);
    expect(c.observadores.map((o) => o.observados)).toEqual([2]);
  });

  it("troca na mesma instância: a origem é a guia anterior medida AGORA; dois quadros; só então mola, destino e observador", () => {
    const c = cena({ "/a": caixa(100, 50, 120), "/b": caixa(228, 50, 140) });
    const limpar = c.ligar("/a");
    c.lista["/a"] = caixa(110, 50, 130); // a lista mudou desde então: vale a medida de agora, não a guardada
    limpar();
    c.ligar("/b");
    expect(c.onde()).toEqual(["10px", "0px", "130px"]);
    expect(c.eu.dataset.mola).toBeUndefined();
    expect(c.observadores).toHaveLength(1); // só o da primeira montagem; o da troca ainda não
    c.umQuadro();
    expect(c.eu.dataset.mola).toBeUndefined();
    expect(c.onde()).toEqual(["10px", "0px", "130px"]);
    c.umQuadro();
    expect(c.eu.dataset).toEqual({ pronto: "", mola: "" });
    expect(c.onde()).toEqual(["128px", "0px", "140px"]);
    expect(c.observadores).toHaveLength(2);
    expect(c.observadores[0]?.desligado).toBe(true);
  });

  it("outra tela do mesmo grupo (nova instância): a mola sai da guia anterior medida na lista nova", () => {
    cena({ "/a": caixa(100, 50, 120), "/b": caixa(228, 50, 140) }).ligar("/a");
    const c = cena({ "/a": caixa(100, 50, 96), "/b": caixa(204, 50, 140) });
    c.ligar("/b");
    expect(c.onde()).toEqual(["0px", "0px", "96px"]);
    c.umQuadro();
    c.umQuadro();
    expect(c.onde()).toEqual(["104px", "0px", "140px"]);
    expect(c.eu.dataset.mola).toBe("");
  });

  it("a guia anterior não aparece mais (perdeu a permissão, ou escondida): direto na acesa, sem mola", () => {
    cena({ "/a": caixa(100, 50, 120), "/b": caixa(228, 50, 140) }).ligar("/a");
    const sumiu = cena({ "/b": caixa(100, 50, 140) });
    sumiu.ligar("/b");
    expect(sumiu.onde()).toEqual(["0px", "0px", "140px"]);
    expect(sumiu.quadros.size).toBe(0);
    expect(sumiu.eu.dataset.mola).toBeUndefined();
    cena({ "/a": caixa(100, 50, 120) }).ligar("/a", "outro");
    const escondida = cena({ "/a": caixa(0, 0, 0, 0), "/c": caixa(228, 50, 140) });
    escondida.ligar("/c", "outro");
    expect(escondida.onde()).toEqual(["128px", "0px", "140px"]);
    expect(escondida.quadros.size).toBe(0);
  });

  it("a guia acesa escondida (sem largura): o holofote não aparece", () => {
    const c = cena({ "/a": caixa(0, 0, 0, 0) });
    c.ligar("/a");
    expect(c.eu.dataset.pronto).toBeUndefined();
  });

  it("sem guia acesa: escondido e o grupo esquece a anterior; a próxima vai direto", () => {
    const c = cena({ "/a": caixa(100, 50, 120), "/b": caixa(228, 50, 140) });
    c.ligar("/a");
    c.ligar(null);
    expect(c.eu.dataset.pronto).toBeUndefined();
    c.ligar("/b");
    expect(c.quadros.size).toBe(0);
    expect(c.onde()).toEqual(["128px", "0px", "140px"]);
  });

  it("quebra de linha no celular: o observador mede a guia acesa de novo", () => {
    const c = cena({ "/a": caixa(100, 50, 120), "/b": caixa(228, 50, 140) });
    c.ligar("/b");
    c.lista["/b"] = caixa(100, 98, 140);
    expect(c.observadores).toHaveLength(1);
    c.observadores[0]?.medir();
    expect(c.onde()).toEqual(["0px", "48px", "140px"]);
  });

  it("limpeza no meio da mola: cancela os dois quadros, tira a mola e desliga o observador", () => {
    const c = cena({ "/a": caixa(100, 50, 120), "/b": caixa(228, 50, 140) });
    c.ligar("/a")();
    const limpar = c.ligar("/b");
    c.umQuadro();
    limpar();
    expect(c.quadros.size).toBe(0);
    expect(c.eu.dataset.mola).toBeUndefined();
    esquecerHolofotes();
    const depois = cena({ "/a": caixa(100, 50, 120), "/b": caixa(228, 50, 140) });
    depois.ligar("/a")();
    const limparDepois = depois.ligar("/b");
    depois.umQuadro();
    depois.umQuadro();
    limparDepois();
    expect(depois.eu.dataset.mola).toBeUndefined();
    expect(depois.observadores.at(-1)?.desligado).toBe(true);
  });

  it("sem ResizeObserver: vai direto, sem quebrar", () => {
    const c = cena({ "/a": caixa(100, 50, 120) });
    const ambiente = { quadro: () => 0, cancelarQuadro: () => undefined, observar: null };
    expect(() => ligarHolofote(c.eu, "g", "/a", ambiente)()).not.toThrow();
    expect(c.eu.dataset.pronto).toBe("");
  });

  it("no servidor: escondido e aria-hidden, rótulo por cima, 44px; links e aria-current iguais; sem a opção, nada muda", () => {
    const opcoes = [{ href: "/a", rotulo: "A", ativo: false }, { href: "/b", rotulo: "B", ativo: true, contagem: 2 }];
    const sem = renderToStaticMarkup(createElement(FiltroSegmentado, { rotulo: "Guias", opcoes }));
    const com = renderToStaticMarkup(createElement(FiltroSegmentado, { rotulo: "Guias", opcoes, holofote: true }));
    expect(sem.startsWith('<nav aria-label="Guias">')).toBe(true);
    expect(sem).toContain('class="flex min-h-10 items-center');
    expect(sem).not.toMatch(/ora-holofote|min-h-11/);
    expect(sem).toContain('aria-current="true">B<span class="numeros');
    expect(com.startsWith('<div class="relative isolate"><nav aria-label="Guias">')).toBe(true);
    expect(com.endsWith('</nav><span aria-hidden="true" class="ora-holofote"><span class="ora-holofote__cone"></span><span class="ora-holofote__linha"></span></span></div>')).toBe(true);
    expect(com).toContain('class="flex min-h-11 items-center');
    expect(com).toContain('aria-current="true"><span class="ora-holofote-rotulo flex items-center gap-2">B<span class="numeros');
    expect(com).not.toContain("data-pronto");
    const enderecos = (html: string) => [...html.matchAll(/<a href="([^"]+)"[^>]*?(aria-current="true")?>/g)].map((m) => [m[1], Boolean(m[2])]);
    expect(enderecos(com)).toEqual(enderecos(sem));
  });

  it("CSS fiel ao Sinal: cone e linha, mola .6s só com data-mola, abaixo do rótulo, sem cliques, sem mola ao reduzir movimento", () => {
    const css = ler("componentes/holofote.css").replace(/\/\*[\s\S]*?\*\//g, "");
    expect(css).toMatch(/\.ora-holofote \{[^}]*z-index: 1;[^}]*display: none;[^}]*overflow: hidden;[^}]*pointer-events: none;/);
    expect(css).toMatch(/\.ora-holofote\[data-pronto\] \{ display: block; \}/);
    expect(css).toMatch(/\.ora-holofote\[data-mola\] \{\s*transition: transform 0\.6s cubic-bezier\(0\.34, 1\.36, 0\.64, 1\)/);
    expect(css).toMatch(/\.ora-holofote__cone \{[^}]*clip-path: polygon\(33% 0, 67% 0, 96% 100%, 4% 100%\);[^}]*filter: blur\(3px\);/);
    expect(css).toMatch(/\.ora-holofote__linha \{[^}]*width: min\(40px, 54%\);[^}]*height: 2\.5px;[^}]*box-shadow: 0 0 8px var\(--color-acao\);/);
    expect(css).toMatch(/\.ora-holofote-rotulo \{ position: relative; z-index: 2; \}/);
    expect(css).toMatch(/@media \(prefers-reduced-motion: reduce\) \{\s*\.ora-holofote\[data-mola\] \{ transition: none; \}/);
    for (const s of css.match(/^[^@\s{}][^{]*\{/gm) ?? []) expect(s, s).toMatch(/^\.ora-holofote/);
  });

  it("só Guias e CabecalhoConnect pedem o holofote", () => {
    expect(ler("componentes/Guias.tsx")).toMatch(/<FiltroSegmentado\s+holofote\s/);
    expect(ler("app/connect/CabecalhoConnect.tsx")).toContain("<FiltroSegmentado holofote ");
  });
});
