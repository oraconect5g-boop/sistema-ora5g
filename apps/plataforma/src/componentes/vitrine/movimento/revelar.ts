// O texto entra por marco, por tempo (vitrine V6, src/motion/revelar.js): o IntersectionObserver dispara uma vez e a
// transição de CSS termina sozinha no estado final, mesmo com a rolagem rápida. Nada é amarrado à rolagem.
export function revelar(raiz: HTMLElement, sinal: AbortSignal) {
  const alvos = raiz.querySelectorAll<HTMLElement>("[data-revela]");
  if (!("IntersectionObserver" in window)) {
    alvos.forEach((el) => el.classList.add("is-visivel"));
    return;
  }
  const io = new IntersectionObserver((entradas) => {
    for (const e of entradas) {
      if (!e.isIntersecting) continue;
      e.target.classList.add("is-visivel");
      io.unobserve(e.target);
    }
  }, { rootMargin: "0px 0px -14% 0px", threshold: 0.01 });
  alvos.forEach((el) => io.observe(el));
  sinal.addEventListener("abort", () => io.disconnect());
}
