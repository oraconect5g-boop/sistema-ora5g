// Testes de contrato do adaptador do TikTok Shop (lote MKTPL-b): a autorização, os tokens e a assinatura das chamadas,
// contra as fixtures montadas da documentação oficial (fixtures.ts, com a URL e a data). O que não tem contrato conferido
// (pedidos, anúncios, finanças) fica desligado, com o motivo. Nenhuma chamada de verdade.
import { createHmac } from "node:crypto";

import { describe, expect, it } from "vitest";

import type { PedidoAoCanal, RespostaDoCanal } from "../http.ts";
import { assinaturaDoTikTokShop, criarAdaptadorDoTikTokShop, linkDeAutorizacaoDoTikTokShop, OPERACOES_DO_TIKTOK_SHOP } from "./adaptador.ts";
import { LOJAS_DO_EXEMPLO, TOKEN_DO_EXEMPLO } from "./fixtures.ts";

const CONFIG = { appKey: "6abcdefghijk", appSecret: "segredo-ficticio-do-app-0002", serviceId: "7001234567890", retorno: "https://ora5g.com.br/api/marketplaces/tiktokshop/retorno" };
const AGORA = new Date("2026-12-03T15:00:00.000Z");
const ok = (corpo: unknown, status = 200): RespostaDoCanal => ({ tipo: "resposta", status, corpo });
function transporteDeMentira(respostas: RespostaDoCanal[]) {
  const pedidos: PedidoAoCanal[] = [];
  return { pedidos, transporte: async (p: PedidoAoCanal) => { pedidos.push(p); return respostas.shift() ?? { tipo: "falha" as const, enviada: false, motivo: "sem_resposta" }; } };
}

