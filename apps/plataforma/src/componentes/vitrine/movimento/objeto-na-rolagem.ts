// A entrada dos aparelhos e dos chips (vitrine V6, src/motion/objeto-na-rolagem.js): o mesmo laço e a mesma
// suavização do globo, uma trajetória para todos os objetos. O texto mantém a sua animação independente, por tempo.
// Com movimento reduzido nada se mexe.
import { amortecer, faixa, misturar, suave, type Quadro, type Tela } from "./rolagem";

interface Cena {
  cena: HTMLElement;
  objeto: HTMLElement;
  topo: number;
  altura: number;
  y: number;
  giro: number;
  escala: number;
  visivel: boolean;
}

export function iniciarObjetosNaRolagem(raiz: HTMLElement, tela: Tela, aCadaQuadro: (f: Quadro) => () => void, sinal: AbortSignal) {
  const cenas: Cena[] = [...raiz.querySelectorAll<HTMLElement>("[data-objeto-cena]")].flatMap((cena) => {
    const objeto = cena.querySelector<HTMLElement>("[data-objeto]");
    return objeto ? [{ cena, objeto, topo: 0, altura: 0, y: 0, giro: 0, escala: 1, visivel: false }] : [];
  });
  if (!cenas.length) return;
  const medir = () => cenas.forEach((c) => {
    c.topo = c.cena.getBoundingClientRect().top + window.scrollY;
    c.altura = c.cena.offsetHeight;
  });
  medir();
  void document.fonts.ready.then(() => { if (!sinal.aborted) medir(); });
  window.addEventListener("load", medir, { once: true, signal: sinal });
  window.addEventListener("resize", medir, { passive: true, signal: sinal });
  const observador = new ResizeObserver(medir);
  observador.observe(raiz.querySelector("main") ?? raiz);
  let anterior = tela.y;
  const tirar = aCadaQuadro((dt) => {
    const salto = Math.abs(tela.y - anterior) > tela.h * 1.5;
    anterior = tela.y;
    for (const c of cenas) {
      const top = c.topo - tela.y;
      if (top > tela.h || top + c.altura < 0) {
        c.visivel = false;
        continue;
      }
      // A pose neutra coincide com o centro da seção na tela, inclusive com imagens curtas no celular e ao voltar
      // pela rolagem.
      const hero = c.cena.dataset.objetoCena === "hero";
      const centro = (tela.h - c.altura) / 2;
      const entrada = hero ? 1 : suave(faixa(top, tela.h, centro));
      const saida = hero ? suave(faixa(tela.y, 0, c.topo + c.altura)) : suave(faixa(top, centro, -c.altura));
      const alcance = Math.min(c.altura, tela.h);
      const alvo = alcance * (misturar(0.24, 0, entrada) - (hero ? 0.25 : 0.32) * saida);
      const giro = misturar(13, 0, entrada) - 11 * saida;
      const escala = misturar(0.92, 1, entrada) - 0.11 * saida;
      const k = !c.visivel || salto ? 1000 : 7.5;
      c.visivel = true;
      c.y = amortecer(c.y, alvo, k, dt);
      c.giro = amortecer(c.giro, giro, k, dt);
      c.escala = amortecer(c.escala, escala, k, dt);
      c.objeto.style.transform = `translate3d(0,${c.y.toFixed(2)}px,0) perspective(1100px) rotateX(${c.giro.toFixed(2)}deg) scale(${c.escala.toFixed(3)})`;
    }
  });
  sinal.addEventListener("abort", () => {
    tirar();
    observador.disconnect();
    cenas.forEach((c) => { c.objeto.style.transform = ""; });
  });
}
