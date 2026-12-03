// Os cards de modelos deslizáveis (vitrine V6, src/motion/modelos-carrossel.js): o trilho rola de lado com o dedo, a
// roda ou o Tab; as setas aparecem com o JavaScript e andam um card por vez.
export function iniciarCarrosselDeModelos(raiz: HTMLElement, reduzido: boolean, sinal: AbortSignal) {
  for (const secao of raiz.querySelectorAll<HTMLElement>("[data-modelos]")) {
    const trilho = secao.querySelector<HTMLElement>("[data-modelos-trilho]");
    const nav = secao.querySelector<HTMLElement>("[data-modelos-nav]");
    const anterior = nav?.querySelector<HTMLButtonElement>("[data-anterior]");
    const proxima = nav?.querySelector<HTMLButtonElement>("[data-proxima]");
    const cards = trilho ? [...trilho.querySelectorAll<HTMLElement>("a")] : [];
    const [primeiro, segundo] = cards;
    if (!trilho || !nav || !anterior || !proxima || !primeiro || !segundo) continue;
    nav.hidden = false;
    const atualizar = () => {
      const total = trilho.scrollWidth - trilho.clientWidth;
      anterior.disabled = trilho.scrollLeft < 2;
      proxima.disabled = trilho.scrollLeft >= total - 2;
    };
    for (const [botao, d] of [[anterior, -1], [proxima, 1]] as const) {
      botao.addEventListener("click", () => {
        const passo = segundo.offsetLeft - primeiro.offsetLeft;
        trilho.scrollBy({ left: d * passo, behavior: reduzido ? "instant" : "smooth" });
      }, { signal: sinal });
    }
    trilho.addEventListener("scroll", atualizar, { passive: true, signal: sinal });
    window.addEventListener("resize", atualizar, { passive: true, signal: sinal });
    atualizar();
  }
}
