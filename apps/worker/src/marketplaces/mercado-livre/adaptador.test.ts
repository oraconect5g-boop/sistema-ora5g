// Testes de contrato do adaptador do Mercado Livre (lote MKTPL-b): o que vai ao canal (método, endereço, cabeçalho e
// corpo) e o que se lê da resposta, contra as fixtures montadas dos exemplos da documentação oficial (fixtures.ts, com a
// URL e a data). Nenhuma chamada de verdade: o transporte é de mentira e guarda os pedidos.
import { describe, expect, it } from "vitest";

import { conferirPedido, type ContaParaChamar } from "../adaptadores.ts";
import type { PedidoAoCanal, RespostaDoCanal } from "../http.ts";
import {
  criarAdaptadorDoMercadoLivre, linkDeAutorizacaoDoMercadoLivre, OPERACOES_DO_MERCADO_LIVRE, pedidoDoAvisoDoMercadoLivre, pedidoDoMercadoLivre,
} from "./adaptador.ts";
import { AVISO_DO_EXEMPLO, BUSCA_DO_EXEMPLO, PEDIDO_DO_EXEMPLO, TOKEN_DO_EXEMPLO } from "./fixtures.ts";

const CONFIG = { appId: "1234567890123456", segredo: "segredo-ficticio-do-app-0001", retorno: "https://ora5g.com.br/api/marketplaces/mercadolivre/retorno" };
const AGORA = new Date("2026-12-03T15:00:00.000Z");
const CONTA: ContaParaChamar = { contaExterna: "207035636", cifraDaLoja: null, acesso: TOKEN_DO_EXEMPLO.access_token };

function transporteDeMentira(respostas: RespostaDoCanal[]) {
  const pedidos: PedidoAoCanal[] = [];
  const transporte = async (p: PedidoAoCanal) => {
    pedidos.push(p);
    return respostas.shift() ?? { tipo: "falha" as const, enviada: false, motivo: "sem_resposta_de_mentira" };
  };
  return { pedidos, transporte };
}
const ok = (corpo: unknown, status = 200): RespostaDoCanal => ({ tipo: "resposta", status, corpo });
const campos = (p: PedidoAoCanal | undefined) => Object.fromEntries(new URLSearchParams(p?.corpo?.texto ?? ""));

