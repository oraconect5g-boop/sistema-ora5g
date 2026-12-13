// ORA-CAT-005: consumo interno de estoque.
// Chama public.consumir_estoque (permissão estoque.consumir). O banco valida permissão,
// saldo, tipo e serialização.
import type { obterSessao } from "../acesso/sessao";
import { FalhaDoServico } from "../acesso/sessao";

type Cliente = Awaited<ReturnType<typeof obterSessao>>["supabase"];

export interface DadosDoConsumo {
  varianteId: string;
  quantidade: number;
  motivo?: string | null;
  itemId?: string | null;
}

export interface ResultadoDoConsumo {
  ok: true;
  lancamentoId: number;
}

export type ErroDoConsumo = "sem_permissao" | "sem_saldo" | "dados" | "falha";

export const ERROS_DO_CONSUMO: Record<ErroDoConsumo, string> = {
  sem_permissao: "Sem permissão para consumo interno.",
  sem_saldo: "Saldo insuficiente para este consumo.",
  dados: "Dados inválidos (verifique quantidade e item).",
  falha: "Não foi possível registrar o consumo. Tente de novo.",
};

/** Consome estoque para uso interno (OS, assistência etc.). */
export async function consumirEstoque(supabase: Cliente, unidade: string, dados: DadosDoConsumo): Promise<ResultadoDoConsumo> {
  if (dados.quantidade >= 0) throw new Error("Quantidade negativa.");
  const argumentos = {
    p_unidade: unidade,
    p_variante: dados.varianteId,
    p_quantidade: dados.quantidade,
    ...(dados.motivo ? { p_motivo: dados.motivo } : {}),
    ...(dados.itemId ? { p_item: dados.itemId } : {}),
  };
  const { data, error } = await supabase.rpc("consumir_estoque", argumentos as unknown as Parameters<typeof supabase.rpc>[1]);
  if (error) {
    const codigo = error.code;
    if (codigo === "P0002" || codigo === "22023") throw new Error(ERROS_DO_CONSUMO.sem_saldo);
    throw new FalhaDoServico("consumir_estoque");
  }
  if (typeof data !== "number") throw new FalhaDoServico("consumir_estoque");
  return { ok: true, lancamentoId: data };
}
