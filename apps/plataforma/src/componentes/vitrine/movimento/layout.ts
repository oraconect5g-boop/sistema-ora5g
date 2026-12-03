// Medidas da página (vitrine V6, src/motion/layout.js): ajusta as palavras gigantes à largura da tela e posiciona o
// hero (palavra, texto e globo) com as proporções do conceito. Roda no início, quando as fontes chegam e no resize.
// Cada medida só existe se a seção existe: na loja não há hero nem regiões, e as delas ficam em null.
import { larguraDaTela, type Tela } from "./rolagem";

export interface MedidaDoHero {
  altura: number;
  topoLetras: number;
  base: number;
  globoTopo: number;
  d: number;
}

export interface Faixa {
  topo: number;
  altura: number;
}

export interface Medidas {
  hero: MedidaDoHero | null;
  /** o raio do globo nas regiões */
  r1: number;
  regioes: (Faixa & { a: Faixa; b: Faixa }) | null;
  /** o sinal "Ora Connect", onde o ponto que voa pousa */
  busca: (Faixa & { esquerda: number }) | null;
  rodape: Faixa | null;
}

interface MedidaDaPalavra {
  f: number;
  base: number;
  alto: number;
}

const topoNoDocumento = (el: Element) => el.getBoundingClientRect().top + window.scrollY;

// mede a palavra a 100 px: largura, linha de base e topo das letras altas
function medir(el: HTMLElement) {
  const antes = el.style.fontSize;
  el.style.fontSize = "100px";
  const caixa = el.getBoundingClientRect();
  // a largura é a do texto (o elemento pode ser um bloco na largura toda)
  const faixaDoTexto = document.createRange();
  faixaDoTexto.selectNodeContents(el);
  const larguraDoTexto = faixaDoTexto.getBoundingClientRect().width;
  const sonda = document.createElement("span");
  sonda.style.cssText = "display:inline-block;width:0;height:0;vertical-align:baseline";
  el.appendChild(sonda);
  const base = sonda.getBoundingClientRect().top - caixa.top;
  sonda.remove();
  const estilo = getComputedStyle(el);
  const ctx = document.createElement("canvas").getContext("2d");
  let alto = 74;
  if (ctx) {
    ctx.font = `${estilo.fontWeight} 100px ${estilo.fontFamily}`;
    alto = ctx.measureText((el.textContent ?? "").trim()).actualBoundingBoxAscent || 74;
  }
  el.style.fontSize = antes;
  return { w: larguraDoTexto, base, alto };
}

