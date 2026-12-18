// O link do convite e da recuperação de senha com a sessão no fragmento do endereço (TEC-link: ORA-ORG-006). Com o modelo
// de e-mail padrão do Supabase (pendência 5.2 em docs/PENDENCIAS_DO_PROPRIETARIO.md), o link passa pelo Supabase e volta
// como /auth/confirmar#access_token=…&refresh_token=…&type=invite. O convite do worker (auth.admin.inviteUserByEmail) não
// tem PKCE, e o cliente do navegador (@supabase/ssr, sempre PKCE) recusa esse fragmento sozinho. O fragmento não vai ao
// servidor: a rota não acha token_hash nem code e manda para /entrar?erro=link, e o navegador leva o fragmento junto no
// redirecionamento. Na /entrar, o LinkDoEmail usa estas regras: só o convite e a recuperação; o fragmento sai do endereço
// na hora; a sessão nasce pelo cliente do navegador (setSession confere o token no Supabase Auth) e a pessoa vai definir a
// senha, como pela rota. O modelo com token_hash, que a rota confere no servidor, continua o recomendado.
// Nada do token vai para log, consulta, parâmetro do endereço ou servidor da Ora.

/** Para onde vai quem entrou pelo link: o mesmo destino da rota /auth/confirmar (definir a senha). */
export const DESTINO_DO_LINK = "/conta/senha";

export type SessaoDoLink = { access_token: string; refresh_token: string };

const TIPOS_DO_LINK = new Set(["invite", "recovery"]);
const JWT = /^[\w-]+\.[\w-]+\.[\w-]+$/;
const SEM_ESPACO = /^\S{1,2048}$/;

/** A sessão que o Supabase pôs no fragmento (#access_token=…&refresh_token=…&type=invite ou recovery); outra coisa é null. */
export function sessaoDoFragmento(fragmento: string): SessaoDoLink | null {
  if (!fragmento.startsWith("#") || fragmento.length > 16_384) return null;
  const campos = new URLSearchParams(fragmento.slice(1));
  const access_token = campos.get("access_token") ?? "";
  const refresh_token = campos.get("refresh_token") ?? "";
  if (!TIPOS_DO_LINK.has(campos.get("type") ?? "") || !JWT.test(access_token) || !SEM_ESPACO.test(refresh_token)) return null;
  return { access_token, refresh_token };
}

/**
 * Só no link do convite ou da recuperação: tira o fragmento do endereço (o caminho e a busca ficam; o ?erro=link mantém a
 * mensagem do link vencido se a sessão não valer) e devolve a sessão. Fora disso, o endereço fica como está.
 */
export function tirarSessaoDoEndereco(
  endereco: { hash: string; pathname: string; search: string },
  trocarEndereco: (semFragmento: string) => void,
): SessaoDoLink | null {
  const sessao = sessaoDoFragmento(endereco.hash);
  if (sessao) trocarEndereco(`${endereco.pathname}${endereco.search}`);
  return sessao;
}

type ClienteDoLink = { auth: { setSession: (sessao: SessaoDoLink) => PromiseLike<{ error: unknown }> } };

/**
 * Cria a sessão no navegador; o Supabase Auth confere o token antes de gravar. true: entrou. false: o link venceu, já foi
 * usado ou o Supabase não respondeu. O erro não é registrado em lugar nenhum.
 */
export async function abrirSessaoDoLink(sessao: SessaoDoLink, cliente: () => Promise<ClienteDoLink>): Promise<boolean> {
  try {
    const { error } = await (await cliente()).auth.setSession(sessao);
    return !error;
  } catch {
    return false;
  }
}
