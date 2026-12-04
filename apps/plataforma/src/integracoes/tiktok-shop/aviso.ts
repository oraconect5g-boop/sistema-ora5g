// O aviso do TikTok Shop (webhook; lote MKTPL-b, 03/12/2026; ORA-MKTPL-005; ADR-028), pela documentação oficial
// (https://partner.tiktokshop.com/docv2/page/tts-webhooks-overview, lida em 03/12/2026, pela busca): o cabeçalho
// Authorization traz a assinatura em hexadecimal minúsculo, HMAC-SHA256 com o App Secret sobre o App Key seguido do corpo
// CRU (antes de ler o JSON), comparada em tempo constante; a recusa da assinatura é 401. O corpo traz type (o tópico; 1 =
// ORDER_STATUS_CHANGE), tts_notification_id (único: a chave da fila), shop_id (a loja), timestamp (segundos) e data
// (o do tópico; no de pedido, data.order_id). A entrega é "pelo menos uma vez" e pede 200 em até 3 segundos.
import { createHmac, timingSafeEqual } from "node:crypto";

import { configuracaoDoTikTokShop, type Ler } from "@ora5g/dominio/marketplaces";

import type { LeituraDoAviso } from "../../lib/marketplaces/pela-api";

/** A assinatura do aviso: HMAC-SHA256 (o App Secret como chave) sobre o App Key e o corpo cru, em hexadecimal minúsculo. */
export const assinaturaDoAvisoDoTikTokShop = (bruto: string, appKey: string, appSecret: string) =>
  createHmac("sha256", appSecret).update(`${appKey}${bruto}`, "utf8").digest("hex");

const idDe = (v: unknown) => (typeof v === "number" && Number.isSafeInteger(v) && v >= 0) || typeof v === "string" ? String(v) : "";

export function avisoDoTikTokShop(bruto: string, assinatura: string | null, ler: Ler): LeituraDoAviso {
  const config = configuracaoDoTikTokShop(ler);
  if (!config) return { tipo: "invalido" };
  const recebida = (assinatura ?? "").trim().toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(recebida)) return { tipo: "assinatura" };
  const esperada = Buffer.from(assinaturaDoAvisoDoTikTokShop(bruto, config.appKey, config.appSecret), "hex");
  if (!timingSafeEqual(esperada, Buffer.from(recebida, "hex"))) return { tipo: "assinatura" };
  let corpo: unknown;
  try {
    corpo = JSON.parse(bruto);
  } catch {
    return { tipo: "invalido" };
  }
  if (!corpo || typeof corpo !== "object" || Array.isArray(corpo)) return { tipo: "invalido" };
  const c = corpo as Record<string, unknown>;
  const chave = idDe(c.tts_notification_id);
  const loja = idDe(c.shop_id);
  if (!/^[!-~]{1,200}$/.test(chave) || !/^[A-Za-z0-9_.:-]{1,80}$/.test(loja) || !Number.isSafeInteger(c.type) || (c.type as number) < 0 || (c.type as number) > 9999) {
    return { tipo: "invalido" };
  }
  const dados = c.data && typeof c.data === "object" && !Array.isArray(c.data) ? (c.data as Record<string, unknown>) : null;
  const pedido = idDe(dados?.order_id);
  return { tipo: "fila", aviso: { chave, conta: loja, recurso: /^[0-9]{1,40}$/.test(pedido) ? pedido : null, topico: String(c.type) } };
}
