// Para onde o globo vai em cada ponto da rolagem (vitrine V6, src/motion/coreografia.js). Só a imagem segue a rolagem:
// posição, tamanho e giro do globo, e a luz dos pontos quando chegam de frente. A página nunca para: o globo é uma
// camada fixa que sobe mais devagar que o conteúdo. (A "falha de região" do original ficou de fora: a página não tem a
// frase que a disparava.)
import type { EstadoDoGlobo, Globo, Projecao } from "./globo";
import type { MedidaDoHero, Medidas } from "./layout";
import { amortecer, limitar, misturar, suave, type Tela } from "./rolagem";

interface QuadroChave extends EstadoDoGlobo {
  s: number;
}

export interface Coreografia {
  quadro(dt: number, agora: number): void;
  remedir(): void;
  /** liga o roteiro de entrada: os pontos à vista acendem um a um */
  acender(agora: number): void;
  visivel(): boolean;
  /** tira o ponto i do globo enquanto ele voa */
  segurar(i: number, sim: boolean): void;
  atual: EstadoDoGlobo;
  /** somado ao roteiro quando a mão gira o globo no hero */
  giro: { lat: number; lon: number };
}

// quadros-chave: s = posição da rolagem (px); o resto é o estado do globo
function quadros(tela: Tela, L: Medidas, hero: MedidaDoHero): QuadroChave[] {
  const { w: W, h: H, celular } = tela;
  const reg = L.regioes;
  const r0 = hero.d / 2;
  const cy0 = hero.globoTopo + r0;
  // sem a seção de regiões, o globo só sobe e sai pelo alto quando o hero acaba
  if (!reg) {
    return [
      { s: 0, cx: W / 2, cy: cy0, r: r0, lat: -15, lon: -53 },
      { s: hero.altura * 0.9, cx: W / 2, cy: -r0 - 80, r: r0, lat: -25.5, lon: -49.3 },
    ];
  }
  const fimReg = reg.topo + reg.altura;
  const r1 = L.r1;
  if (celular) {
    return [
      { s: 0, cx: W / 2, cy: cy0, r: r0, lat: -15, lon: -53 },
      { s: reg.topo - H * 0.15, cx: W / 2, cy: H * 0.33, r: r1, lat: -25.5, lon: -49.3 },
      { s: reg.a.topo - H * 0.2, cx: W / 2, cy: H * 0.33, r: r1, lat: -25.5, lon: -49.3 },
      { s: reg.b.topo - H * 0.55, cx: W / 2, cy: H * 0.33, r: r1, lat: -25.5, lon: -49.3 },
      { s: fimReg - H * 0.25, cx: W / 2, cy: -r1 - 80, r: r1, lat: -25.5, lon: -49.3 },
    ];
  }
  return [
    { s: 0, cx: W / 2, cy: cy0, r: r0, lat: -15, lon: -53 },
    { s: reg.topo - H * 0.04, cx: W / 2, cy: H * 0.5, r: r1, lat: -25.5, lon: -49.3 },
    { s: reg.a.topo - H * 0.1, cx: W / 2, cy: H * 0.5, r: r1, lat: -25.5, lon: -49.3 },
    { s: reg.b.topo - H * 0.25, cx: W / 2, cy: H * 0.5, r: r1, lat: -25.5, lon: -49.3 },
    { s: fimReg - H * 0.95, cx: W / 2, cy: H * 0.5, r: r1, lat: -25.5, lon: -49.3 },
    { s: fimReg - H * 0.05, cx: W / 2, cy: -r1 - 100, r: r1 * 0.94, lat: -25.5, lon: -49.3 },
  ];
}

const CHAVES = ["cx", "cy", "r", "lat", "lon"] as const;

function interpolar(qs: QuadroChave[], s: number): EstadoDoGlobo {
  const primeiro = qs[0];
  const ultimo = qs[qs.length - 1];
  if (!primeiro || !ultimo) return { cx: 0, cy: 0, r: 1, lat: 0, lon: 0 };
  if (s <= primeiro.s) return { ...primeiro };
  for (let i = 1; i < qs.length; i++) {
    const a = qs[i - 1];
    const b = qs[i];
    if (a && b && s <= b.s) {
      const t = suave(limitar((s - a.s) / (b.s - a.s)));
      const o: EstadoDoGlobo = { cx: 0, cy: 0, r: 0, lat: 0, lon: 0 };
      for (const k of CHAVES) o[k] = misturar(a[k], b[k], t);
      return o;
    }
  }
  return { ...ultimo };
}

