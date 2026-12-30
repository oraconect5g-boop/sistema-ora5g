// T3f (ORA-CAT-004, 15/12/2026): o preço de venda da Ora na ativação. A lista de planos é a da Nogle (connect_referencias, com o
// valor de face, que só o worker grava); o preço que a loja cobra no caixa é o do serviço "Ativação Ora Connect" do plano, a
// variação ATV-<código do plano> que connect_worker_planos_no_caixa cria pelo valor de face. O dono muda esse preço na tela
// de preços (a rede inteira ou uma loja), com histórico e auditoria, e o worker não o apaga mais (migration
// 20261218101632_preco_da_ora_na_ativacao). O Vender já cobra pelo preço vigente; aqui ele só é lido para mostrar.
import type { obterSessao } from "../acesso/sessao";
import { centavosDoBanco } from "../dinheiro";
import { lerEmPaginas } from "../leitura-completa";

type Cliente = Awaited<ReturnType<typeof obterSessao>>["supabase"];

export const modalidadesConnect = {
  mensal: { nome: "Mensal recorrente", condicao: "Pix Automático Asaas: mensalidade por prazo indeterminado, sem fidelidade, com autorização expressa do cliente para cobranças mensais e possibilidade de cancelar a recorrência." },
  anual_avista: { nome: "Anual à vista", condicao: "Conferir o preço anual integral contratado e a vigência para pagamento único. Esta modalidade encerra ao fim do prazo e não inclui renovação automática." },
  anual_renovavel: { nome: "Anual com renovação", condicao: "Conferir o preço anual contratado, a data da renovação, a conta recebedora e a autorização expressa do cliente para um novo débito anual." },
} as const;

const PREFIXO = "ATV-";
/** public.precos_vigentes lê no máximo 40 variações por vez. */
const POR_LEITURA = 40;

/** O serviço de ativação de um plano no caixa: a variação (para a tela de preços) e o preço que vale nesta loja (null: sem preço). */
export type AtivacaoNoCaixa = { variante: string; preco_centavos: number | null };

/**
 * Por código do plano, o serviço de ativação no caixa e o preço da Ora que vale nesta loja (a mesma regra do Vender:
 * campanha, depois o preço da loja, depois o da rede). Null se alguma leitura falhou: a tela não mostra o valor da Nogle como
 * se fosse o preço da Ora.
 */
export async function lerPrecosDaOra(supabase: Cliente, unidade: string, organizacao: string): Promise<Map<string, AtivacaoNoCaixa> | null> {
  if (!unidade || !organizacao) return null;
  const variantes = await lerEmPaginas(async (de, ate) => {
    const r = await supabase.from("variantes").select("id, sku, organizacao_id, produtos!inner(tipo, ativo)")
      .eq("organizacao_id", organizacao).like("sku", `${PREFIXO}%`).eq("ativa", true)
      .eq("produtos.tipo", "ativacao").eq("produtos.ativo", true).order("sku").order("id").range(de, ate);
    return r.data === null && !r.error ? { data: null, error: { code: "resposta_sem_dados" } } : r;
  }, 5_000);
  if (!variantes.ok || variantes.mais) return null;
  const servicos = variantes.linhas;
  if (servicos.some(v => v.organizacao_id !== organizacao || typeof v.id !== "string" || !v.id ||
      typeof v.sku !== "string" || !v.sku.startsWith(PREFIXO) || v.sku.length <= PREFIXO.length ||
      v.produtos?.tipo !== "ativacao" || v.produtos.ativo !== true) ||
      new Set(servicos.map(v => v.id)).size !== servicos.length ||
      new Set(servicos.map(v => v.sku)).size !== servicos.length) return null;
  const vigente = new Map<string, number>();
  // Lotes sequenciais: número de conexões limitado mesmo com catálogo grande; uma falha invalida o conjunto.
  for (let i = 0; i < servicos.length; i += POR_LEITURA) {
    const lote = servicos.slice(i, i + POR_LEITURA).map(v => v.id);
    const r = await supabase.rpc("precos_vigentes", { p_variantes: lote, p_unidade: unidade });
    if (r.error || !r.data) return null;
    for (const p of r.data) {
      if (!lote.includes(p.variante_id) || vigente.has(p.variante_id)) return null;
      try { vigente.set(p.variante_id, centavosDoBanco(p.preco_centavos)); }
      catch { return null; }
    }
  }
  return new Map(servicos.map(v => [v.sku.slice(PREFIXO.length), { variante: v.id, preco_centavos: vigente.get(v.id) ?? null }]));
}

/** Uma cotação de recarga identifica o plano comercial na rede da loja. O valor do SKU REC é o preço avulso de balcão. */
export async function conferirPrecoDoPlano(supabase: Cliente, unidade: string, codigo: string) {
  const local = await supabase.from("unidades").select("organizacao_id").eq("id", unidade).limit(1);
  const org = local.data?.[0]?.organizacao_id;
  if (local.error || !org) return { estado: "indisponivel" } as const;
  const [lista, servicos] = await Promise.all([
    supabase.from("connect_referencias").select("nome").eq("organizacao_id", org).eq("tipo", "plano")
      .eq("codigo", codigo).eq("ativo", true).limit(2),
    supabase.from("variantes").select("id, produtos!inner(tipo, ativo)").eq("organizacao_id", org)
      .eq("sku", "REC-" + codigo).eq("ativa", true).eq("produtos.tipo", "recarga").eq("produtos.ativo", true).limit(2),
  ]);
  if (lista.error || servicos.error) return { estado: "indisponivel" } as const;
  const plano = lista.data?.[0];
  if (!plano || lista.data.length !== 1) return { estado: "sem_plano" } as const;
  const servico = servicos.data?.[0];
  if (!servico || servicos.data.length !== 1) return { estado: "sem_preco", nome: plano.nome } as const;
  const leitura = await supabase.rpc("precos_vigentes", {p_variantes: [servico.id], p_unidade: unidade});
  if (leitura.error) return { estado: "indisponivel" } as const;
  const cotacoes = (leitura.data ?? []).filter(p => p.variante_id === servico.id);
  if (cotacoes.length !== 1) return { estado: "sem_preco", nome: plano.nome } as const;
  const preco = centavosDoBanco(cotacoes[0]!.preco_centavos);
  return preco > 0 ? { estado: "cotado", nome: plano.nome, preco } as const : { estado: "sem_preco", nome: plano.nome } as const;
}
