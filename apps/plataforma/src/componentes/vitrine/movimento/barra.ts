// A barra de rolagem própria da home (vitrine V6, src/motion/barra.js): fina, sobreposta, aparece ao rolar e no hover
// da borda, arrastável. A nativa fica escondida só enquanto a home está na tela (CSS: html:has(.ora-home)).
export function iniciarBarra(raiz: HTMLElement, rolarPara: (y: number, imediato?: boolean) => void, sinal: AbortSignal) {
  const barra = raiz.querySelector<HTMLElement>(".barra");
  const polegar = barra?.querySelector<HTMLElement>(".barra__polegar");
  if (!barra || !polegar) return;
  let altura = 0;
  let curso = 0;
  let timer = 0;

  function posicionar() {
    if (!polegar) return;
    const doc = document.documentElement.scrollHeight - window.innerHeight;
    const t = doc > 0 ? window.scrollY / doc : 0;
    polegar.style.transform = `translate3d(0, ${(t * curso).toFixed(1)}px, 0)`;
  }
  function medir() {
    if (!polegar) return;
    const doc = document.documentElement.scrollHeight;
    const h = window.innerHeight;
    altura = Math.max(40, (h / doc) * h);
    curso = h - altura;
    polegar.style.height = `${altura}px`;
    posicionar();
  }
  window.addEventListener("scroll", () => {
    posicionar();
    barra.classList.add("is-ativa");
    clearTimeout(timer);
    timer = window.setTimeout(() => barra.classList.remove("is-ativa"), 900);
  }, { passive: true, signal: sinal });
  window.addEventListener("resize", medir, { signal: sinal });
  const observador = new ResizeObserver(medir);
  observador.observe(document.body);

  // arrastar
  let inicioY = 0;
  let inicioScroll = 0;
  polegar.addEventListener("pointerdown", (e) => {
    e.preventDefault();
    inicioY = e.clientY;
    inicioScroll = window.scrollY;
    barra.classList.add("is-arrastando");
    polegar.setPointerCapture(e.pointerId);
  }, { signal: sinal });
  polegar.addEventListener("pointermove", (e) => {
    if (!barra.classList.contains("is-arrastando")) return;
    const doc = document.documentElement.scrollHeight - window.innerHeight;
    rolarPara(inicioScroll + ((e.clientY - inicioY) / curso) * doc, true);
  }, { signal: sinal });
  const soltar = () => barra.classList.remove("is-arrastando");
  polegar.addEventListener("pointerup", soltar, { signal: sinal });
  polegar.addEventListener("pointercancel", soltar, { signal: sinal });
  // clique no trilho pula para o ponto
  barra.addEventListener("pointerdown", (e) => {
    if (e.target === polegar) return;
    const doc = document.documentElement.scrollHeight - window.innerHeight;
    rolarPara(((e.clientY - altura / 2) / curso) * doc);
  }, { signal: sinal });
  sinal.addEventListener("abort", () => {
    observador.disconnect();
    clearTimeout(timer);
  });
  medir();
}
