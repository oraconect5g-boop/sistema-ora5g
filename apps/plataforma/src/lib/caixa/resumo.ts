// O resumo do caixa aberto, o mesmo no /caixa e no fechamento de dentro do Vender (T3c, ORA-PAY-006): a soma dos lançamentos
// (public.caixa_movimentos) de cada forma, em centavos, e o dinheiro esperado na gaveta, que é a soma dos lançamentos em
// dinheiro (a mesma conta de privado.dinheiro_no_caixa, que o banco usa ao fechar).
import { FalhaDoServico, type obterSessao } from "../acesso/sessao";
import { LINHAS_POR_PEDIDO } from "../leitura-completa";
import { centavosDoBanco } from "../dinheiro";

type Movimento = { meio: string; valor_centavos: unknown };
type Cliente = Awaited<ReturnType<typeof obterSessao>>["supabase"];

function acumular(porMeio: Map<string, number>, movimentos: readonly Movimento[]) {
  for (const m of movimentos) {
    const saldo = (porMeio.get(m.meio) ?? 0) + centavosDoBanco(m.valor_centavos);
    porMeio.set(m.meio, centavosDoBanco(saldo));
  }
}

export function resumoDoCaixa(movimentos: readonly Movimento[]) {
  const porMeio = new Map<string, number>();
  acumular(porMeio, movimentos);
  return { porMeio, naGaveta: porMeio.get("dinheiro") };
}

/** O livro só admite inclusão. Ordenamos pela chave única e contamos as linhas no mesmo filtro.
 * Uma página com erro ou um total que mudou exige nova leitura, sem exibir um saldo parcial. */
export async function lerResumoDoCaixa(supabase: Cliente, caixa: string) {
  const porMeio = new Map<string, number>();
  let de = 0;
  let total: number | null = null;
  for (;;) {
    const { data, count, error } = await supabase.from("caixa_movimentos")
      .select("meio, valor_centavos", { count: "exact" }).eq("caixa_id", caixa)
      .order("id", { ascending: true }).range(de, de + LINHAS_POR_PEDIDO - 1);
    if (error?.code === "PGRST103" && (total === null || de === total)) break;
    if (error || !data || data.length > LINHAS_POR_PEDIDO) throw new FalhaDoServico("caixa_detalhes");
    if (count != null) {
      if (!Number.isSafeInteger(count) || count < de + data.length || (total !== null && total !== count)) {
        throw new FalhaDoServico("caixa_detalhes");
      }
      total = count;
    }
    const lidos = de + data.length;
    if (total !== null && (lidos > total || (!data.length && lidos < total))) throw new FalhaDoServico("caixa_detalhes");
    acumular(porMeio, data);
    de = lidos;
    if (!data.length || de === total) break;
  }
  // Sem movimento em dinheiro: o esperado continua ausente; um saldo apurado de zero mantém zero.
  return { porMeio, naGaveta: porMeio.get("dinheiro") };
}
