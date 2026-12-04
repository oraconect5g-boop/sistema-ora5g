// As funções do worker da IA no banco (ADR-031), só com a chave secreta do Supabase (ADR-002 §2.5): a fila, a reserva do
// orçamento, o registro de cada chamada, a conclusão e a limpeza dos textos. Fica aqui, e não em supabase.ts, para a
// integração não mexer no arquivo dos outros workers.
import type { SupabaseClient } from "@supabase/supabase-js";

import type { BancoDaIa } from "./processar.ts";

export function bancoDaIa(cliente: SupabaseClient): BancoDaIa {
  const rpc = async <T>(nome: string, argumentos: Record<string, unknown>): Promise<T> => {
    const { data, error } = await cliente.rpc(nome, argumentos);
    if (error) throw error;
    return data as T;
  };
  return {
    pegar: (organizacao, limite) => rpc<unknown>("ia_worker_pegar", { p_organizacao: organizacao, p_limite: limite }),
    reservar: (pedido, custoNano) => rpc<boolean>("ia_worker_reservar", { p_pedido: pedido, p_custo_nano: custoNano }),
    registrar: (pedido, chamada) => rpc<boolean>("ia_worker_registrar", { p_pedido: pedido, p_chamada: chamada }),
    concluir: (pedido, situacao, resultado, motivo) =>
      rpc<boolean>("ia_worker_concluir", { p_pedido: pedido, p_situacao: situacao, p_resultado: resultado, p_motivo: motivo }),
    limpar: async (organizacao) => {
      const apagados = await rpc<unknown>("ia_worker_limpar", { p_organizacao: organizacao });
      if (typeof apagados !== "number" || !Number.isInteger(apagados) || apagados < 0) throw new Error("o banco respondeu a limpeza da IA fora da forma");
      return apagados;
    },
  };
}