export function criarCoreografia(globo: Globo, tela: Tela, L: Medidas, hero: MedidaDoHero, regioes: readonly { lon: number }[], reduzido: boolean): Coreografia {
  let medidaDoHero = hero;
  let qs = quadros(tela, L, medidaDoHero);
  const atual = interpolar(qs, tela.y);
  const ponto: Projecao = { x: 0, y: 0, face: 0 };
  const aplicado: EstadoDoGlobo = { cx: 0, cy: 0, r: 1, lat: 0, lon: 0 };
  const giro = { lat: 0, lon: 0 };
  // brilho de cada ponto: acende por tempo quando chega de frente (na entrada, de oeste para leste)
  const N = regioes.length;
  const aceso = new Array<boolean>(N).fill(false);
  const ordemOeste = new Array<number>(N).fill(0);
  regioes.map((r, i) => ({ i, lon: r.lon })).sort((a, b) => a.lon - b.lon).forEach((r, k) => { ordemOeste[r.i] = k; });
  const alvoBrilho = new Float32Array(N);
  let inicio = -1;
  const presos = new Set<number>(); // pontos que saíram do globo (o voo até o sinal)
  let ultimoY = tela.y;

  function quadro(dt: number, agora: number) {
    const alvo = interpolar(qs, tela.y);
    // salto grande (âncora, recarregar no meio): o globo vai direto, sem atravessar a tela
    const salto = Math.abs(tela.y - ultimoY) > tela.h * 1.5;
    ultimoY = tela.y;
    if (tela.celular && L.regioes) {
      // no celular a primeira frase empurra o globo para cima e ele sai com ela:
      // o globo nunca fica atrás de texto nem volta por cima dele
      const topoNaTela = L.regioes.a.topo - tela.y;
      alvo.cy = Math.min(alvo.cy, topoNaTela - 28 - alvo.r);
    }
    // balanço lento e limitado (nunca acumula): o globo está vivo mesmo parado
    alvo.lon += reduzido ? 0 : Math.sin(agora * 0.16) * 4;
    const k = reduzido || salto ? 1e3 : 7.5;
    for (const c of CHAVES) atual[c] = amortecer(atual[c], alvo[c], k, dt);
    // o giro da mão (arrasto.ts) entra por cima do roteiro, sem suavização: o globo segue o dedo
    aplicado.cx = atual.cx;
    aplicado.cy = atual.cy;
    aplicado.r = atual.r;
    aplicado.lat = atual.lat + giro.lat;
    aplicado.lon = atual.lon + giro.lon;
    globo.aplicar(aplicado);

    // luz dos pontos
    for (let i = 0; i < N; i++) {
      globo.projetar(i, ponto);
      const naTela = ponto.y > -40 && ponto.y < tela.h + 40;
      if (!aceso[i] && inicio >= 0 && ponto.face > 0.18 && naTela) {
        const passou = agora - inicio;
        // entrada: um ponto a cada 55 ms, do oeste para o leste
        if (passou > 0.55 + (ordemOeste[i] ?? 0) * 0.055 || tela.y > 40) aceso[i] = true;
      }
      alvoBrilho[i] = aceso[i] ? 1 : 0;
    }
    for (let i = 0; i < N; i++) {
      if (presos.has(i)) {
        globo.brilho[i] = 0;
        continue;
      }
      const atualDoPonto = globo.brilho[i] ?? 0;
      const alvoDoPonto = alvoBrilho[i] ?? 0;
      globo.brilho[i] = reduzido ? alvoDoPonto : amortecer(atualDoPonto, alvoDoPonto, alvoDoPonto > atualDoPonto ? 5 : 3.5, dt);
    }
  }

  return {
    quadro,
    remedir() {
      if (L.hero) medidaDoHero = L.hero;
      qs = quadros(tela, L, medidaDoHero);
    },
    acender(agora) {
      inicio = agora;
    },
    visivel: () => atual.cy + atual.r > -80 && atual.cy - atual.r < tela.h + 80,
    segurar(i, sim) {
      if (sim) presos.add(i);
      else presos.delete(i);
    },
    atual,
    giro,
  };
}