export function criarLayout(raiz: HTMLElement, tela: Tela) {
  const L: Medidas = { hero: null, r1: 0, regioes: null, busca: null, rodape: null };
  const palavras = new WeakMap<Element, MedidaDaPalavra>();

  function ajustarPalavras() {
    // palavras gigantes de ponta a ponta (hero, rodapé, loja)
    raiz.querySelectorAll<HTMLElement>("[data-palavra]").forEach((el) => {
      const m = medir(el);
      if (!m.w) return;
      const borda = Math.max(6, tela.w * 0.007);
      let f = ((tela.w - borda * 2) / m.w) * 100;
      if (el.classList.contains("hero__palavra") && !tela.celular) {
        // em tela muito larga a palavra não passa de 36% da altura
        f = Math.min(f, (tela.h * 0.36) / (m.alto / 100));
      }
      el.style.fontSize = `${f.toFixed(2)}px`;
      palavras.set(el, { f, base: (m.base * f) / 100, alto: (m.alto * f) / 100 });
    });
    // a frase do fecho: ocupa a largura útil, com teto
    raiz.querySelectorAll<HTMLElement>("[data-ajusta]").forEach((el) => {
      el.style.fontSize = "100px";
      const faixaDoTexto = document.createRange();
      faixaDoTexto.selectNodeContents(el);
      const w = faixaDoTexto.getBoundingClientRect().width;
      if (!w) return;
      const util = tela.w - 2 * Math.min(72, Math.max(20, tela.w * 0.039));
      const teto = tela.celular ? 64 : Math.min(tela.h * 0.2, 180);
      el.style.fontSize = `${Math.min(teto, (util / w) * 100).toFixed(2)}px`;
    });
  }

  function medirHero() {
    const hero = raiz.querySelector<HTMLElement>(".hero");
    const palavra = hero?.querySelector(".hero__palavra");
    const m = palavra ? palavras.get(palavra) : undefined;
    const lead = hero?.querySelector<HTMLElement>(".hero__lead");
    const preco = hero?.querySelector<HTMLElement>(".hero__preco");
    if (!hero || !m || !lead || !preco) {
      L.hero = null;
      return;
    }
    const W = tela.w;
    const H = hero.getBoundingClientRect().height;
    const navH = tela.celular ? 64 : 96;
    let topoLetras: number;
    let d: number;
    let globoTopo: number;
    if (tela.celular) {
      const leadFim = lead.offsetTop + lead.offsetHeight;
      hero.style.setProperty("--preco-topo", `${Math.round(leadFim + 18)}px`);
      const precoFim = leadFim + 18 + preco.offsetHeight;
      topoLetras = Math.max(precoFim + 40, H * 0.355);
      d = W * 1.5;
      globoTopo = topoLetras + m.alto * 0.7;
    } else {
      topoLetras = Math.max(navH + 16, H * 0.137);
      d = Math.min(W * 0.515, H * 0.88);
      globoTopo = topoLetras + m.alto * 0.71;
    }
    const palavraTopo = topoLetras - (m.base - m.alto);
    const base = topoLetras + m.alto;
    hero.style.setProperty("--palavra-tam", `${m.f.toFixed(2)}px`);
    hero.style.setProperty("--palavra-topo", `${palavraTopo.toFixed(1)}px`);
    hero.style.setProperty("--base", `${base.toFixed(1)}px`);
    hero.style.setProperty("--globo-topo", `${globoTopo.toFixed(1)}px`);
    hero.style.setProperty("--globo-d", `${d.toFixed(1)}px`);
    L.hero = { altura: H, topoLetras, base, globoTopo, d };
  }

  function medirSecoes() {
    // o globo das regiões: cabe entre as duas colunas de texto
    const margem = Math.min(72, Math.max(20, tela.w * 0.039));
    L.r1 = tela.celular ? tela.w * 0.5 : Math.min(tela.h * 0.37, (tela.w - 2 * margem) * 0.225);
    raiz.style.setProperty("--globo-regioes", `${(L.r1 * 2).toFixed(1)}px`);
    const reg = raiz.querySelector<HTMLElement>(".regioes");
    const a = reg?.querySelector<HTMLElement>(".regioes__bloco--a");
    const b = reg?.querySelector<HTMLElement>(".regioes__bloco--b");
    L.regioes = reg && a && b
      ? {
          topo: topoNoDocumento(reg),
          altura: reg.offsetHeight,
          a: { topo: topoNoDocumento(a), altura: a.offsetHeight },
          b: { topo: topoNoDocumento(b), altura: b.offsetHeight },
        }
      : null;
    const campo = raiz.querySelector<HTMLElement>(".busca__campo");
    L.busca = campo ? { topo: topoNoDocumento(campo), altura: campo.offsetHeight, esquerda: campo.getBoundingClientRect().left } : null;
    const rodape = raiz.querySelector<HTMLElement>(".rodape");
    L.rodape = rodape ? { topo: topoNoDocumento(rodape), altura: rodape.offsetHeight } : null;
  }

  function medirTudo() {
    tela.w = larguraDaTela();
    tela.h = window.innerHeight;
    tela.celular = tela.w <= 760;
    ajustarPalavras();
    medirHero();
    medirSecoes();
  }

  return { L, medirTudo };
}
