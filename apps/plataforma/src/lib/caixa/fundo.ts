// S3 (26/12): o fundo de troco fixo é da loja (unidades.fundo_troco_centavos, R$ 100 por padrão) e vale para toda loja
// física da rede com a regra ligada (organizacoes.fundo_troco_obrigatorio). O banco confere de novo em abrir_caixa.
import type { SupabaseClient } from "@supabase/supabase-js";

import type { Database } from "../supabase/tipos-banco";

/** O rótulo do campo do fundo na abertura (as telas não fazem uma ida a mais ao banco: o campo vem vazio, para contar). */
export const ROTULO_DO_FUNDO = "Conte e digite o fundo de troco da gaveta (R$ 100,00 nas lojas)";

/**
 * O fundo fixo da loja em centavos; null se a loja não exige (exceção legítima: não é loja física ou a rede não exige);
 * "falha" se não deu para ler (erro do banco, coluna ausente, tempo esgotado, linha ausente ou promessa rejeitada). Na
 * falha o caixa NÃO é aberto (P0 de 27/12): a abertura não segue para um banco que talvez não confira o fundo.
 */
export async function fundoFixoDaLoja(supabase: SupabaseClient<Database>, unidade: string): Promise<number | null | "falha"> {
  try {
    return await lerFundoFixo(supabase, unidade);
  } catch {
    return "falha";
  }
}
async function lerFundoFixo(supabase: SupabaseClient<Database>, unidade: string): Promise<number | null | "falha"> {
  const loja = await supabase.from("unidades").select("tipo, organizacao_id, fundo_troco_centavos").eq("id", unidade).maybeSingle();
  if (loja.error || !loja.data) return "falha";
  if (loja.data.tipo !== "loja_fisica") return null;
  const rede = await supabase.from("organizacoes").select("fundo_troco_obrigatorio").eq("id", loja.data.organizacao_id).maybeSingle();
  if (rede.error || !rede.data) return "falha";
  return rede.data.fundo_troco_obrigatorio ? loja.data.fundo_troco_centavos : null;
}
