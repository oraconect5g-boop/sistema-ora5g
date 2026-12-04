// A API de conversões da Meta (lotes ADAPT-a e INTEG-MG; ORA-META-005): o formato de cada evento, conferido contra a
// documentação oficial lida em 03/12/2026 (o cabeçalho de conversoes.ts), o envio com o transporte SIMULADO e a regra de
// que só sai o evento de quem consentiu, uma vez. Nenhum pedido vai à Meta. Eventos FICTÍCIOS (fixtures).
import { describe, expect, it } from "vitest";

import type { PedidoHttp, RespostaHttp, Transporte } from "../connect/transporte.ts";
import type { EventoDaFila } from "../medicao/fila.ts";
import { corpoParaAMeta, enviarAMeta, eventoParaAMeta, eventosQuePodemSair, externalId, VERSAO_DA_API_DA_META } from "./conversoes.ts";

const VISITANTE = "5e000000-0000-4000-8000-000000000001";
const PRODUTO = "00000000-0000-4000-9000-000000000020";
const VARIACAO = "00000000-0000-4000-9000-000000000030";
const PEDIDO = "4d000000-0000-4000-8000-000000000001";
const QUANDO = new Date("2026-12-03T20:00:00.000Z");
const evento = (n: number, extra: Partial<EventoDaFila> = {}): EventoDaFila => ({
  id: `5f000000-0000-4000-8000-${String(n).padStart(12, "0")}`, tipo: "carrinho", quando: QUANDO, url: `https://loja.exemplo.invalid/loja/${PRODUTO}`,
  visitante: VISITANTE, pedido: null, valorCentavos: 149_900,
  itens: [{ id: VARIACAO, grupo: PRODUTO, nome: "Galaxy A15", variacao: "Galaxy A15 128 GB Azul", marca: "Samsung", categoria: "Celulares", precoCentavos: 149_900, quantidade: 1 }],
  ip: "203.0.113.7", navegador: "Mozilla/5.0 (teste)", fbp: "fb.1.1764800000000.123456789", fbc: null, sessao: 1_764_800_000, consentiu: true, ...extra,
});
const CONFIG = { pixel: "123456789012345", token: "token-de-mentira-do-usuario-do-sistema", codigoDeTeste: null };

function transporteSimulado(respostas: RespostaHttp[]) {
  const pedidos: PedidoHttp[] = [];
  const transporte: Transporte = async (pedido) => {
    pedidos.push(pedido);
    return respostas.shift() ?? { tipo: "resposta", status: 200, corpo: { events_received: 1, messages: [], fbtrace_id: "traco" } };
  };
  return { transporte, pedidos };
}

describe("o evento no formato da Meta", () => {
  it("o carrinho: AddToCart, o horário em segundos, o event_id do banco, o site e os dados do navegador sem hash; o visitante com hash", () => {
    const r = eventoParaAMeta(evento(1));
    expect(r).toEqual({
      evento: {
        event_name: "AddToCart", event_time: 1_796_328_000, event_id: "5f000000-0000-4000-8000-000000000001",
        event_source_url: `https://loja.exemplo.invalid/loja/${PRODUTO}`, action_source: "website",
        user_data: {
          external_id: [externalId(VISITANTE)], client_user_agent: "Mozilla/5.0 (teste)", client_ip_address: "203.0.113.7", fbp: "fb.1.1764800000000.123456789",
        },
        custom_data: {
          currency: "BRL", value: 1499, content_type: "product", content_ids: [VARIACAO], contents: [{ id: VARIACAO, quantity: 1, item_price: 1499 }],
        },
      },
    });
    expect(externalId(VISITANTE)).toMatch(/^[0-9a-f]{64}$/);
    expect(externalId(VISITANTE)).not.toContain(VISITANTE);
    // Nada do que o visitante digitou ou que o identifique pelo nome vai junto.
    expect(JSON.stringify(r)).not.toMatch(/"(em|ph|fn|ln|ct|zp|db)"/);
  });

  it("a visita vai pelo produto (o grupo do catálogo); o início da compra leva o número de itens; a compra, o pedido", () => {
    const visita = eventoParaAMeta(evento(2, { tipo: "visita_produto", valorCentavos: 139_900, itens: [{ id: PRODUTO, grupo: null, nome: "Galaxy A15", variacao: null, marca: "Samsung", categoria: "Celulares", precoCentavos: 139_900, quantidade: 1 }] }));
    expect(visita).toMatchObject({ evento: { event_name: "ViewContent", custom_data: { content_type: "product_group", content_ids: [PRODUTO], value: 1399 } } });
    const itens = [evento(0).itens[0]!, { ...evento(0).itens[0]!, id: "00000000-0000-4000-9000-000000000031", precoCentavos: 7_900 }];
    const inicio = eventoParaAMeta(evento(3, { tipo: "inicio_compra", pedido: PEDIDO, valorCentavos: 157_800, itens }));
    expect(inicio).toMatchObject({ evento: { event_name: "InitiateCheckout", custom_data: { value: 1578, num_items: 2 } } });
    expect(JSON.stringify(inicio)).not.toContain("order_id");
    const compra = eventoParaAMeta(evento(4, { tipo: "compra", pedido: PEDIDO, valorCentavos: 157_800, itens, fbc: "fb.1.1764800000000.IwAR-abc" }));
    expect(compra).toMatchObject({ evento: { event_name: "Purchase", user_data: { fbc: "fb.1.1764800000000.IwAR-abc" }, custom_data: { currency: "BRL", value: 1578, order_id: PEDIDO } } });
  });

  it("sem o navegador, o evento do site não sai (a Meta exige o client_user_agent)", () => {
    expect(eventoParaAMeta(evento(5, { navegador: null }))).toEqual({ recusa: "sem o navegador do visitante (a Meta exige nos eventos do site)" });
  });

  it("o corpo: os eventos em data; o código de teste só quando configurado", () => {
    expect(corpoParaAMeta([{ a: 1 }], null)).toEqual({ data: [{ a: 1 }] });
    expect(corpoParaAMeta([{ a: 1 }], "TEST4321")).toEqual({ data: [{ a: 1 }], test_event_code: "TEST4321" });
  });
});

