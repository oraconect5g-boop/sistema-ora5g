/**
 * INV-012: alocação de estoque para CD e canais, separada da loja física.
 * Apenas dentro do escopo aprovado; CD = unidades tipo "deposito", canais = "online".
 */

export interface Alocacao {
  id: string;
  origem_id: string;
  variante_id: string;
  tipo: "cd" | "canal_online";
  quantidade: number;
  situacao: "alocado" | "consumido" | "cancelado";
  motivo: string | null;
  usuario_id: string | null;
  criado_em: string;
  consumido_em: string | null;
}

export interface AlocacoesDaVariante {
  variante_id: string;
  origem_id: string;
  alocacoes: Alocacao[];
  alocado: number;
}

export async function lerAlocacoes(varianteId: string, origemId: string): Promise<AlocacoesDaVariante> {
  const { createClient } = await import("../supabase/cliente");
  const supabase = createClient();

  const { data, error } = await supabase
    .from("estoque_alocacoes")
    .select("*")
    .eq("variante_id", varianteId)
    .eq("origem_id", origemId)
    .eq("situacao", "alocado")
    .order("criado_em", { ascending: false });

  if (error) throw new Error(error.message);

  const alocacoes = (data ?? []) as Alocacao[];
  const alocado = alocacoes.reduce((s, a) => s + a.quantidade, 0);

  return { variante_id: varianteId, origem_id: origemId, alocacoes, alocado };
}

export function disponivelComAlocacao(fisico: number, reservado: number, alocado: number): number {
  return Math.max(0, fisico - reservado - alocado);
}
