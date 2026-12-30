import type { obterSessao } from "../acesso/sessao";

type Sessao = Awaited<ReturnType<typeof obterSessao>>;
type Cliente = Sessao["supabase"];

/** A rede vem exclusivamente da unidade ativa da sessão, não de parâmetros da tela. */
export async function lerEscopoConnect(sessao: Sessao) {
  const { situacao, supabase } = sessao;
  const unidade = situacao.unidade_id;
  if (!situacao.usuario_ativo || !situacao.sessao_no_turno || typeof unidade !== "string" || !unidade) return null;
  const r = await supabase.from("unidades").select("id, organizacao_id, status").eq("id", unidade).eq("status", "ativa").limit(2);
  const u = r.data?.[0];
  if (r.error || r.data?.length !== 1 || u?.id !== unidade || u.status !== "ativa" || typeof u.organizacao_id !== "string" || !u.organizacao_id) return null;
  return { unidade, organizacao: u.organizacao_id };
}

/** Mesmo o Dono de duas redes vê a habilitação da rede do turno. */
export async function lerHabilitacoesDaNogle(supabase: Cliente, organizacao: string) {
  const r = await supabase.from("connect_habilitacoes").select("organizacao_id, tipo, habilitada, evidencia, alterado_em")
    .eq("organizacao_id", organizacao);
  if (r.error || !r.data || r.data.some(h => h.organizacao_id !== organizacao || typeof h.habilitada !== "boolean") ||
      new Set(r.data.map(h => h.tipo)).size !== r.data.length) return null;
  return r.data;
}
