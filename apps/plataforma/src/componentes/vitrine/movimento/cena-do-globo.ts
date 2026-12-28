// O globo, o roteiro dele, o voo do ponto e o giro com a mão (vitrine V6, a parte do Three.js em src/main.js). Fica
// num pedaço próprio, carregado depois da página e só quando há WebGL 2 e o movimento não é reduzido.
import { REGIOES, PONTO_QUE_VOA } from "../regioes";
import { criarArrasto } from "./arrasto";
import { criarCoreografia, type Coreografia } from "./coreografia";
import { criarGlobo } from "./globo";
import type { Medidas } from "./layout";
import type { Quadro, Tela } from "./rolagem";
import { criarVoo, type Sinal } from "./voo";

export interface CenaDoGlobo {
  medir(w: number, h: number): void;
  remedir(): void;
}

export function iniciarCenaDoGlobo({ raiz, canvas, tela, L, aCadaQuadro, sinal, sinalOra }: {
  raiz: HTMLElement;
  canvas: HTMLCanvasElement;
  tela: Tela;
  L: Medidas;
  aCadaQuadro: (f: Quadro) => () => void;
  sinal: AbortSignal;
  sinalOra: Sinal | null;
}): CenaDoGlobo | null {
  const hero = L.hero;
  if (!hero) return null;
  let coreografia: Coreografia | null = null;
  // T7 (A35): perdido o contexto do WebGL, volta o globo parado (.ora-globo-static aparece sem .ora-webgl) até recarregar.
  // J09: a falha de uma das texturas cai do mesmo jeito, com o WebGL ainda ativo; o voo não começa e o sinal acende.
  let perdeu = false;
  let pronto = false;
  // declarado antes de cair(): uma falha que chegue cedo não esbarra no voo ainda por criar
  let voo: { quadro(): void; encerrar(): void } | null = null;
  const cair = () => {
    perdeu = true;
    canvas.classList.remove("is-pronto");
    raiz.classList.remove("ora-webgl");
    voo?.encerrar();
    sinalOra?.pousar(true);
  };
  canvas.addEventListener("webglcontextlost", cair, { signal: sinal });
  const globo = criarGlobo(canvas, {
    leve: tela.celular || (navigator.hardwareConcurrency || 8) <= 4,
    regioes: REGIOES,
    acento: getComputedStyle(raiz).getPropertyValue("--acento").trim(),
    aoFalhar: cair,
    aoFicarPronto: () => {
      if (perdeu) return;
      pronto = true;
      canvas.classList.add("is-pronto");
      raiz.classList.add("ora-webgl");
      coreografia?.acender(performance.now() / 1000);
    },
  });
  globo.medir(tela.w, tela.h);
  const roteiro = criarCoreografia(globo, tela, L, hero, REGIOES, false);
  coreografia = roteiro;
  voo = sinalOra ? criarVoo(raiz, globo, roteiro, sinalOra, PONTO_QUE_VOA, tela, L, false) : { quadro() {}, encerrar() {} };
  const arrasto = criarArrasto(raiz, roteiro, tela, sinal);
  let visivelAntes = true;
  const tirar = aCadaQuadro((dt, t) => {
    if (perdeu) return;
    arrasto.quadro(dt);
    roteiro.quadro(dt, t);
    // o ponto só se solta de um globo que está na tela (as texturas podem levar segundos na rede fria)
    if (pronto) voo?.quadro();
    // desenha enquanto o globo está na tela e mais um quadro quando ele sai (limpa o canvas)
    const visivel = roteiro.visivel();
    if (visivel || visivelAntes) globo.desenhar();
    visivelAntes = visivel;
  });
  sinal.addEventListener("abort", () => {
    tirar();
    globo.descartar();
    canvas.classList.remove("is-pronto");
  });
  return { medir: (w, h) => globo.medir(w, h), remedir: () => roteiro.remedir() };
}
