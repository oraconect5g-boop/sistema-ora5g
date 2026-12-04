import { clienteSupabaseServidor } from "../supabase/servidor";
import { lerItensDoFeed, senhaConfere, senhaDoPedido, type ItemDoFeed } from "./feeds";
import { enderecoDoSite } from "./medicao";
import { organizacaoDaLoja } from "./vitrine";

type ConfiguracaoDoFeed = { ligada: true; senha: string } | { ligada: false; situacao: "aguardando chave"; faltando: string[] };
const SEM_CACHE = { "cache-control": "private, no-store" };

/**
 * Serve um feed (INTEG-MG): sem a senha configurada, o endereço não existe ("aguardando chave", sem ir ao banco); sem a
 * senha certa no pedido, 401; com ela, a lista do banco no formato do destino.
 */
export async function servirFeed(pedido: Request, configuracao: ConfiguracaoDoFeed, montar: (itens: ItemDoFeed[], site: string) => string, tipo: string): Promise<Response> {
  if (!configuracao.ligada) return new Response("Feed desligado: aguardando chave.\n", { status: 404, headers: { "content-type": "text/plain; charset=utf-8", ...SEM_CACHE } });
  if (!senhaConfere(senhaDoPedido(pedido.headers.get("authorization")), configuracao.senha)) {
    return new Response("Autenticação necessária.\n", {
      status: 401, headers: { "content-type": "text/plain; charset=utf-8", "www-authenticate": 'Basic realm="Feed da loja Ora 5G", charset="UTF-8"', ...SEM_CACHE },
    });
  }
  const site = enderecoDoSite();
  const organizacao = organizacaoDaLoja();
  const supabase = site && organizacao ? await clienteSupabaseServidor() : null;
  if (!site || !organizacao || !supabase) return new Response("A loja online não está configurada.\n", { status: 503, headers: { "content-type": "text/plain; charset=utf-8", ...SEM_CACHE } });
  const { data, error } = await supabase.rpc("loja_feed_produtos", { p_organizacao: organizacao });
  if (error) {
    console.error("loja: falha ao montar o feed", { codigo: error.code ?? null });
    return new Response("O feed está fora do ar agora.\n", { status: 503, headers: { "content-type": "text/plain; charset=utf-8", "retry-after": "600", ...SEM_CACHE } });
  }
  return new Response(montar(lerItensDoFeed(data), site), { headers: { "content-type": tipo, ...SEM_CACHE } });
}
