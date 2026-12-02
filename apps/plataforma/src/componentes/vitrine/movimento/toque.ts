// Hover desligado enquanto a página rola (o cursor parado não acende nada no caminho) e toque no celular com a mesma
// resposta do hover (vitrine V6, src/motion/toque.js). O texto que rola dos botões já vem montado do servidor (Rola).
const SELETOR = ".link, .botao, .botao-seta, .nav__marca, .nav__menu, .menu__link";

export function iniciarToque(raiz: HTMLElement, sinal: AbortSignal) {
  let ultimoX = -1;
  let ultimoY = -1;
  window.addEventListener("scroll", () => raiz.classList.add("is-scrolling"), { passive: true, signal: sinal });
  window.addEventListener("mousemove", (e) => {
    // Safari zera movementX fora do pointer lock: compara a posição
    if (e.clientX !== ultimoX || e.clientY !== ultimoY) {
      ultimoX = e.clientX;
      ultimoY = e.clientY;
      raiz.classList.remove("is-scrolling");
    }
  }, { passive: true, signal: sinal });

  // toque: o mesmo estado do hover por um instante, só se o dedo não arrastar
  let alvo: Element | null = null;
  let timer = 0;
  let x0 = 0;
  let y0 = 0;
  document.addEventListener("pointerdown", (e) => {
    if (e.pointerType === "mouse" || !(e.target instanceof Element)) return;
    const el = e.target.closest(SELETOR);
    alvo = el && raiz.contains(el) ? el : null;
    if (!el || !alvo) return;
    x0 = e.clientX;
    y0 = e.clientY;
    clearTimeout(timer);
    timer = window.setTimeout(() => el.classList.add("is-toque"), 70);
  }, { passive: true, signal: sinal });
  const soltar = () => {
    clearTimeout(timer);
    const el = alvo;
    if (el) window.setTimeout(() => el.classList.remove("is-toque"), 260);
    alvo = null;
  };
  document.addEventListener("pointermove", (e) => {
    if (!alvo) return;
    if (Math.hypot(e.clientX - x0, e.clientY - y0) > 8) {
      clearTimeout(timer);
      alvo.classList.remove("is-toque");
      alvo = null;
    }
  }, { passive: true, signal: sinal });
  document.addEventListener("pointerup", soltar, { signal: sinal });
  document.addEventListener("pointercancel", soltar, { signal: sinal });
  sinal.addEventListener("abort", () => clearTimeout(timer));
}
