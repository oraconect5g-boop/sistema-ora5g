// A entrada dos aparelhos e dos chips (vitrine V6.1, src/motion/objeto-na-rolagem.js, porte de 27/12): a entrada (CSS,
// uma vez) fica no filho, a trajetória (rolagem, reversível) no pai. Mesmo laço e mesma suavização do globo; o texto mantém
// a sua animação, por tempo. Com movimento reduzido o chamador nem inicia (e o CSS desliga a entrada).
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
  entrou: boolean;
  pose: string;
}

export function iniciarObjetosNaRolagem(raiz: HTMLElement, tela: Tela, aCadaQuadro: (f: Quadro) => () => void, sinal: AbortSignal) {
  const cenas: Cena[] = [...raiz.querySelectorAll<HTMLElement>("[data-objeto-cena]")].flatMap((cena) => {
    const objeto = cena.querySelector<HTMLElement>("[data-objeto]");
    return objeto ? [{ cena, objeto, topo: 0, altura: 0, y: 0, giro: 0, escala: 1, visivel: false, entrou: false, pose: "" }] : [];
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
  cenas.forEach((c) => observador.observe(c.cena));
  observador.observe(raiz.querySelector("main") ?? raiz);
  let anterior = tela.y;
  const tirar = aCadaQuadro((dt) => {
    const salto = Math.abs(tela.y - anterior) > tela.h * 1.5;
    anterior = tela.y;
    for (const c of cenas) {
      const top = c.topo - tela.y;
      if (top >= tela.h || top + c.altura <= 0) {
        c.visivel = false;
        continue;
      }
      const hero = c.cena.dataset.objetoCena === "hero";
      // V6.1: uma entrada por cena, quando a cena chega a 88% da altura da tela. Ir direto a uma seção (salto, âncora ou
      // já passada) não dispara a entrada tardia; voltar pela rolagem não a repete.
      if (!c.entrou && top < tela.h * 0.88) {
        c.entrou = true;
        if (!salto && (hero ? tela.y < 24 : top > -c.altura * 0.25)) {
          c.objeto.firstElementChild?.classList.add("ora-objeto-despertar");
        }
      }
      const centro = (tela.h - c.altura) / 2;
      const entrada = hero ? 1 : suave(faixa(top, tela.h, centro));
      const saida = hero ? suave(faixa(-top, 0, c.altura)) : suave(faixa(top, centro, -c.altura));
      // A peça sobe mais devagar que a página, sem passar do palco: no máximo 34 px no celular e 74 px no computador.
      const amplitude = Math.min(c.altura * 0.12, tela.h * 0.09, tela.celular ? 34 : 74);
      const alvo = hero ? amplitude * saida : amplitude * (entrada + saida - 1);
      const giro = hero ? -5 * saida : misturar(7, 0, entrada) - 7 * saida;
      const escala = misturar(0.97, 1, entrada) - 0.04 * saida;
      const k = !c.visivel || salto ? 1000 : 7.5;
      c.visivel = true;
      c.y = amortecer(c.y, alvo, k, dt);
      c.giro = amortecer(c.giro, giro, k, dt);
      c.escala = amortecer(c.escala, escala, k, dt);
      const pose = `translate3d(0,${c.y.toFixed(2)}px,0) perspective(1100px) rotateX(${c.giro.toFixed(2)}deg) scale(${c.escala.toFixed(3)})`;
      if (pose !== c.pose) c.objeto.style.transform = c.pose = pose;
    }
  });
  sinal.addEventListener("abort", () => {
    tirar();
    observador.disconnect();
    cenas.forEach((c) => {
      c.objeto.style.transform = "";
      c.pose = "";
      c.objeto.firstElementChild?.classList.remove("ora-objeto-despertar");
    });
  });
}
