// A API de conversões da Meta (lote ADAPT-a, a regra; lote INTEG-MG, 03/12/2026, o envio; ORA-META-005; ADR-020 e ADR-026).
// Os eventos do site (visita ao produto, carrinho, início de compra e compra) saem do servidor para o pixel da Ora, só de
// quem consentiu (o banco registra a decisão; nada sai sem ela), uma vez cada (o event_id é o identificador do evento no
// banco; o da compra é o do pedido). As credenciais vêm de um lugar só: packages/dominio/src/integracoes/meta-conversoes.
//
// Documentação oficial lida em 03/12/2026 (nada aqui é suposto):
// - o envio: https://developers.facebook.com/docs/marketing-api/conversions-api/using-the-api (POST
//   https://graph.facebook.com/{versão}/{PIXEL_ID}/events, o token no parâmetro access_token, o corpo com "data" (até 1.000
//   eventos) e o "test_event_code" opcional; o event_time até 7 dias antes, senão a Meta recusa o pedido inteiro; o evento
//   válido com event_id é aceito mesmo quando outro do pedido é recusado);
// - os parâmetros do evento: https://developers.facebook.com/docs/marketing-api/conversions-api/parameters/server-event
//   (event_name, event_time em segundos, user_data, custom_data, event_source_url, event_id, action_source "website"; o
//   event_source_url é obrigatório nos eventos do site);
// - os dados do cliente: https://developers.facebook.com/docs/marketing-api/conversions-api/parameters/customer-information-parameters
//   (external_id com hash recomendado; client_ip_address, client_user_agent, fbp e fbc sem hash; o client_user_agent é
//   obrigatório nos eventos do site). Aqui não vai e-mail, telefone, nome nem nada que o visitante digitou;
// - o fbp e o fbc gerados no servidor: https://developers.facebook.com/docs/marketing-api/conversions-api/parameters/fbp-and-fbc;
// - os dados do evento: https://developers.facebook.com/docs/marketing-api/conversions-api/parameters/custom-data (value e
//   currency, ISO 4217; contents com id, quantity e item_price; content_ids; content_type product ou product_group;
//   order_id; num_items só no InitiateCheckout);
// - a resposta: https://developers.facebook.com/docs/marketing-api/reference/ads-pixel/events/ (events_received, messages,
//   fbtrace_id; os erros 100 parâmetro inválido, 190 token inválido e 200 permissão);
// - a deduplicação com o pixel: https://developers.facebook.com/docs/marketing-api/conversions-api/deduplicate-pixel-and-server-events
//   (o mesmo event_id e o mesmo event_name em 48 horas: fica o primeiro);
// - a versão: https://developers.facebook.com/docs/graph-api/changelog (v27.0, de 04/11/2026, a mais nova na leitura).
import { createHash } from "node:crypto";

import type { Transporte } from "../connect/transporte.ts";
import { emReais, type EventoDaFila, type ResultadoDaMedicao, type TipoDoEvento } from "../medicao/fila.ts";

export { eventosQuePodemSair } from "../medicao/fila.ts";

export const ENDERECO_DA_META = "https://graph.facebook.com";
export const VERSAO_DA_API_DA_META = "v27.0";
/** Os eventos padrão da Meta para cada evento do site. */
export const EVENTOS_DA_META: Readonly<Record<TipoDoEvento, string>> = {
  visita_produto: "ViewContent", carrinho: "AddToCart", inicio_compra: "InitiateCheckout", compra: "Purchase",
};
/** Quantos eventos por pedido (a Meta aceita até 1.000). */
export const EVENTOS_POR_PEDIDO_DA_META = 100;

export type ConfiguracaoDaMeta = { pixel: string; token: string; codigoDeTeste: string | null };

/** O identificador do visitante com hash (SHA-256, em minúsculas), como a Meta recomenda para o external_id. */
export const externalId = (visitante: string): string => createHash("sha256").update(visitante.trim().toLowerCase(), "utf8").digest("hex");

/**
 * O evento no formato da Meta, ou o motivo para não mandar: sem o navegador (o client_user_agent é obrigatório nos eventos
 * do site), o evento não sai.
 */
