// A devolução pelo site (ORA-ONLINE-005; ADR-032): a fila do estorno pela Asaas no banco, pela chave secreta do servidor
// (as funções public.devolucao_estorno*, só do service_role).
import type { SupabaseClient } from "@supabase/supabase-js";

import type { BancoDaDevolucao, EstornoAConferir, EstornoAEnviar } from "./processar.ts";

export function bancoDaDevolucao(cliente: SupabaseClient): BancoDaDevolucao {
  const rpc = async <T>(nome: string, argumentos: Record<string, unknown>): Promise<T> => {
    const { data, error } = await cliente.rpc(nome, argumentos);
    if (error) throw error;
    return data as T;
  };
  return {
    aEnviar: (limite) => rpc<EstornoAEnviar[]>("devolucao_estornos_a_enviar", { p_limite: limite }),
    enviando: (devolucao) => rpc<boolean>("devolucao_estorno_enviando", { p_devolucao: devolucao }),
    resultado: (devolucao, resultado, motivo) => rpc<string>("devolucao_estorno_resultado", { p_devolucao: devolucao, p_resultado: resultado, p_motivo: motivo }),
    aConferir: (limite) => rpc<EstornoAConferir[]>("devolucao_estornos_a_conferir", { p_limite: limite }),
    conferido: (devolucao, consulta) => rpc<string>("devolucao_estorno_conferido", { p_devolucao: devolucao, p_consulta: consulta }),
  };
}
