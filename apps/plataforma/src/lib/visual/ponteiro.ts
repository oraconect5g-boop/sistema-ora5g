// A mancha de vidro do trilho segue o mouse (Sinal M14): o pointermove do menu grava --px/--py no link sob o ponteiro, em
// px dentro da caixa dele. Só mouse (toque e caneta não têm "passar por cima"); sem as variáveis, o CSS usa o centro
// (50% 50%), e com "reduzir movimento" ou sem hover o CSS nem as lê. Não muda link, foco nem clique.

type Caixa = { left: number; top: number; width: number; height: number };
type LinkDoMenu = { getBoundingClientRect: () => Caixa; style: { setProperty: (nome: string, valor: string) => void } };
type Alvo = { closest?: (seletor: string) => LinkDoMenu | null };

/** A posição do ponteiro dentro da caixa, presa às bordas. */
export function posicaoNoItem(caixa: Caixa, x: number, y: number) {
  const preso = (v: number, max: number) => Math.round(Math.min(Math.max(v, 0), max));
  return { px: `${preso(x - caixa.left, caixa.width)}px`, py: `${preso(y - caixa.top, caixa.height)}px` };
}

/** O pointermove do menu: com o mouse sobre um link, grava a posição nele. */
export function seguirPonteiro(evento: { pointerType: string; target: unknown; clientX: number; clientY: number }) {
  if (evento.pointerType !== "mouse") return;
  const link = (evento.target as Alvo | null)?.closest?.("a");
  if (!link) return;
  const { px, py } = posicaoNoItem(link.getBoundingClientRect(), evento.clientX, evento.clientY);
  link.style.setProperty("--px", px);
  link.style.setProperty("--py", py);
}
