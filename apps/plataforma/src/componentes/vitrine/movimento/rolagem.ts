// Um laço só de requestAnimationFrame para tudo que segue a rolagem (vitrine V6, src/motion/rolagem.js).
// O Lenis suaviza a roda do mouse (o toque segue o nativo) e anda no mesmo laço; nada prende a página.
// Diferente do original, nada começa ao importar: criarRolagem liga o laço e parar() desliga tudo ao sair da página.
import Lenis from "lenis";

export type Quadro = (dt: number, t: number) => void;

export interface Tela {
  y: number;
  w: number;
  h: number;
  celular: boolean;
}

export const limitar = (v: number, a = 0, b = 1): number => Math.min(b, Math.max(a, v));
export const suave = (t: number): number => t * t * (3 - 2 * t);
export const misturar = (a: number, b: number, t: number): number => a + (b - a) * t;
export const faixa = (v: number, a: number, b: number): number => limitar((v - a) / (b - a));

/** persegue o alvo com suavização exponencial (igual a 60 ou 120 Hz) */
export const amortecer = (atual: number, alvo: number, lambda: number, dt: number): number =>
  alvo + (atual - alvo) * Math.exp(-lambda * dt);

export const larguraDaTela = (): number => document.documentElement.clientWidth || window.innerWidth;

export interface Rolagem {
  tela: Tela;
  lenis: Lenis | null;
  /** registra uma função chamada a cada quadro com (dt em s, tempo em s); devolve quem a tira */
  aCadaQuadro(f: Quadro): () => void;
  /** rola até y (px): pelo Lenis quando ele está ligado */
  rolarPara(y: number, imediato?: boolean): void;
  parar(): void;
}

// nativa: a rolagem do navegador, sem o Lenis (movimento reduzido, e na loja)
export function criarRolagem(nativa: boolean): Rolagem {
  const lenis = nativa ? null : new Lenis({ autoRaf: false, lerp: 0.1, anchors: true });
  const w = larguraDaTela();
  const tela: Tela = { y: window.scrollY, w, h: window.innerHeight, celular: w <= 760 };
  const tarefas = new Set<Quadro>();
  let ultimo = 0;
  let pedido = 0;

  // o próximo quadro é pedido antes das tarefas, e a tarefa que falha sai do laço: um erro não para a rolagem da página
  // (com o Lenis, a roda do mouse depende deste laço) nem o resto do movimento
  function quadro(agora: number) {
    pedido = requestAnimationFrame(quadro);
    const dt = ultimo ? Math.min(0.05, (agora - ultimo) / 1000) : 1 / 60;
    ultimo = agora;
    lenis?.raf(agora);
    tela.y = window.scrollY;
    for (const f of tarefas) {
      try {
        f(dt, agora / 1000);
      } catch (erro) {
        tarefas.delete(f);
        console.error("vitrine: uma animação parou", erro);
      }
    }
  }
  pedido = requestAnimationFrame(quadro);

  return {
    tela,
    lenis,
    aCadaQuadro(f) {
      tarefas.add(f);
      return () => {
        tarefas.delete(f);
      };
    },
    rolarPara(y, imediato = false) {
      if (lenis) lenis.scrollTo(y, { immediate: imediato, force: true });
      else window.scrollTo({ top: y, behavior: imediato ? "instant" : "smooth" });
    },
    parar() {
      cancelAnimationFrame(pedido);
      tarefas.clear();
      lenis?.destroy();
    },
  };
}
