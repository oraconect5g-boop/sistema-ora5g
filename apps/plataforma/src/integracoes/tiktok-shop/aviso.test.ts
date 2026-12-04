// O aviso do TikTok Shop lido pelo site (lote MKTPL-b; ORA-MKTPL-005; ADR-028), pela documentação oficial
// (https://partner.tiktokshop.com/docv2/page/tts-webhooks-overview, lida em 03/12/2026, pela busca): a assinatura no
// cabeçalho Authorization (HMAC-SHA256 em hexadecimal, o App Secret como chave, sobre o App Key seguido do corpo cru) e
// o corpo do aviso de pedido (type 1, tts_notification_id, shop_id, timestamp, data.order_id). Todos os ids, a chave e o
// segredo são FICTÍCIOS.
import { createHmac } from "node:crypto";

import { describe, expect, it } from "vitest";

import { assinaturaDoAvisoDoTikTokShop, avisoDoTikTokShop } from "./aviso";

const APP_KEY = "6abcdefghijkl"; // fictício
const APP_SECRET = "segredo-ficticio-do-tiktok-0001"; // fictício
const ligado = (nome: string) => ({
  TIKTOKSHOP_APP_KEY: APP_KEY, TIKTOKSHOP_APP_SECRET: APP_SECRET, TIKTOKSHOP_SERVICE_ID: "7000000000000000001",
  TIKTOKSHOP_REDIRECT_URI: "https://ora5g.com.br/api/marketplaces/tiktokshop/retorno",
} as Record<string, string>)[nome] ?? "";
const PEDIDO = {
  type: 1, tts_notification_id: "7300000000000000001", shop_id: "7490000000000000001", timestamp: 1_796_306_400,
  data: { is_on_hold_order: false, order_id: "576000000000000001", order_status: "AWAITING_SHIPMENT", update_time: 1_796_306_390 },
};
const DEVOLUCAO = {
  type: 12, tts_notification_id: "7300000000000000002", shop_id: "7490000000000000001", timestamp: 1_796_306_500,
  data: { order_id: "576000000000000001", return_id: "4035000000000000001", return_status: "RETURN_OR_REFUND_REQUEST_PENDING", update_time: 1_796_306_490 },
};
const assinar = (bruto: string) => createHmac("sha256", APP_SECRET).update(APP_KEY + bruto).digest("hex");
const ler = (corpo: unknown, assinatura?: string | null) => {
  const bruto = typeof corpo === "string" ? corpo : JSON.stringify(corpo);
  return avisoDoTikTokShop(bruto, assinatura === undefined ? assinar(bruto) : assinatura, ligado);
};

describe("o aviso do TikTok Shop (MKTPL-b)", () => {
  it("a assinatura é a da documentação: HMAC-SHA256 do App Key seguido do corpo cru, em hexadecimal", () => {
    const bruto = JSON.stringify(PEDIDO);
    expect(assinaturaDoAvisoDoTikTokShop(bruto, APP_KEY, APP_SECRET)).toBe(assinar(bruto));
    expect(assinaturaDoAvisoDoTikTokShop(bruto, APP_KEY, APP_SECRET)).toMatch(/^[0-9a-f]{64}$/);
  });

  it("o aviso de pedido assinado vai para a fila pelo id do aviso, com a loja e o pedido; o de devolução também", () => {
    expect(ler(PEDIDO)).toEqual({ tipo: "fila", aviso: { chave: "7300000000000000001", conta: "7490000000000000001", recurso: "576000000000000001", topico: "1" } });
    expect(ler(DEVOLUCAO)).toEqual({ tipo: "fila", aviso: { chave: "7300000000000000002", conta: "7490000000000000001", recurso: "576000000000000001", topico: "12" } });
    // A assinatura em maiúsculas ou com espaço em volta vale; o aviso sem pedido entra sem recurso.
    expect(ler(PEDIDO, ` ${assinar(JSON.stringify(PEDIDO)).toUpperCase()} `)).toMatchObject({ tipo: "fila" });
    expect(ler({ ...PEDIDO, data: { seller_id: "1" } })).toMatchObject({ tipo: "fila", aviso: { recurso: null } });
  });

  it("assinatura ausente, errada, de outro corpo ou de outro segredo: recusa (401), antes de ler o JSON", () => {
    const bruto = JSON.stringify(PEDIDO);
    for (const ruim of [null, "", "abc", "0".repeat(64), assinar(`${bruto} `), createHmac("sha256", "outro-segredo-0001").update(APP_KEY + bruto).digest("hex")]) {
      expect(avisoDoTikTokShop(bruto, ruim, ligado), String(ruim)).toEqual({ tipo: "assinatura" });
    }
    expect(avisoDoTikTokShop("nada", null, ligado)).toEqual({ tipo: "assinatura" });
  });

  it("assinado mas fora do formato: 400", () => {
    for (const ruim of ["nada", "[]", "null", { ...PEDIDO, tts_notification_id: "" }, { ...PEDIDO, shop_id: "loja com espaço" },
      { ...PEDIDO, type: "1" }, { ...PEDIDO, type: -1 }, { ...PEDIDO, type: 1.5 }]) {
      expect(ler(ruim), JSON.stringify(ruim)).toEqual({ tipo: "invalido" });
    }
  });

  it("o canal desligado (sem as variáveis) não lê o aviso", () => {
    const bruto = JSON.stringify(PEDIDO);
    expect(avisoDoTikTokShop(bruto, assinar(bruto), () => "")).toEqual({ tipo: "invalido" });
  });
});
