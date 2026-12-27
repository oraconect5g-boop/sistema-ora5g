// O holofote do Sinal (M15) sobre o FiltroSegmentado: um enfeite que mede a guia acesa em relação ao embrulho e corre até
// ela com mola. Só escreve variáveis CSS e data-* no próprio elemento (sem estado do React); sem a guia acesa fica
// escondido (data-pronto ausente), e a guia acesa continua com o próprio fundo, com ou sem JavaScript.
// Por grupo (o rótulo fixo das guias) só se lembra do ENDEREÇO da guia anterior, nunca da geometria: a origem da mola é a
// guia anterior medida agora, na lista atual, e só se ela ainda aparece (visível e liberada para a pessoa). Sem ela, o
// holofote vai direto para a guia acesa, sem mola.

type Caixa = { left: number; top: number; width: number; height: number };
export type Posicao = { x: number; y: number; largura: number; altura: number };

type Estilo = { setProperty: (nome: string, valor: string) => void };
type Guia = { getAttribute: (nome: string) => string | null; getBoundingClientRect: () => Caixa };
type Embrulho = { getBoundingClientRect: () => Caixa; querySelectorAll: (seletor: string) => ArrayLike<Guia> };
export type ElementoDoHolofote = { parentElement: Embrulho | null; style: Estilo; dataset: Record<string, string | undefined> };
type Observador = { observe: (alvo: never) => void; disconnect: () => void };
export type AmbienteDoHolofote = {
  quadro: (f: () => void) => number;
  cancelarQuadro: (q: number) => void;
  /** null: o navegador sem ResizeObserver não mede de novo depois de montar. */
  observar: ((medir: () => void) => Observador) | null;
};

const anteriores = new Map<string, string>();
const nada = () => undefined;

/** A caixa da guia em relação ao embrulho (px inteiros). */
export function posicaoRelativa(guia: Caixa, embrulho: Caixa): Posicao {
  return {
    x: Math.round(guia.left - embrulho.left),
    y: Math.round(guia.top - embrulho.top),
    largura: Math.round(guia.width),
    altura: Math.round(guia.height),
  };
}

/** A guia com este endereço na lista atual, se aparece (com largura). */
function guiaNaLista(embrulho: Embrulho, href: string): Guia | null {
  const guia = Array.from(embrulho.querySelectorAll("a")).find((a) => a.getAttribute("href") === href) ?? null;
  return guia && guia.getBoundingClientRect().width > 0 ? guia : null;
}

/**
 * Liga o holofote (no layout effect, a cada grupo ou guia acesa) e devolve a limpeza. Com a guia anterior na lista, pinta
 * o holofote nela; dois quadros depois liga a mola e manda para a guia acesa; só então passa a observar o tamanho (o
 * ResizeObserver mede ao começar a observar e anteciparia o destino). Sem a anterior, vai direto e já observa.
 */
export function ligarHolofote(eu: ElementoDoHolofote, grupo: string, ativa: string | null, ambiente: AmbienteDoHolofote): () => void {
  delete eu.dataset.mola;
  const embrulho = eu.parentElement;
  const destino = embrulho && ativa ? guiaNaLista(embrulho, ativa) : null;
  if (!embrulho || !ativa || !destino) {
    delete eu.dataset.pronto;
    anteriores.delete(grupo);
    return nada;
  }
  const pintar = (guia: Guia) => {
    const p = posicaoRelativa(guia.getBoundingClientRect(), embrulho.getBoundingClientRect());
    eu.style.setProperty("--holofote-x", `${p.x}px`);
    eu.style.setProperty("--holofote-y", `${p.y}px`);
    eu.style.setProperty("--holofote-largura", `${p.largura}px`);
    eu.style.setProperty("--holofote-altura", `${p.altura}px`);
    eu.dataset.pronto = "";
  };
  let observador: Observador | null = null;
  const observar = () => {
    observador = ambiente.observar?.(() => pintar(destino)) ?? null;
    observador?.observe(embrulho as never);
    observador?.observe(destino as never);
  };
  const quadros: number[] = [];
  const limpar = () => {
    quadros.forEach((q) => ambiente.cancelarQuadro(q));
    observador?.disconnect();
    delete eu.dataset.mola;
  };

  const hrefAnterior = anteriores.get(grupo);
  anteriores.set(grupo, ativa);
  const origem = hrefAnterior && hrefAnterior !== ativa ? guiaNaLista(embrulho, hrefAnterior) : null;
  if (!origem) {
    pintar(destino);
    observar();
    return limpar;
  }
  pintar(origem);
  quadros.push(ambiente.quadro(() => {
    quadros.push(ambiente.quadro(() => {
      eu.dataset.mola = "";
      pintar(destino);
      observar();
    }));
  }));
  return limpar;
}

/** Só para os testes: esquece as guias anteriores. */
export const esquecerHolofotes = () => anteriores.clear();
