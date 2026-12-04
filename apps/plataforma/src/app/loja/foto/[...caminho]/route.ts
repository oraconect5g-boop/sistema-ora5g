import { estaLigada as googleLigado } from "@ora5g/dominio/integracoes/google-merchant/descricao";
import { estaLigada as metaLigada } from "@ora5g/dominio/integracoes/meta-catalogo/descricao";

import { CAMINHO_DA_FOTO } from "../../../../lib/loja/feeds";
import { linksDasFotos } from "../../../../lib/loja/vitrine";
import { clienteSupabaseServidor } from "../../../../lib/supabase/servidor";

// A foto do produto num endereço que não muda, para os feeds (INTEG-MG; ADR-027): o Merchant Center e o catálogo da Meta
// baixam a imagem pelo link do feed, e o link assinado do armazenamento vence em 1 hora. Só existe com um dos feeds
// ligado; só serve a foto que o armazenamento já mostra ao visitante (a vigente, de produto do site), pelo mesmo link
// assinado da vitrine.
export const dynamic = "force-dynamic";

const NAO_ACHADA = () => new Response("Foto não encontrada.\n", { status: 404, headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" } });
const TIPOS = new Set(["image/jpeg", "image/png", "image/webp"]);

export async function GET(_pedido: Request, { params }: { params: Promise<{ caminho: string[] }> }) {
  const ler = (nome: string) => process.env[nome];
  if (!googleLigado(ler) && !metaLigada(ler)) return NAO_ACHADA();
  const caminho = (await params).caminho.join("/");
  if (!CAMINHO_DA_FOTO.test(caminho)) return NAO_ACHADA();
  const supabase = await clienteSupabaseServidor();
  const link = supabase ? (await linksDasFotos(supabase, [caminho])).get(caminho) : undefined;
  if (!link) return NAO_ACHADA();
  const resposta = await fetch(link).catch(() => null);
  const tipo = resposta?.headers.get("content-type")?.split(";")[0]?.trim() ?? "";
  if (!resposta?.ok || !resposta.body || !TIPOS.has(tipo)) return NAO_ACHADA();
  const tamanho = resposta.headers.get("content-length");
  return new Response(resposta.body, {
    headers: { "content-type": tipo, "cache-control": "public, max-age=86400", "x-content-type-options": "nosniff", ...(tamanho ? { "content-length": tamanho } : {}) },
  });
}
