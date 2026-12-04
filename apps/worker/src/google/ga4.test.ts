// O Google Analytics 4 pelo Measurement Protocol (lote INTEG-MG): o formato de cada evento, conferido contra a
// documentação oficial lida em 03/12/2026 (o cabeçalho de ga4.ts), e o envio com o transporte SIMULADO. Nenhum pedido vai
// ao Google. Eventos FICTÍCIOS (fixtures).
import { describe, expect, it } from "vitest";

import type { PedidoHttp, RespostaHttp, Transporte } from "../connect/transporte.ts";
import type { EventoDaFila } from "../medicao/fila.ts";
import { corpoParaOGa4, enviarAoGa4, eventoParaOGa4 } from "./ga4.ts";

const PRODUTO = "00000000-0000-4000-9000-000000000020";
const VARIACAO = "00000000-0000-4000-9000-000000000030";
const PEDIDO = "4d000000-0000-4000-8000-000000000001";
const visitante = (n: number) => `5e000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const evento = (n: number, extra: Partial<EventoDaFila> = {}): EventoDaFila => ({
  id: `5f000000-0000-4000-8000-${String(n).padStart(12, "0")}`, tipo: "carrinho", quando: new Date("2026-12-03T20:00:00.000Z"),
  url: `https://loja.exemplo.invalid/loja/${PRODUTO}`, visitante: visitante(1), pedido: null, valorCentavos: 149_900,
  itens: [{ id: VARIACAO, grupo: PRODUTO, nome: "Galaxy A15", variacao: "Galaxy A15 128 GB Azul", marca: "Samsung", categoria: "Celulares", precoCentavos: 149_900, quantidade: 1 }],
  ip: "203.0.113.7", navegador: "Mozilla/5.0 (teste)", fbp: null, fbc: null, sessao: 1_764_800_000, consentiu: true, ...extra,
});
const CONFIG = { medicao: "G-ABC123XYZ", segredo: "segredo-de-mentira" };

function transporteSimulado(respostas: RespostaHttp[]) {
  const pedidos: PedidoHttp[] = [];
  const transporte: Transporte = async (pedido) => {
    pedidos.push(pedido);
    return respostas.shift() ?? { tipo: "resposta", status: 204, corpo: null };
  };
  return { transporte, pedidos };
}

describe("o evento no formato do GA4", () => {
  it("o carrinho: add_to_cart com a moeda, o valor e os itens; o horário do evento em microssegundos; a sessão", () => {
    expect(eventoParaOGa4(evento(1))).toEqual({
      name: "add_to_cart",
      params: {
        currency: "BRL", value: 1499, session_id: "1764800000",
        items: [{ item_id: VARIACAO, item_name: "Galaxy A15", price: 1499, quantity: 1, item_brand: "Samsung", item_category: "Celulares", item_variant: "Galaxy A15 128 GB Azul" }],
      },
      timestamp_micros: 1_796_328_000_000_000,
    });
  });

  it("os quatro eventos do comércio; a compra leva o transaction_id (o pedido); o que falta não vai vazio", () => {
    expect(eventoParaOGa4(evento(2, { tipo: "visita_produto" })).name).toBe("view_item");
    expect(eventoParaOGa4(evento(3, { tipo: "inicio_compra", pedido: PEDIDO })).name).toBe("begin_checkout");
    expect(eventoParaOGa4(evento(3, { tipo: "inicio_compra", pedido: PEDIDO })).params).not.toHaveProperty("transaction_id");
    const compra = eventoParaOGa4(evento(4, { tipo: "compra", pedido: PEDIDO, sessao: null, itens: [{ ...evento(0).itens[0]!, marca: null, variacao: null }] }));
    expect(compra).toMatchObject({ name: "purchase", params: { transaction_id: PEDIDO, currency: "BRL", value: 1499 } });
    expect(compra.params).not.toHaveProperty("session_id");
    expect((compra.params as { items: object[] }).items[0]).toEqual({ item_id: VARIACAO, item_name: "Galaxy A15", price: 1499, quantity: 1, item_category: "Celulares" });
  });

  it("o corpo: o client_id do visitante, o consentimento dado na loja e os eventos; sem endereço de internet nem navegador", () => {
    const corpo = corpoParaOGa4(visitante(1), [evento(1)]);
    expect(corpo).toMatchObject({ client_id: visitante(1), consent: { ad_user_data: "GRANTED", ad_personalization: "GRANTED" } });
    expect(JSON.stringify(corpo)).not.toMatch(/203\.0\.113\.7|Mozilla/);
  });
});

describe("o envio ao GA4 (transporte simulado)", () => {
  it("um pedido por visitante, até 25 eventos por pedido, com o measurement_id e o api_secret na URL", async () => {
    const { transporte, pedidos } = transporteSimulado([]);
    const eventos = [...Array.from({ length: 26 }, (_, i) => evento(i + 1)), evento(99, { visitante: visitante(2) })];
    const r = await enviarAoGa4(transporte, CONFIG, eventos);
    expect(pedidos.map((p) => [(p.corpo as { client_id: string }).client_id, (p.corpo as { events: unknown[] }).events.length])).toEqual([
      [visitante(1), 25], [visitante(1), 1], [visitante(2), 1],
    ]);
    expect(pedidos[0]).toMatchObject({ metodo: "POST", caminho: "/mp/collect?measurement_id=G-ABC123XYZ&api_secret=segredo-de-mentira" });
    expect(r).toHaveLength(27);
    expect(r.every((x) => x.situacao === "enviado")).toBe(true);
  });

  it("sem 2xx: o 4xx não se repete igual; o 429, o 5xx e a rede voltam para a fila", async () => {
    for (const [resposta, esperado] of [
      [{ tipo: "resposta", status: 400, corpo: null }, { situacao: "recusado", motivo: "o Google respondeu 400" }],
      [{ tipo: "resposta", status: 429, corpo: null }, { situacao: "falha", motivo: "o Google respondeu 429" }],
      [{ tipo: "resposta", status: 500, corpo: null }, { situacao: "falha", motivo: "o Google respondeu 500" }],
      [{ tipo: "falha", enviada: true, motivo: "sem resposta do Google depois do envio" }, { situacao: "falha", motivo: "sem resposta do Google depois do envio" }],
    ] as [RespostaHttp, object][]) {
      const { transporte } = transporteSimulado([resposta]);
      expect(await enviarAoGa4(transporte, CONFIG, [evento(1)])).toEqual([{ id: evento(1).id, ...esperado }]);
    }
  });
});
