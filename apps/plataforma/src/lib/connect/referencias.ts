// AUD-f (auditoria de e7f55b2), item 3: as listas oficiais da Nogle (os planos, as cidades, os DDDs, as operadoras) lidas
// por rede e tipo, em páginas de até 500, avançando pelo que veio, e em ordem estável (o nome, depois o código). Antes, todas
// vinham numa leitura só, com limite de 3.000 que a API corta em 1.000: com muitas cidades, um plano ou um DDD válido podia
// ficar de fora da tela sem aviso. A leitura que falha é falha (a tela não mostra uma lista pela metade como se fosse inteira).
import type { obterSessao } from "../acesso/sessao";
import { lerEmPaginas } from "../leitura-completa";

type Cliente = Awaited<ReturnType<typeof obterSessao>>["supabase"];
export type ReferenciaDaNogle = { tipo: string; codigo: string; nome: string; uf: string | null; valor_centavos: number | null };

/** Teto explícito: exceder o limite ou falhar em qualquer página invalida a leitura. */
const MAXIMO_POR_TIPO = 20_000;

async function umTipo(supabase: Cliente, organizacao: string, tipo: string): Promise<ReferenciaDaNogle[] | null> {
  const r = await lerEmPaginas(async (de, ate) => {
    const pagina = await supabase.from("connect_referencias").select("organizacao_id, tipo, codigo, nome, uf, valor_centavos")
      .eq("organizacao_id", organizacao).eq("tipo", tipo).eq("ativo", true)
      .order("nome").order("codigo").range(de, ate);
    return pagina.data === null && !pagina.error ? { data: null, error: { code: "resposta_sem_dados" } } : pagina;
  }, MAXIMO_POR_TIPO);
  if (!r.ok || r.mais || r.linhas.some(x => x.organizacao_id !== organizacao || x.tipo !== tipo ||
    typeof x.codigo !== "string" || !x.codigo || typeof x.nome !== "string") ||
    new Set(r.linhas.map(x => x.codigo)).size !== r.linhas.length) return null;
  return r.linhas.map(({ tipo, codigo, nome, uf, valor_centavos }) => ({ tipo, codigo, nome, uf, valor_centavos }));
}

/** As listas completas de cada tipo da organização da loja do turno, ou null se qualquer leitura falhar. */
export async function lerReferenciasDaNogle<T extends string>(supabase: Cliente, organizacao: string, tipos: readonly T[]): Promise<Record<T, ReferenciaDaNogle[]> | null> {
  if (!organizacao) return null;
  const listas = await Promise.all(tipos.map(t => umTipo(supabase, organizacao, t)));
  if (listas.some(l => l === null)) return null;
  return Object.fromEntries(tipos.map((t, i) => [t, listas[i] ?? []])) as Record<T, ReferenciaDaNogle[]>;
}
