// A ordem de início da vitrine (vitrine V6, src/main.js), presa à raiz .ora-site e desligável: devolve a função que
// tira tudo (o laço, o Lenis, os ouvintes, o WebGL e as classes de estado) quando a página sai da tela.
//   1. mede a página; o texto do hero entra quando as fontes chegam;
//   2. o globo (Three.js, num pedaço próprio) entra quando os shaders compilam; sem WebGL fica o globo parado;
//   3. a cada quadro: o giro da mão, o roteiro do globo, o voo do ponto até o sinal e os aparelhos na rolagem.
// Cada parte confere se a seção dela existe: a loja usa só os aparelhos, os modelos e o texto que entra.
import { iniciarBarra } from "./barra";
import type { CenaDoGlobo } from "./cena-do-globo";
import { criarLayout } from "./layout";
import { iniciarCarrosselDeModelos } from "./modelos-carrossel";
import { iniciarNav } from "./nav";
import { iniciarObjetosNaRolagem } from "./objeto-na-rolagem";
import { revelar } from "./revelar";
import { criarRolagem } from "./rolagem";
import { iniciarToque } from "./toque";

const ESTADOS = ["ora-vivo", "reduzido", "assentou", "is-carregado", "ora-webgl", "is-scrolling", "menu-aberto"];

function temWebGL2(): boolean {
  const contexto = document.createElement("canvas").getContext("webgl2");
  contexto?.getExtension("WEBGL_lose_context")?.loseContext();
  return contexto !== null;
}

export function iniciarVitrine(raiz: HTMLElement): () => void {
  const controle = new AbortController();
  const sinal = controle.signal;
  const reduzido = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const home = raiz.classList.contains("ora-home");
  raiz.classList.add("ora-vivo");
  if (reduzido) raiz.classList.add("reduzido");
  // a roda do mouse suavizada (Lenis) só na home, como na V6; na loja a rolagem é a do navegador
  const rolagem = criarRolagem(reduzido || !home);
  const { tela, aCadaQuadro } = rolagem;
  const { L, medirTudo } = criarLayout(raiz, tela);
  const luz = raiz.querySelector<HTMLElement>("[data-ora-luz]");
  const sinalOra = luz ? { luz, pousar: (ativo: boolean) => { luz.classList.toggle("pousado", ativo); } } : null;
  medirTudo();
  // nada transiciona no primeiro quadro: libera depois de dois quadros
  let espera = requestAnimationFrame(() => { espera = requestAnimationFrame(() => raiz.classList.add("assentou")); });

  // o texto do hero entra quando as fontes chegam (ou em 2,5 s)
  let entrou = false;
  const entrar = () => {
    if (entrou || sinal.aborted) return;
    entrou = true;
    raiz.classList.add("is-carregado");
    raiz.querySelector(".hero")?.classList.add("is-visivel");
  };
  void document.fonts.ready.then(() => requestAnimationFrame(entrar));
  const timerDeEntrada = window.setTimeout(entrar, 2500);

  // o globo: camada fixa atrás do conteúdo; sem o hero, sem o canvas ou sem WebGL, a página segue com o globo parado
  const webgl = !reduzido && temWebGL2();
  let globo: CenaDoGlobo | null = null;
  const canvas = raiz.querySelector<HTMLCanvasElement>("canvas.globo");
  if (canvas && L.hero && webgl) {
    import("./cena-do-globo")
      .then(({ iniciarCenaDoGlobo }) => {
        if (!sinal.aborted) globo = iniciarCenaDoGlobo({ raiz, canvas, tela, L, aCadaQuadro, sinal, sinalOra });
      })
      .catch(() => sinalOra?.pousar(true));
  } else {
    // sem o globo ao vivo, o ponto do sinal fica aceso
    sinalOra?.pousar(true);
  }

  void document.fonts.ready.then(() => {
    if (sinal.aborted) return;
    medirTudo();
    globo?.remedir();
  });

  let timerDoResize = 0;
  let ultimaLargura = tela.w;
  window.addEventListener("resize", () => {
    clearTimeout(timerDoResize);
    timerDoResize = window.setTimeout(() => {
      // no celular a barra do navegador muda a altura ao rolar: só remede a página se a largura mudou
      const mudouLargura = window.innerWidth !== ultimaLargura;
      ultimaLargura = window.innerWidth;
      if (mudouLargura || !tela.celular) medirTudo();
      else tela.h = window.innerHeight;
      globo?.medir(window.innerWidth, window.innerHeight);
      globo?.remedir();
    }, 120);
  }, { signal: sinal });

  if (!reduzido) iniciarObjetosNaRolagem(raiz, tela, aCadaQuadro, sinal);
  iniciarCarrosselDeModelos(raiz, reduzido, sinal);
  // a ilustração 3D dos aparelhos: o Three.js só vem quando um aparelho chega perto da tela
  const artes = raiz.querySelectorAll("[data-modelo-3d]");
  if (webgl && artes.length && "IntersectionObserver" in window) {
    const perto = new IntersectionObserver((entradas) => {
      if (!entradas.some((x) => x.isIntersecting)) return;
      perto.disconnect();
      import("./aparelhos-3d").then(({ iniciarAparelhos3D }) => iniciarAparelhos3D(raiz, aCadaQuadro, sinal)).catch(() => {});
    }, { rootMargin: "350px" });
    artes.forEach((el) => perto.observe(el));
    sinal.addEventListener("abort", () => perto.disconnect());
  }
  iniciarNav(raiz, tela, rolagem.lenis, sinal);
  iniciarBarra(raiz, rolagem.rolarPara, sinal);
  iniciarToque(raiz, sinal);
  revelar(raiz, sinal);

  return () => {
    controle.abort();
    cancelAnimationFrame(espera);
    clearTimeout(timerDeEntrada);
    clearTimeout(timerDoResize);
    rolagem.parar();
    raiz.classList.remove(...ESTADOS);
  };
}
