// O nome das pessoas nas telas (achado 18 da bateria de testes de 06/12). A public.nomes_da_equipe devolve SÓ id e nome de
// quem a pessoa pode ver: o próprio nome, quem ela gere (dono e administrador) e, a quem vê as vendas da loja (o gerente),
// a equipe da loja do turno, com o dono e o administrador da rede. O perfil inteiro (e-mail, situação e último acesso)
// continua só para o próprio e para quem gere usuários (perfis_ler). Num banco ainda sem a função, o nome vem do perfil,
// como antes. Os ids vão em lotes: o pedido não cresce sem limite e cada resposta fica abaixo do teto de linhas da API.
import { idsEmLotes } from "../leitura-completa";
import type { obterSessao } from "./sessao";

type Cliente = Awaited<ReturnType<typeof obterSessao>>["supabase"];
export type NomeDaPessoa = { id: string; nome: string };
/** Como a resposta de uma leitura do Supabase: todos os nomes, ou o erro (nunca uma lista pela metade). */
export type NomesLidos = { data: NomeDaPessoa[]; error: null } | { data: null; error: { code: string } };

const FUNCAO_AUSENTE = new Set(["PGRST202", "42883"]);

/** id e nome de cada pessoa da lista que quem pede pode ver; quem ele não pode ver fica de fora (a tela diz o porquê). */
export async function nomesDaEquipe(supabase: Cliente, ids: readonly string[]): Promise<NomesLidos> {
  const data: NomeDaPessoa[] = [];
  for (const lote of idsEmLotes(ids)) {
    let r = await supabase.rpc("nomes_da_equipe", { p_pessoas: lote });
    if (r.error && FUNCAO_AUSENTE.has(r.error.code)) r = await supabase.from("perfis_usuario").select("id, nome").in("id", lote);
    if (r.error) return { data: null, error: r.error };
    if (!Array.isArray(r.data)) return { data: null, error: { code: "resposta_inesperada" } };
    data.push(...r.data);
  }
  return { data, error: null };
}
