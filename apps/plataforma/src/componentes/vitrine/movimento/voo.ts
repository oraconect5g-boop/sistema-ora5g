// O ponto que se solta do globo e pousa no sinal "Ora Connect" (vitrine V6, src/motion/voo.js). Segue a rolagem (é
// imagem, não texto): ida e volta no mesmo caminho, sem prender nada.
import type { Coreografia } from "./coreografia";
import type { Globo, Projecao } from "./globo";
import type { Medidas } from "./layout";
import { faixa, misturar, type Tela } from "./rolagem";

export interface Sinal {
  luz: HTMLElement;
  pousar(ativo: boolean): void;
}

const curva = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

export function criarVoo(raiz: HTMLElement, globo: Globo, coreografia: Coreografia, sinal: Sinal, indice: number, tela: Tela, L: Medidas, reduzido: boolean) {
  const el = raiz.querySelector<HTMLElement>(".ponto-voo");
  if (!el) return { quadro() {}, encerrar() {} };
  const p: Projecao = { x: 0, y: 0, face: 0 };
  let estado: "globo" | "voando" | "pousado" = "globo";

  function mudar(novo: typeof estado) {
    if (novo === estado || !el) return;
    estado = novo;
    el.classList.toggle("is-voando", novo === "voando");
    coreografia.segurar(indice, novo !== "globo");
    sinal.pousar(novo === "pousado");
  }

  function quadro() {
    if (!L.busca || !L.hero || !el) return;
    if (reduzido) {
      mudar(tela.y > L.busca.topo - tela.h ? "pousado" : "globo");
      return;
    }
    // começa quando a seção de regiões termina (sem ela, quando o hero termina)
    const antes = L.regioes ? L.regioes.topo + L.regioes.altura : L.hero.altura;
    const s0 = antes - tela.h * (tela.celular ? 1.05 : 0.8);
    const s1 = L.busca.topo - tela.h * (tela.celular ? 0.58 : 0.62);
    const t = faixa(tela.y, s0, s1);
    if (t <= 0) {
      mudar("globo");
      return;
    }
    if (t >= 1) {
      mudar("pousado");
      return;
    }
    mudar("voando");
    globo.projetar(indice, p);
    const c = sinal.luz.getBoundingClientRect();
    const x1 = c.left + c.width / 2;
    const y1 = c.top + c.height / 2;
    const e = curva(t);
    // desce pelo vão à direita do título e cai na vertical no ponto do sinal
    const cx = x1;
    const cy = Math.min(p.y, y1 - tela.h * 0.3);
    const u = 1 - e;
    const x = u * u * p.x + 2 * u * e * cx + e * e * x1;
    const y = u * u * p.y + 2 * u * e * cy + e * e * y1;
    const tam = misturar(7, c.width || 10, e);
    el.style.transform = `translate3d(${(x - tam / 2).toFixed(1)}px, ${(y - tam / 2).toFixed(1)}px, 0)`;
    el.style.width = el.style.height = `${tam.toFixed(1)}px`;
  }

  /** T7: o globo caiu (WebGL perdido); o ponto some no meio do voo, sem congelar na tela, e não volta. */
  function encerrar() {
    if (!el) return;
    estado = "pousado";
    el.classList.remove("is-voando");
    el.style.transform = "";
    el.style.width = el.style.height = "";
  }

  return { quadro, encerrar };
}
