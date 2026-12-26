// A barra do topo (vitrine V6, src/motion/nav.js): some ao descer, volta ao subir (com fundo depois do hero). Menu de
// tela cheia no celular, que fecha no Esc e devolve o foco ao botão. Enquanto ele está aberto, o resto da página fica
// inerte (o teclado não passa para trás do menu). O rótulo "Menu"/"Fechar" troca pelo aria-expanded, no CSS.
import type Lenis from "lenis";

import type { Tela } from "./rolagem";

export function iniciarNav(raiz: HTMLElement, tela: Tela, lenis: Lenis | null, sinal: AbortSignal) {
  const nav = raiz.querySelector<HTMLElement>("[data-nav]");
  const botao = nav?.querySelector<HTMLButtonElement>(".nav__menu");
  const menu = botao ? raiz.querySelector<HTMLElement>(`#${botao.getAttribute("aria-controls") ?? ""}`) : null;
  if (!nav || !botao || !menu) return;
  // atrás do menu fica tudo o que não é o topo nem o próprio menu, inclusive o "Pular para o conteúdo"
  const atras = [...raiz.children].filter((el): el is HTMLElement => el instanceof HTMLElement && !el.contains(nav) && !el.contains(menu));
  let ultimoY = window.scrollY;
  let acumulado = 0;
  let timer = 0;
  // T1 (A35): o estado lógico muda na hora; a classe is-aberto só anima depois de dois quadros, que fechar cancela.
  let aberto = false;
  let quadros: number[] = [];

  function aoRolar() {
    if (!nav) return;
    const y = window.scrollY;
    const d = y - ultimoY;
    ultimoY = y;
    if (aberto) return;
    acumulado = Math.sign(d) === Math.sign(acumulado) ? acumulado + d : d;
    if (y < 40) {
      nav.classList.remove("is-escondida", "is-solida");
      return;
    }
    if (acumulado > 12) nav.classList.add("is-escondida");
    else if (acumulado < -24) nav.classList.remove("is-escondida");
    nav.classList.toggle("is-solida", y > tela.h * 0.6);
  }
  window.addEventListener("scroll", aoRolar, { passive: true, signal: sinal });
  // recarregar no meio da página: a nav já nasce com o fundo certo
  nav.classList.toggle("is-solida", window.scrollY > tela.h * 0.6);

  function abrir() {
    if (!menu || !botao || !nav) return;
    clearTimeout(timer);
    aberto = true;
    menu.hidden = false;
    quadros = [requestAnimationFrame(() => { quadros.push(requestAnimationFrame(() => { if (aberto) menu.classList.add("is-aberto"); })); })];
    botao.setAttribute("aria-expanded", "true");
    nav.classList.remove("is-escondida");
    raiz.classList.add("menu-aberto");
    atras.forEach((el) => { el.inert = true; });
    lenis?.stop();
  }
  function fechar(foco = true) {
    if (!menu || !botao) return;
    aberto = false;
    quadros.forEach(cancelAnimationFrame);
    quadros = [];
    menu.classList.remove("is-aberto");
    botao.setAttribute("aria-expanded", "false");
    raiz.classList.remove("menu-aberto");
    atras.forEach((el) => { el.inert = false; });
    lenis?.start();
    timer = window.setTimeout(() => { if (!aberto) menu.hidden = true; }, 460);
    if (foco) botao.focus({ preventScroll: true });
  }
  botao.addEventListener("click", () => (aberto ? fechar() : abrir()), { signal: sinal });
  menu.addEventListener("click", (e) => { if (e.target instanceof Element && e.target.closest("a")) fechar(false); }, { signal: sinal });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && aberto) fechar(); }, { signal: sinal });
  sinal.addEventListener("abort", () => {
    if (aberto) fechar(false);
    clearTimeout(timer);
    menu.hidden = true;
  });
}
