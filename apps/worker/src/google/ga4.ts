// O Google Analytics 4 pelo Measurement Protocol (lote INTEG-MG, 03/12/2026; ADR-027): os mesmos eventos do site que vão à
// Meta (visita ao produto, carrinho, início de compra e compra), só de quem consentiu, do servidor para o fluxo de dados
// da web da Ora. As credenciais vêm de um lugar só: packages/dominio/src/integracoes/google-ga4.
//
// Documentação oficial lida em 03/12/2026 (nada aqui é suposto):
// - o envio: https://developers.google.com/analytics/devguides/collection/protocol/ga4/sending-events (POST
//   https://www.google-analytics.com/mp/collect; no fluxo da web, o measurement_id e o api_secret na URL e o client_id no
//   corpo; até 25 eventos por pedido; o corpo com menos de 130 kB; o evento até 72 horas para trás, com o timestamp_micros
//   do evento valendo antes do pedido; um session_id novo abre uma sessão);
// - a referência do protocolo: https://developers.google.com/analytics/devguides/collection/protocol/ga4/reference
//   (client_id obrigatório; timestamp_micros; consent com ad_user_data e ad_personalization, GRANTED ou DENIED; os nomes
//   reservados; o 2xx só diz que o pedido chegou, não que estava certo; sem 2xx, corrigir e não repetir igual);
// - os eventos do comércio: https://developers.google.com/analytics/devguides/collection/protocol/ga4/reference/events
//   (view_item, add_to_cart, begin_checkout e purchase com currency, value e items; transaction_id obrigatório na
//   purchase; em cada item, item_id ou item_name, e item_brand, item_category, item_variant, price e quantity);
// - o guia do codelab: https://codelabs.developers.google.com/codelabs/GA4_MP (POST /mp/collect?measurement_id=...&api_secret=...).
// Aqui não vai o endereço de internet nem o navegador (a localização e o aparelho não são mandados), nem nada que o
// visitante digitou. O client_id é o identificador aleatório do navegador na loja (o mesmo do consentimento).
import type { Transporte } from "../connect/transporte.ts";
import { emReais, type EventoDaFila, type ResultadoDaMedicao, type TipoDoEvento } from "../medicao/fila.ts";

export const ENDERECO_DO_GA4 = "https://www.google-analytics.com";
export const EVENTOS_DO_GA4: Readonly<Record<TipoDoEvento, string>> = {
  visita_produto: "view_item", carrinho: "add_to_cart", inicio_compra: "begin_checkout", compra: "purchase",
};
export const EVENTOS_POR_PEDIDO_DO_GA4 = 25;

export type ConfiguracaoDoGa4 = { medicao: string; segredo: string };

/** O evento no formato do GA4 (o nome e os parâmetros do comércio). */
export function eventoParaOGa4(e: EventoDaFila): Record<string, unknown> {
  const params: Record<string, unknown> = {
    currency: "BRL",
    value: emReais(e.valorCentavos),
    items: e.itens.map((i) => {
      const item: Record<string, unknown> = { item_id: i.id, item_name: i.nome, price: emReais(i.precoCentavos), quantity: i.quantidade };
      if (i.marca) item.item_brand = i.marca;
      if (i.categoria) item.item_category = i.categoria;
      if (i.variacao) item.item_variant = i.variacao;
      return item;
    }),
  };
  if (e.tipo === "compra" && e.pedido) params.transaction_id = e.pedido;
  if (e.sessao) params.session_id = String(e.sessao);
  return { name: EVENTOS_DO_GA4[e.tipo], params, timestamp_micros: e.quando.getTime() * 1000 };
}

/** O corpo de um pedido: um visitante (o client_id), o consentimento dado na loja e até 25 eventos dele. */
export function corpoParaOGa4(visitante: string, eventos: readonly EventoDaFila[]): Record<string, unknown> {
  return {
    client_id: visitante,
    // Só sai evento de quem disse sim na loja (o texto do aviso cobre medir e mostrar anúncios da Ora).
    consent: { ad_user_data: "GRANTED", ad_personalization: "GRANTED" },
    events: eventos.map(eventoParaOGa4),
  };
}

/** Manda os eventos (já filtrados pelo consentimento), um pedido por visitante e até 25 eventos por pedido. */
export async function enviarAoGa4(transporte: Transporte, config: ConfiguracaoDoGa4, eventos: readonly EventoDaFila[]): Promise<ResultadoDaMedicao[]> {
  const caminho = `/mp/collect?measurement_id=${encodeURIComponent(config.medicao)}&api_secret=${encodeURIComponent(config.segredo)}`;
  const porVisitante = new Map<string, EventoDaFila[]>();
  for (const e of eventos) porVisitante.set(e.visitante, [...(porVisitante.get(e.visitante) ?? []), e]);
  const resultados: ResultadoDaMedicao[] = [];
  for (const [visitante, dele] of porVisitante) {
    for (let i = 0; i < dele.length; i += EVENTOS_POR_PEDIDO_DO_GA4) {
      const lote = dele.slice(i, i + EVENTOS_POR_PEDIDO_DO_GA4);
      const r = await transporte({ metodo: "POST", caminho, corpo: corpoParaOGa4(visitante, lote) });
      // O 2xx diz que chegou. Sem 2xx: o 429 e o 5xx voltam para a fila; o resto não se repete igual.
      const resultado: Omit<ResultadoDaMedicao, "id"> = r.tipo === "falha" ? { situacao: "falha", motivo: r.motivo }
        : r.status >= 200 && r.status < 300 ? { situacao: "enviado" }
          : r.status === 429 || r.status >= 500 ? { situacao: "falha", motivo: `o Google respondeu ${r.status}` }
            : { situacao: "recusado", motivo: `o Google respondeu ${r.status}` };
      for (const e of lote) resultados.push({ id: e.id, ...resultado });
    }
  }
  return resultados;
}