describe("o adaptador do TikTok Shop (MKTPL-b)", () => {
  it("a assinatura segue os passos da documentação: sem sign e access_token, em ordem, com o caminho, o corpo e o segredo nas pontas", () => {
    const consulta = { timestamp: "1764770400", app_key: "6abcdefghijk", shop_cipher: "ROW_x", sign: "ignorado", access_token: "ignorado" };
    const esperado = createHmac("sha256", CONFIG.appSecret)
      .update(`${CONFIG.appSecret}/order/202309/orders/searchapp_key6abcdefghijkshop_cipherROW_xtimestamp1764770400{"a":1}${CONFIG.appSecret}`)
      .digest("hex");
    expect(assinaturaDoTikTokShop({ segredo: CONFIG.appSecret, caminho: "/order/202309/orders/search", consulta, corpo: '{"a":1}' })).toBe(esperado);
    expect(esperado).toMatch(/^[0-9a-f]{64}$/);
    // A ordem em que os parâmetros chegam não muda nada; o corpo e o segredo mudam.
    expect(assinaturaDoTikTokShop({ segredo: CONFIG.appSecret, caminho: "/order/202309/orders/search",
      consulta: { shop_cipher: "ROW_x", app_key: "6abcdefghijk", timestamp: "1764770400" }, corpo: '{"a":1}' })).toBe(esperado);
    expect(assinaturaDoTikTokShop({ segredo: CONFIG.appSecret, caminho: "/order/202309/orders/search", consulta, corpo: '{"a":2}' })).not.toBe(esperado);
    expect(assinaturaDoTikTokShop({ segredo: "outro-segredo-ficticio", caminho: "/order/202309/orders/search", consulta, corpo: '{"a":1}' })).not.toBe(esperado);
  });

  it("o link de autorização leva o service_id do app (e o state)", () => {
    const link = new URL(linkDeAutorizacaoDoTikTokShop(CONFIG, "estado-123"));
    expect(link.origin + link.pathname).toBe("https://services.tiktokshop.com/open/authorize");
    expect(Object.fromEntries(link.searchParams)).toEqual({ service_id: CONFIG.serviceId, state: "estado-123" });
  });

  it("troca o código com grant_type=authorized_code e lê a loja autorizada com a chamada assinada", async () => {
    const { pedidos, transporte } = transporteDeMentira([ok(TOKEN_DO_EXEMPLO), ok(LOJAS_DO_EXEMPLO)]);
    const r = await criarAdaptadorDoTikTokShop(CONFIG, transporte, () => AGORA).trocarCodigo({ codigo: "codigo-ficticio", verificador: null, contaInformada: null });
    const token = new URL(pedidos[0]?.url ?? "");
    expect(pedidos[0]?.metodo).toBe("GET");
    expect(token.origin + token.pathname).toBe("https://auth.tiktok-shops.com/api/v2/token/get");
    expect(Object.fromEntries(token.searchParams)).toEqual({ app_key: CONFIG.appKey, app_secret: CONFIG.appSecret, auth_code: "codigo-ficticio", grant_type: "authorized_code" });
    const lojas = new URL(pedidos[1]?.url ?? "");
    expect(lojas.origin + lojas.pathname).toBe("https://open-api.tiktokglobalshop.com/authorization/202309/shops");
    expect(pedidos[1]?.cabecalhos).toEqual({ "x-tts-access-token": TOKEN_DO_EXEMPLO.data.access_token });
    const consulta = Object.fromEntries(lojas.searchParams);
    expect(consulta).toEqual({ app_key: CONFIG.appKey, timestamp: "1796310000", sign: expect.stringMatching(/^[0-9a-f]{64}$/) });
    expect(consulta.sign).toBe(assinaturaDoTikTokShop({ segredo: CONFIG.appSecret, caminho: "/authorization/202309/shops", consulta: { app_key: CONFIG.appKey, timestamp: "1796310000" } }));
    expect(r).toEqual({ tipo: "conectada", contas: [{ contaExterna: "ficticio-open-id-0001", nome: "Loja de teste", cifraDaLoja: "ROW_ficticio_cipher_0001", tokens: {
      acesso: TOKEN_DO_EXEMPLO.data.access_token, renovacao: TOKEN_DO_EXEMPLO.data.refresh_token,
      acessoVenceEm: new Date(TOKEN_DO_EXEMPLO.data.access_token_expire_in * 1000).toISOString(),
      renovacaoVenceEm: new Date(TOKEN_DO_EXEMPLO.data.refresh_token_expire_in * 1000).toISOString(),
    } }] });
  });

  it("mais de uma loja deixa a cifra nula; a renovação usa grant_type=refresh_token; o recusado pede conectar de novo", async () => {
    const duas = { ...LOJAS_DO_EXEMPLO, data: { shops: [{ cipher: "ROW_a" }, { cipher: "ROW_b" }] } };
    const { pedidos, transporte } = transporteDeMentira([ok(TOKEN_DO_EXEMPLO), ok(duas), ok(TOKEN_DO_EXEMPLO), ok({ code: 105002, message: "invalid" }, 400)]);
    const tiktok = criarAdaptadorDoTikTokShop(CONFIG, transporte, () => AGORA);
    expect(await tiktok.trocarCodigo({ codigo: "c", verificador: null, contaInformada: null })).toMatchObject({ contas: [{ cifraDaLoja: null }] });
    expect(await tiktok.renovar({ contaExterna: "ficticio-open-id-0001", renovacao: "ROW_r" })).toMatchObject({ tipo: "renovada" });
    const refresh = new URL(pedidos[2]?.url ?? "");
    expect(refresh.pathname).toBe("/api/v2/token/refresh");
    expect(Object.fromEntries(refresh.searchParams)).toEqual({ app_key: CONFIG.appKey, app_secret: CONFIG.appSecret, refresh_token: "ROW_r", grant_type: "refresh_token" });
    expect(await tiktok.renovar({ contaExterna: "ficticio-open-id-0001", renovacao: "ROW_r" })).toEqual({ tipo: "falha", motivo: "tiktok_shop_renovacao_recusada", repetir: false, reautorizar: true });
  });

  it("pedidos, anúncios, devoluções e repasses ficam desligados com o motivo, sem chamar nada", async () => {
    const { pedidos, transporte } = transporteDeMentira([]);
    const tiktok = criarAdaptadorDoTikTokShop(CONFIG, transporte, () => AGORA);
    const conta = { contaExterna: "x", cifraDaLoja: "ROW_x", acesso: "ROW_y" };
    expect(await tiktok.pedido(conta, "1")).toMatchObject({ tipo: "falha", motivo: "tiktok_shop_pedidos_a_conferir" });
    expect(await tiktok.pedidosMudados(conta, AGORA, AGORA)).toMatchObject({ tipo: "falha" });
    expect(await tiktok.sincronizarAnuncio(conta, { idExterno: "1", variacaoExterna: null, precoCentavos: 1, quantidade: 1 })).toMatchObject({ tipo: "recusado" });
    expect(pedidos).toEqual([]);
    expect(Object.entries(OPERACOES_DO_TIKTOK_SHOP).filter(([, v]) => v === true).map(([k]) => k)).toEqual(["autorizar", "avisos"]);
    expect(tiktok.pedidoDoAviso({ topico: "1", recurso: "576000000000000001" })).toBe("576000000000000001");
  });
});