describe("o envio ao pixel (transporte simulado)", () => {
  it("um pedido para o pixel na versão lida, com o token no access_token; a resposta com events_received marca enviado", async () => {
    const { transporte, pedidos } = transporteSimulado([{ tipo: "resposta", status: 200, corpo: { events_received: 2, messages: [], fbtrace_id: "x" } }]);
    const r = await enviarAMeta(transporte, CONFIG, [evento(1), evento(2, { navegador: null })]);
    expect(pedidos).toHaveLength(1);
    expect(pedidos[0]).toMatchObject({ metodo: "POST", caminho: `/${VERSAO_DA_API_DA_META}/123456789012345/events?access_token=token-de-mentira-do-usuario-do-sistema` });
    expect((pedidos[0]?.corpo as { data: unknown[] }).data).toHaveLength(1);
    expect(r).toEqual([
      { id: evento(2).id, situacao: "recusado", motivo: "sem o navegador do visitante (a Meta exige nos eventos do site)" },
      { id: evento(1).id, situacao: "enviado" },
    ]);
  });

  it("o pedido recusado por um evento é refeito um a um: o que a Meta não aceitar fica recusado, o resto sai", async () => {
    const recusa: RespostaHttp = { tipo: "resposta", status: 400, corpo: { error: { message: "Invalid parameter (com dado do pedido)", type: "OAuthException", code: 100 } } };
    const { transporte, pedidos } = transporteSimulado([recusa, { tipo: "resposta", status: 200, corpo: { events_received: 1 } }, recusa]);
    const r = await enviarAMeta(transporte, CONFIG, [evento(1), evento(2)]);
    expect(pedidos.map((p) => (p.corpo as { data: unknown[] }).data.length)).toEqual([2, 1, 1]);
    expect(r).toEqual([
      { id: evento(1).id, situacao: "enviado" },
      { id: evento(2).id, situacao: "recusado", motivo: "a Meta respondeu 400 (erro 100 OAuthException)" },
    ]);
    // A mensagem da Meta (que pode repetir o que foi mandado) não vai para o motivo.
    expect(JSON.stringify(r)).not.toContain("com dado do pedido");
  });

  it("o token, a permissão, o limite, o erro da Meta e a rede voltam para a fila", async () => {
    for (const [resposta, motivo] of [
      [{ tipo: "resposta", status: 400, corpo: { error: { type: "OAuthException", code: 190 } } }, "a Meta respondeu 400 (erro 190 OAuthException)"],
      [{ tipo: "resposta", status: 403, corpo: { error: { code: 200 } } }, "a Meta respondeu 403 (erro 200)"],
      [{ tipo: "resposta", status: 429, corpo: null }, "a Meta respondeu 429"],
      [{ tipo: "resposta", status: 503, corpo: null }, "a Meta respondeu 503"],
      [{ tipo: "resposta", status: 200, corpo: { outra: "coisa" } }, "a Meta respondeu 200 fora do formato"],
      [{ tipo: "falha", enviada: false, motivo: "sem conexão com a Meta (ENOTFOUND)" }, "sem conexão com a Meta (ENOTFOUND)"],
    ] as [RespostaHttp, string][]) {
      const { transporte } = transporteSimulado([resposta]);
      expect(await enviarAMeta(transporte, CONFIG, [evento(1), evento(2)])).toEqual([
        { id: evento(1).id, situacao: "falha", motivo }, { id: evento(2).id, situacao: "falha", motivo },
      ]);
    }
  });

  it("com o código de teste configurado, ele vai no corpo", async () => {
    const { transporte, pedidos } = transporteSimulado([]);
    await enviarAMeta(transporte, { ...CONFIG, codigoDeTeste: "TEST4321" }, [evento(1)]);
    expect(pedidos[0]?.corpo).toMatchObject({ test_event_code: "TEST4321" });
  });
});

describe("só sai o evento com consentimento, uma vez (ADAPT-a)", () => {
  it("o sem consentimento e o repetido ficam de fora e são contados", () => {
    const r = eventosQuePodemSair([evento(1), evento(2, { consentiu: false }), evento(1), evento(3), evento(9)], new Set([evento(9).id]));
    expect(r.sair.map((e) => e.id)).toEqual([evento(1).id, evento(3).id]);
    expect(r.semConsentimento.map((e) => e.id)).toEqual([evento(2).id]);
    expect(r.repetidos).toBe(2);
  });
});