describe("o adaptador do Mercado Livre (MKTPL-b)", () => {
  it("o link de autorização tem o PKCE S256 e o state, no domínio do Brasil", () => {
    const link = new URL(linkDeAutorizacaoDoMercadoLivre(CONFIG, "estado-123", "desafio-456"));
    expect(link.origin + link.pathname).toBe("https://auth.mercadolivre.com.br/authorization");
    expect(Object.fromEntries(link.searchParams)).toEqual({
      response_type: "code", client_id: CONFIG.appId, redirect_uri: CONFIG.retorno, state: "estado-123", code_challenge: "desafio-456", code_challenge_method: "S256",
    });
  });

  it("troca o código pelos tokens com o formulário da documentação e lê a conta pelo user_id", async () => {
    const { pedidos, transporte } = transporteDeMentira([ok(TOKEN_DO_EXEMPLO)]);
    const r = await criarAdaptadorDoMercadoLivre(CONFIG, transporte, () => AGORA).trocarCodigo({ codigo: "TG-codigo", verificador: "v".repeat(43), contaInformada: null });
    expect(pedidos[0]).toMatchObject({ metodo: "POST", url: "https://api.mercadolibre.com/oauth/token", corpo: { tipo: "formulario" } });
    expect(campos(pedidos[0])).toEqual({
      grant_type: "authorization_code", client_id: CONFIG.appId, client_secret: CONFIG.segredo, code: "TG-codigo", redirect_uri: CONFIG.retorno, code_verifier: "v".repeat(43),
    });
    expect(r).toEqual({ tipo: "conectada", contas: [{ contaExterna: "207035636", nome: null, cifraDaLoja: null, tokens: {
      acesso: TOKEN_DO_EXEMPLO.access_token, renovacao: TOKEN_DO_EXEMPLO.refresh_token, acessoVenceEm: "2026-12-03T21:00:00.000Z", renovacaoVenceEm: null,
    } }] });
  });

  it("o código recusado, a resposta sem refresh_token e a falha de conexão viram falhas sem dado do canal", async () => {
    const adaptador = (r: RespostaDoCanal) => criarAdaptadorDoMercadoLivre(CONFIG, transporteDeMentira([r]).transporte, () => AGORA);
    const troca = { codigo: "TG-x", verificador: null, contaInformada: null };
    expect(await adaptador(ok({ error: "invalid_grant" }, 400)).trocarCodigo(troca)).toEqual({ tipo: "falha", motivo: "mercado_livre_codigo_recusado", repetir: false, reautorizar: false });
    expect(await adaptador(ok({ ...TOKEN_DO_EXEMPLO, refresh_token: undefined })).trocarCodigo(troca)).toEqual({ tipo: "falha", motivo: "mercado_livre_sem_token_de_renovacao", repetir: false });
    expect(await adaptador(ok({ ...TOKEN_DO_EXEMPLO, expires_in: "21600" })).trocarCodigo(troca)).toMatchObject({ motivo: "mercado_livre_resposta_fora_do_formato" });
    expect(await adaptador({ tipo: "falha", enviada: false, motivo: "sem_conexao_com_o_mercado_livre" }).trocarCodigo(troca))
      .toEqual({ tipo: "falha", motivo: "sem_conexao_com_o_mercado_livre", repetir: true });
  });

  it("renova com o refresh_token (o novo é o que vale); o recusado pede para conectar de novo", async () => {
    const novo = { ...TOKEN_DO_EXEMPLO, access_token: `${TOKEN_DO_EXEMPLO.access_token}-2`, refresh_token: `${TOKEN_DO_EXEMPLO.refresh_token}-2` };
    const { pedidos, transporte } = transporteDeMentira([ok(novo), ok({ error: "invalid_grant" }, 400)]);
    const ml = criarAdaptadorDoMercadoLivre(CONFIG, transporte, () => AGORA);
    expect(await ml.renovar({ contaExterna: "207035636", renovacao: TOKEN_DO_EXEMPLO.refresh_token })).toMatchObject({ tipo: "renovada", tokens: { renovacao: novo.refresh_token } });
    expect(campos(pedidos[0])).toEqual({ grant_type: "refresh_token", client_id: CONFIG.appId, client_secret: CONFIG.segredo, refresh_token: TOKEN_DO_EXEMPLO.refresh_token });
    expect(await ml.renovar({ contaExterna: "207035636", renovacao: "TG-velho" })).toEqual({ tipo: "falha", motivo: "mercado_livre_renovacao_recusada", repetir: false, reautorizar: true });
  });

  it("o aviso só aponta o pedido no tópico orders_v2 (o resto é ignorado)", () => {
    expect(pedidoDoAvisoDoMercadoLivre({ topico: AVISO_DO_EXEMPLO.topic, recurso: AVISO_DO_EXEMPLO.resource })).toBe("2195160686");
    expect(pedidoDoAvisoDoMercadoLivre({ topico: "items", recurso: "/items/MLB12345678" })).toBeNull();
    expect(pedidoDoAvisoDoMercadoLivre({ topico: "orders_v2", recurso: "/orders/2195160686/../x" })).toBeNull();
  });

  it("lê o pedido de novo no canal com o token no cabeçalho e converte para o formato comum, em centavos", async () => {
    const { pedidos, transporte } = transporteDeMentira([ok(PEDIDO_DO_EXEMPLO)]);
    const r = await criarAdaptadorDoMercadoLivre(CONFIG, transporte).pedido(CONTA, "2195160686");
    expect(pedidos[0]).toEqual({ metodo: "GET", url: "https://api.mercadolibre.com/orders/2195160686", cabecalhos: { Authorization: `Bearer ${CONTA.acesso}` } });
    expect(r).toEqual({ tipo: "pedido", pedido: {
      id_externo: "2195160686", data: "2026-12-03", situacao: "paid", bruto: 12_592, tarifas: 1_511, data_repasse: "2026-12-20",
      itens: [{ numero: 1, codigo: "MLB12345678", titulo: "Samsung Galaxy", quantidade: 1, valor: 12_592, anuncio: "MLB12345678" }],
      efeito: "pago", eventos: [{ evento: "situacao:paid" }, { evento: "repasse:2026-12-20" }],
    } });
    if (r.tipo === "pedido") expect(conferirPedido(r.pedido)).toEqual([]);
  });

  it("recusa o pedido fora do que a documentação mostra (moeda, total, centavo partido) e lê o cancelado", () => {
    const item = PEDIDO_DO_EXEMPLO.order_items[0] as (typeof PEDIDO_DO_EXEMPLO.order_items)[number];
    expect(pedidoDoMercadoLivre({ ...PEDIDO_DO_EXEMPLO, total_amount: 130 })).toBeNull();
    expect(pedidoDoMercadoLivre({ ...PEDIDO_DO_EXEMPLO, order_items: [{ ...item, currency_id: "USD" }] })).toBeNull();
    expect(pedidoDoMercadoLivre({ ...PEDIDO_DO_EXEMPLO, total_amount: 125.925, order_items: [{ ...item, unit_price: 125.925 }] })).toBeNull();
    const cancelado = pedidoDoMercadoLivre({ ...PEDIDO_DO_EXEMPLO, status: "cancelled", payments: [] });
    expect(cancelado).toMatchObject({ efeito: "cancelado", eventos: [{ evento: "situacao:cancelled" }] });
    expect(cancelado).not.toHaveProperty("data_repasse");
    expect(pedidoDoMercadoLivre({ ...PEDIDO_DO_EXEMPLO, status: "payment_in_process" })).toMatchObject({ efeito: "nenhum" });
    expect(pedidoDoMercadoLivre({ ...PEDIDO_DO_EXEMPLO, order_items: [{ ...item, item: { ...item.item, variation_id: 180000001 }, quantity: 2 }], total_amount: 251.84 }))
      .toMatchObject({ bruto: 25_184, tarifas: 3_022, itens: [{ variacao: "180000001", quantidade: 2, valor: 25_184 }] });
  });

  it("404 é pedido que não existe; 401 pede renovar ou conectar de novo; 429 e 5xx repetem", async () => {
    const um = (r: RespostaDoCanal) => criarAdaptadorDoMercadoLivre(CONFIG, transporteDeMentira([r]).transporte).pedido(CONTA, "2195160686");
    expect(await um(ok({ message: "not_found" }, 404))).toEqual({ tipo: "nao_encontrado" });
    expect(await um(ok({}, 401))).toMatchObject({ reautorizar: true, repetir: false });
    expect(await um(ok({}, 429))).toMatchObject({ motivo: "mercado_livre_limite_de_chamadas", repetir: true });
    expect(await um(ok({}, 503))).toMatchObject({ motivo: "mercado_livre_indisponivel", repetir: true });
  });

  it("a consulta periódica busca pelo vendedor e pela data da última mudança, página a página", async () => {
    const pagina1 = { results: Array.from({ length: 50 }, (_, n) => ({ id: 3000000000 + n })), paging: { total: 52, offset: 0, limit: 50 } };
    const pagina2 = { ...BUSCA_DO_EXEMPLO, paging: { total: 52, offset: 50, limit: 50 } };
    const { pedidos, transporte } = transporteDeMentira([ok(pagina1), ok(pagina2)]);
    const r = await criarAdaptadorDoMercadoLivre(CONFIG, transporte).pedidosMudados(CONTA, new Date("2026-12-02T15:00:00.000Z"), AGORA);
    expect(r.tipo === "ids" && r.ids.length).toBe(52);
    const url = new URL(pedidos[0]?.url ?? "");
    expect(url.origin + url.pathname).toBe("https://api.mercadolibre.com/orders/search");
    expect(Object.fromEntries(url.searchParams)).toEqual({
      seller: "207035636", "order.date_last_updated.from": "2026-12-02T15:00:00.000Z", "order.date_last_updated.to": "2026-12-03T15:00:00.000Z", offset: "0",
    });
    expect(new URL(pedidos[1]?.url ?? "").searchParams.get("offset")).toBe("50");
  });

  it.each([
    { results: [{ id: 3000000000 }, { id: "invalido" }], paging: { total: 2, offset: 0, limit: 50 } },
    { results: [], paging: { total: 2, offset: 0, limit: 50 } },
    { results: [{ id: 3000000000 }], paging: { total: 2, offset: 0, limit: 50 } },
  ])("não declara busca parcial como completa (%o)", async (pagina) => {
    const { transporte } = transporteDeMentira([ok(pagina)]);
    expect(await criarAdaptadorDoMercadoLivre(CONFIG, transporte).pedidosMudados(CONTA, AGORA, AGORA)).toMatchObject({ tipo: "falha" });
  });

  it("não corta a busca de 1001 pedidos no limite de 1000", async () => {
    const paginas = Array.from({ length: 20 }, (_, pagina) => ok({
      results: Array.from({ length: 50 }, (_, n) => ({ id: 3000000000 + pagina * 50 + n })),
      paging: { total: 1001, offset: pagina * 50, limit: 50 },
    }));
    const { transporte, pedidos } = transporteDeMentira(paginas);
    expect(await criarAdaptadorDoMercadoLivre(CONFIG, transporte).pedidosMudados(CONTA, AGORA, AGORA))
      .toMatchObject({ tipo: "falha", motivo: "mercado_livre_busca_incompleta" });
    expect(pedidos).toHaveLength(1);
  });

  it("não aceita páginas com total, offset, IDs duplicados ou precisões inconsistentes", async () => {
    const primeiro = { results: [{ id: 3000000000 }], paging: { total: 2, offset: 0, limit: 1 } };
    const segundos = [
      { results: [{ id: 3000000001 }], paging: { total: 2, offset: 0, limit: 1 } },
      { results: [{ id: 3000000001 }], paging: { total: 3, offset: 1, limit: 1 } },
      { results: [{ id: 3000000000 }], paging: { total: 2, offset: 1, limit: 1 } },
      { results: [{ id: Number.MAX_SAFE_INTEGER + 1 }], paging: { total: 2, offset: 1, limit: 1 } },
    ];
    for (const segundo of segundos) {
      const { transporte } = transporteDeMentira([ok(primeiro), ok(segundo)]);
      expect(await criarAdaptadorDoMercadoLivre(CONFIG, transporte).pedidosMudados(CONTA, AGORA, AGORA)).toMatchObject({ tipo: "falha" });
    }
  });

  it("atualiza preço e estoque do anúncio ligado (PUT /items); a variação leva só a quantidade", async () => {
    const { pedidos, transporte } = transporteDeMentira([ok({ id: "MLB12345678" }), ok({ id: "MLB12345678" }), ok({ message: "validation" }, 400), ok({}, 500)]);
    const ml = criarAdaptadorDoMercadoLivre(CONFIG, transporte);
    expect(await ml.sincronizarAnuncio(CONTA, { idExterno: "MLB12345678", variacaoExterna: null, precoCentavos: 159_900, quantidade: 2 }))
      .toEqual({ tipo: "sincronizado", idExterno: "MLB12345678", variacaoExterna: null, quantidade: 2, precoCentavos: 159_900 });
    expect(pedidos[0]).toMatchObject({ metodo: "PUT", url: "https://api.mercadolibre.com/items/MLB12345678", cabecalhos: { Authorization: `Bearer ${CONTA.acesso}` } });
    expect(JSON.parse(pedidos[0]?.corpo?.texto ?? "")).toEqual({ available_quantity: 2, price: 1599 });
    expect(await ml.sincronizarAnuncio(CONTA, { idExterno: "MLB12345678", variacaoExterna: "180000001", precoCentavos: 159_900, quantidade: 0 }))
      .toMatchObject({ tipo: "sincronizado", quantidade: 0, precoCentavos: null });
    expect(JSON.parse(pedidos[1]?.corpo?.texto ?? "")).toEqual({ variations: [{ id: 180000001, available_quantity: 0 }] });
    expect(await ml.sincronizarAnuncio(CONTA, { idExterno: "MLB12345678", variacaoExterna: null, precoCentavos: 100, quantidade: 1 }))
      .toEqual({ tipo: "recusado", motivo: "mercado_livre_recusou" });
    expect(await ml.sincronizarAnuncio(CONTA, { idExterno: "MLB12345678", variacaoExterna: null, precoCentavos: 100, quantidade: 1 }))
      .toEqual({ tipo: "falha", motivo: "mercado_livre_indisponivel" });
  });

  it("as operações dizem o que está ligado e o motivo do que não está", () => {
    expect(OPERACOES_DO_MERCADO_LIVRE.devolucoes).toMatch(/claims/);
    expect(Object.entries(OPERACOES_DO_MERCADO_LIVRE).filter(([, v]) => v !== true).map(([k]) => k)).toEqual(["devolucoes"]);
  });
});
