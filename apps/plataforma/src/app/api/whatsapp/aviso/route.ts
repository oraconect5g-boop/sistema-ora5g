// O aviso da Meta (webhook do WhatsApp oficial, lote WHATS-b; ORA-WHATS-001). Rota pública (quem chama é a Meta), fora
// do proxy de sessão. O site não guarda segredo do banco nem decide nada: confere a assinatura X-Hub-Signature-256 com
// o segredo do app e repassa o corpo, como veio, ao banco (public.whatsapp_aviso_receber, como anônimo) com o segredo
// derivado; o banco guarda uma vez só e o worker lê depois. A resposta 200 sai só depois de guardar. Sem as chaves, a
// rota fica desligada (503) e nada é guardado. Nada daqui vai para o log além do código do erro.
import { headers } from "next/headers";

import { criarLimitador, enderecoDeQuemPede } from "../../../../lib/loja/reserva";
import { clienteSupabaseServidor } from "../../../../lib/supabase/servidor";
import {
  assinaturaConfere, chavesDoAviso, corpoDoAviso, desafioDaVerificacao, respostaDoAviso, segredoDoAviso, TAMANHO_MAXIMO_DO_AVISO,
} from "../../../../lib/whatsapp/aviso";

export const dynamic = "force-dynamic";

const SEM_CACHE = { "Cache-Control": "no-store" };
const responder = (status: number, corpo: unknown) => Response.json(corpo, { status, headers: SEM_CACHE });
// Muitos pedidos seguidos do mesmo endereço: 429, e a Meta manda de novo depois (as situações das mensagens vêm em lote).
const limitar = criarLimitador(1_200, 60_000);
const chaves = () => chavesDoAviso((nome) => process.env[nome]);

// A verificação do endereço, quando o Dono o cadastra no painel da Meta.
export async function GET(requisicao: Request) {
  const c = chaves();
  if (!c) return responder(503, { erro: "desligado" });
  if (!limitar(enderecoDeQuemPede(await headers()))) return responder(429, { erro: "limite" });
  const desafio = desafioDaVerificacao(new URL(requisicao.url).searchParams, c.tokenDaVerificacao);
  if (desafio === null) return responder(403, { erro: "verificacao" });
  return new Response(desafio, { status: 200, headers: { ...SEM_CACHE, "Content-Type": "text/plain; charset=utf-8", "X-Content-Type-Options": "nosniff" } });
}

export async function POST(requisicao: Request) {
  const c = chaves();
  if (!c) return responder(503, { erro: "desligado" });
  if (!limitar(enderecoDeQuemPede(await headers()))) return responder(429, { erro: "limite" });
  if (Number(requisicao.headers.get("content-length") ?? "0") > TAMANHO_MAXIMO_DO_AVISO) return responder(413, { erro: "grande" });
  const bytes = new Uint8Array(await requisicao.arrayBuffer());
  if (bytes.byteLength > TAMANHO_MAXIMO_DO_AVISO) return responder(413, { erro: "grande" });
  const assinatura = requisicao.headers.get("x-hub-signature-256");
  if (!assinaturaConfere(bytes, assinatura, c.segredoDoApp)) return responder(401, { erro: "assinatura" });
  const corpo = corpoDoAviso(bytes);
  if (corpo === null) return responder(400, { erro: "aviso" });
  const supabase = await clienteSupabaseServidor();
  if (!supabase) return responder(503, { erro: "indisponivel" });
  const { data, error } = await supabase.rpc("whatsapp_aviso_receber", { p_token: segredoDoAviso(c.segredoDoApp), p_corpo: corpo, p_assinatura: assinatura ?? "" });
  const r = respostaDoAviso(data, error);
  if (r.status === 503) console.error("aviso do WhatsApp: o banco não guardou", { codigo: error?.code ?? null });
  else if (r.status !== 200) console.warn("aviso do WhatsApp recusado", { status: r.status });
  return responder(r.status, r.corpo);
}