export function eventoParaAMeta(e: EventoDaFila): { evento: Record<string, unknown> } | { recusa: string } {
  if (!e.navegador) return { recusa: "sem o navegador do visitante (a Meta exige nos eventos do site)" };
  const userData: Record<string, unknown> = { external_id: [externalId(e.visitante)], client_user_agent: e.navegador };
  if (e.ip) userData.client_ip_address = e.ip;
  if (e.fbp) userData.fbp = e.fbp;
  if (e.fbc) userData.fbc = e.fbc;
  // Na visita, o item é o produto (o grupo das variações no catálogo); no resto, a variação (o id do item no catálogo).
  const customData: Record<string, unknown> = {
    currency: "BRL",
    value: emReais(e.valorCentavos),
    content_type: e.tipo === "visita_produto" ? "product_group" : "product",
    content_ids: e.itens.map((i) => i.id),
    contents: e.itens.map((i) => ({ id: i.id, quantity: i.quantidade, item_price: emReais(i.precoCentavos) })),
  };
  if (e.tipo === "inicio_compra") customData.num_items = e.itens.reduce((soma, i) => soma + i.quantidade, 0);
  if (e.tipo === "compra" && e.pedido) customData.order_id = e.pedido;
  return {
    evento: {
      event_name: EVENTOS_DA_META[e.tipo],
      event_time: Math.floor(e.quando.getTime() / 1000),
      event_id: e.id,
      event_source_url: e.url,
      action_source: "website",
      user_data: userData,
      custom_data: customData,
    },
  };
}

/** O corpo do pedido: os eventos em "data" e, se o dono configurou, o código de teste do Gerenciador de Eventos. */
export function corpoParaAMeta(eventos: readonly Record<string, unknown>[], codigoDeTeste: string | null): Record<string, unknown> {
  return codigoDeTeste ? { data: eventos, test_event_code: codigoDeTeste } : { data: eventos };
}

// Erros que não dependem do evento: o token (190), a permissão (200) e os limites de uso (4, 17, 32, 613, 80004). O evento
// volta para a fila (até 5 tentativas), para sair quando o dono corrigir a conta.
const ERROS_DA_CONTA = new Set([4, 17, 32, 190, 200, 613, 80004]);

type Resposta = { tipo: "aceito" } | { tipo: "recusado"; motivo: string } | { tipo: "falha"; motivo: string };
function lerResposta(r: Awaited<ReturnType<Transporte>>): Resposta {
  if (r.tipo === "falha") return { tipo: "falha", motivo: r.motivo };
  const corpo = (typeof r.corpo === "object" && r.corpo !== null ? r.corpo : {}) as Record<string, unknown>;
  if (r.status >= 200 && r.status < 300) {
    return Number.isSafeInteger(corpo.events_received) ? { tipo: "aceito" } : { tipo: "falha", motivo: `a Meta respondeu ${r.status} fora do formato` };
  }
  const erro = (typeof corpo.error === "object" && corpo.error !== null ? corpo.error : {}) as Record<string, unknown>;
  const codigo = Number.isSafeInteger(erro.code) ? erro.code as number : null;
  // Só o código e o tipo do erro: a mensagem da Meta pode repetir o que foi mandado.
  const tipo = typeof erro.type === "string" && /^[A-Za-z]{1,60}$/.test(erro.type) ? ` ${erro.type}` : "";
  const motivo = `a Meta respondeu ${r.status}${codigo !== null ? ` (erro ${codigo}${tipo})` : ""}`;
  if (r.status === 429 || r.status >= 500 || (codigo !== null && ERROS_DA_CONTA.has(codigo))) return { tipo: "falha", motivo };
  return { tipo: "recusado", motivo };
}

/**
 * Manda os eventos (já filtrados pelo consentimento) ao pixel e diz o resultado de cada um. Um pedido recusado com mais de
 * um evento é refeito evento a evento, para achar o que a Meta não aceitou (a Meta descarta o repetido pelo event_id).
 */
export async function enviarAMeta(transporte: Transporte, config: ConfiguracaoDaMeta, eventos: readonly EventoDaFila[]): Promise<ResultadoDaMedicao[]> {
  const resultados: ResultadoDaMedicao[] = [];
  const prontos: { id: string; evento: Record<string, unknown> }[] = [];
  for (const e of eventos) {
    const r = eventoParaAMeta(e);
    if ("recusa" in r) resultados.push({ id: e.id, situacao: "recusado", motivo: r.recusa });
    else prontos.push({ id: e.id, evento: r.evento });
  }
  const caminho = `/${VERSAO_DA_API_DA_META}/${encodeURIComponent(config.pixel)}/events?access_token=${encodeURIComponent(config.token)}`;
  const mandar = async (lote: typeof prontos): Promise<void> => {
    const resposta = lerResposta(await transporte({ metodo: "POST", caminho, corpo: corpoParaAMeta(lote.map((p) => p.evento), config.codigoDeTeste) }));
    if (resposta.tipo === "recusado" && lote.length > 1) {
      for (const p of lote) await mandar([p]);
      return;
    }
    for (const p of lote) {
      resultados.push(resposta.tipo === "aceito" ? { id: p.id, situacao: "enviado" } : { id: p.id, situacao: resposta.tipo, motivo: resposta.motivo });
    }
  };
  for (let i = 0; i < prontos.length; i += EVENTOS_POR_PEDIDO_DA_META) await mandar(prontos.slice(i, i + EVENTOS_POR_PEDIDO_DA_META));
  return resultados;
}
