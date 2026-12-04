// A fila dos avisos dos marketplaces no site (lote MKTPL-b, 03/12/2026; ORA-MKTPL-005; ADR-028). A rota pública do aviso
// (webhook) só confere e põe na fila: o canal desligado (sem as variáveis) responde 503 e não lê nada; o aviso passa
// pelo leitor do canal (a assinatura, o formato) e entra pela função pública marketplace_aviso_receber com o token da
// fila, que sai do segredo do canal. Sem a chave secreta do Supabase, sem decidir nada: o worker lê o pedido de novo no
// canal. Fora do proxy (sem login): quem chama é o canal. Nada do aviso vai para log.
import { headers } from "next/headers";

import { segredoDoCanal, tokenDaFilaDeAvisos, type CanalDeMarketplace, type Ler } from "@ora5g/dominio/marketplaces";

import { criarLimitador, enderecoDeQuemPede } from "../loja/reserva";
import { clienteSupabaseServidor } from "../supabase/servidor";
import type { Json } from "../supabase/tipos-banco";
import { respostaDaFila, respostaDaLeitura, TAMANHO_MAXIMO_DO_AVISO, type LeituraDoAviso, type RespostaAoCanal } from "./pela-api";

const SEM_CACHE = { "Cache-Control": "no-store" };
const responder = (r: RespostaAoCanal | { status: 503; corpo: { erro: string } }) => Response.json(r.corpo, { status: r.status, headers: SEM_CACHE });
// Muitos avisos seguidos do mesmo endereço: 429, e o canal manda de novo depois.
const limitar = criarLimitador(600, 60_000);

export async function receberAvisoDoCanal(
  canal: CanalDeMarketplace, requisicao: Request, ler: Ler, lerAviso: (bruto: string, cabecalhos: Headers) => LeituraDoAviso,
): Promise<Response> {
  const segredo = segredoDoCanal(canal, ler);
  if (!segredo) return responder({ status: 503, corpo: { erro: "aguardando_chave" } });
  if (!limitar(enderecoDeQuemPede(await headers()))) return responder({ status: 429, corpo: { erro: "limite" } });
  if (Number(requisicao.headers.get("content-length") ?? "0") > TAMANHO_MAXIMO_DO_AVISO) return responder({ status: 413, corpo: { erro: "grande" } });
  const bruto = await requisicao.text();
  if (bruto.length > TAMANHO_MAXIMO_DO_AVISO) return responder({ status: 413, corpo: { erro: "grande" } });
  const lido = lerAviso(bruto, requisicao.headers);
  if (lido.tipo !== "fila") return responder(respostaDaLeitura(lido));
  const supabase = await clienteSupabaseServidor();
  if (!supabase) return responder({ status: 503, corpo: { erro: "indisponivel" } });
  const { data, error } = await supabase.rpc("marketplace_aviso_receber", {
    p_canal: canal, p_token: tokenDaFilaDeAvisos(canal, segredo), p_aviso: lido.aviso as unknown as Json,
  });
  const r = respostaDaFila(data, error);
  if (r.status === 503) console.error(`aviso do marketplace (${canal}): o banco não guardou`, { codigo: error?.code ?? null });
  return responder(r);
}
