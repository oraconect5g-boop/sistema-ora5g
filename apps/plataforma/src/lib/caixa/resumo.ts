// O resumo do caixa aberto, o mesmo no /caixa e no fechamento de dentro do Vender (T3c, ORA-PAY-006): a soma dos lançamentos
// (public.caixa_movimentos) de cada forma, em centavos, e o dinheiro esperado na gaveta, que é a soma dos lançamentos em
// dinheiro (a mesma conta de privado.dinheiro_no_caixa, que o banco usa ao fechar).
import { centavosDoBanco } from "../dinheiro";

export function resumoDoCaixa(movimentos: readonly { meio: string; valor_centavos: unknown }[]) {
  const porMeio = new Map<string, number>();
  for (const m of movimentos) porMeio.set(m.meio, (porMeio.get(m.meio) ?? 0) + centavosDoBanco(m.valor_centavos));
  // undefined: nenhum lançamento em dinheiro (a tela diz que não há, nunca mostra zero inventado).
  return { porMeio, naGaveta: porMeio.get("dinheiro") };
}
