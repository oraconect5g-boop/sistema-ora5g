// O aviso da PicPay (webhook) da cobrança online (03/12/2026). O site não guarda segredo nem decide nada: repassa ao banco
// (public.picpay_aviso_receber, com a chave pública) o token do cabeçalho Authorization e só os campos mínimos. O banco
// confere o token pela impressão digital (o token fica só no worker) e guarda o aviso uma vez só. A resposta 200 sai só
// depois de guardar; o aviso nunca confirma o pagamento: o worker consulta a PicPay. Fora do proxy (sem login): quem chama
// é a PicPay. O endereço que se cadastra no painel ("URL de notificação"): https://<domínio>/api/pagamentos/picpay.
import { headers } from "next/headers";

import { criarLimitador, enderecoDeQuemPede } from "../../../../lib/loja/reserva";
import { respostaDoAviso } from "../../../../lib/pagamentos/aviso-da-asaas";
import { avisoDaPicPay, TAMANHO_MAXIMO_DO_AVISO_DA_PICPAY, tokenDoAvisoDaPicPay } from "../../../../lib/pagamentos/aviso-da-picpay";
import { clienteSupabaseServidor } from "../../../../lib/supabase/servidor";

export const dynamic = "force-dynamic";

const SEM_CACHE = { "Cache-Control": "no-store" };
const responder = (status: number, corpo: unknown) => Response.json(corpo, { status, headers: SEM_CACHE });
// Muitos pedidos seguidos do mesmo endereço: 429 (a conferência do worker acha o pagamento mesmo sem o aviso).
const limitar = criarLimitador(300, 60_000);

export async function POST(requisicao: Request) {
  const token = tokenDoAvisoDaPicPay(requisicao.headers.get("authorization"));
  if (!token) return responder(401, { erro: "token" });
  if (!limitar(enderecoDeQuemPede(await headers()))) return responder(429, { erro: "limite" });
  if (Number(requisicao.headers.get("content-length") ?? "0") > TAMANHO_MAXIMO_DO_AVISO_DA_PICPAY) return responder(413, { erro: "grande" });
  const bruto = await requisicao.text();
  if (bruto.length > TAMANHO_MAXIMO_DO_AVISO_DA_PICPAY) return responder(413, { erro: "grande" });
  let corpo: unknown;
  try {
    corpo = JSON.parse(bruto);
  } catch {
    return responder(400, { erro: "aviso" });
  }
  const aviso = avisoDaPicPay(corpo);
  if (!aviso) return responder(400, { erro: "aviso" });
  const supabase = await clienteSupabaseServidor();
  if (!supabase) return responder(503, { erro: "indisponivel" });
  const { data, error } = await supabase.rpc("picpay_aviso_receber", { p_token: token, p_aviso: aviso });
  const r = respostaDoAviso(data, error);
  if (r.status === 503) console.error("aviso da PicPay: o banco não guardou", { codigo: error?.code ?? null });
  else if (r.status !== 200) console.warn("aviso da PicPay recusado", { status: r.status });
  return responder(r.status, r.corpo);
}
