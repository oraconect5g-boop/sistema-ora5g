// As rotas públicas dos avisos dos marketplaces (lote MKTPL-b; ORA-MKTPL-005; ADR-028) com o banco SIMULADO: só conferem e
// põem na fila, sem a chave secreta do Supabase. Os corpos seguem os exemplos das documentações oficiais (Mercado Livre:
// https://developers.mercadolivre.com.br/pt_br/produto-receba-notificacoes; TikTok Shop:
// https://partner.tiktokshop.com/docv2/page/tts-webhooks-overview; lidas em 03/12/2026), com ids, chaves e segredos
// FICTÍCIOS. Quem confere o token da fila e guarda o aviso é o banco (packages/banco/src/marketplaces-pela-api.test.ts).
import { createHmac } from "node:crypto";

import { tokenDaFilaDeAvisos } from "@ora5g/dominio/marketplaces";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const cenario = vi.hoisted(() => ({
  semBanco: false,
  resposta: { data: "na_fila" as unknown, error: null as { code: string } | null },
  chamadas: [] as [string, Record<string, unknown>][],
}));
vi.mock("next/headers", () => ({ headers: async () => new Headers({ "x-forwarded-for": "203.0.113.20" }) }));
vi.mock("../../../lib/supabase/servidor", () => ({
  clienteSupabaseServidor: async () => cenario.semBanco ? null : {
    rpc: async (nome: string, argumentos: Record<string, unknown>) => { cenario.chamadas.push([nome, argumentos]); return cenario.resposta; },
  },
}));

const { POST: avisoDoMercadoLivre } = await import("./mercadolivre/route");
const { POST: avisoDoTikTokShop } = await import("./tiktokshop/route");

const ML = { MERCADOLIVRE_APP_ID: "1234567890123456", MERCADOLIVRE_CLIENT_SECRET: "segredo-ficticio-do-app-0001",
  MERCADOLIVRE_REDIRECT_URI: "https://ora5g.com.br/api/marketplaces/mercadolivre/retorno" };
const TT = { TIKTOKSHOP_APP_KEY: "6abcdefghijkl", TIKTOKSHOP_APP_SECRET: "segredo-ficticio-do-tiktok-0001", TIKTOKSHOP_SERVICE_ID: "7000000000000000001",
  TIKTOKSHOP_REDIRECT_URI: "https://ora5g.com.br/api/marketplaces/tiktokshop/retorno" };
const AVISO_ML = { resource: "/orders/2195160686", user_id: 207035636, topic: "orders_v2", application_id: 1234567890123456, attempts: 1,
  sent: "2026-12-03T14:00:00.000Z", received: "2026-12-03T14:00:00.000Z" };
const AVISO_TT = { type: 1, tts_notification_id: "7300000000000000001", shop_id: "7490000000000000001", timestamp: 1_796_306_400,
  data: { order_id: "576000000000000001", order_status: "AWAITING_SHIPMENT", update_time: 1_796_306_390 } };

const ligar = (variaveis: Record<string, string>) => { for (const [k, v] of Object.entries(variaveis)) vi.stubEnv(k, v); };
const pedido = (caminho: string, corpo: string, cabecalhos: Record<string, string> = {}) =>
  new Request(`https://ora5g.com.br${caminho}`, { method: "POST", headers: { "content-type": "application/json", ...cabecalhos }, body: corpo });
const assinar = (bruto: string) => createHmac("sha256", TT.TIKTOKSHOP_APP_SECRET).update(TT.TIKTOKSHOP_APP_KEY + bruto).digest("hex");
const ler = async (r: Response) => ({ status: r.status, corpo: await r.json(), cache: r.headers.get("cache-control") });

beforeEach(() => {
  for (const nome of [...Object.keys(ML), ...Object.keys(TT)]) vi.stubEnv(nome, "");
  cenario.semBanco = false;
  cenario.resposta = { data: "na_fila", error: null };
  cenario.chamadas = [];
});
afterEach(() => { vi.unstubAllEnvs(); });

describe("o aviso do Mercado Livre (rota pública)", () => {
  it("sem as variáveis: 503 aguardando chave, sem ler o corpo nem chamar o banco", async () => {
    expect(await ler(await avisoDoMercadoLivre(pedido("/api/webhooks/mercadolivre", JSON.stringify(AVISO_ML))))).toEqual({ status: 503, corpo: { erro: "aguardando_chave" }, cache: "no-store" });
    expect(cenario.chamadas).toEqual([]);
  });

  it("ligado: o aviso de pedido entra na fila com o token derivado do segredo (o segredo não vai ao banco)", async () => {
    ligar(ML);
    expect(await ler(await avisoDoMercadoLivre(pedido("/api/webhooks/mercadolivre", JSON.stringify(AVISO_ML))))).toEqual({ status: 200, corpo: { ok: true, aviso: "na_fila" }, cache: "no-store" });
    expect(cenario.chamadas).toEqual([["marketplace_aviso_receber", {
      p_canal: "mercado_livre", p_token: tokenDaFilaDeAvisos("mercado_livre", ML.MERCADOLIVRE_CLIENT_SECRET),
      p_aviso: { chave: "orders_v2:/orders/2195160686", conta: "207035636", recurso: "/orders/2195160686", topico: "orders_v2" },
    }]]);
    expect(JSON.stringify(cenario.chamadas)).not.toContain(ML.MERCADOLIVRE_CLIENT_SECRET);
    cenario.resposta = { data: "repetido", error: null };
    expect((await avisoDoMercadoLivre(pedido("/api/webhooks/mercadolivre", JSON.stringify(AVISO_ML)))).status).toBe(200);
  });

  it("de outro app 401, outro tópico 200 fora da fila, fora do formato 400, grande demais 413: nada vai ao banco", async () => {
    ligar(ML);
    const status = async (corpo: string, cabecalhos?: Record<string, string>) => (await avisoDoMercadoLivre(pedido("/api/webhooks/mercadolivre", corpo, cabecalhos))).status;
    expect(await status(JSON.stringify({ ...AVISO_ML, application_id: 1111111111111111 }))).toBe(401);
    expect(await status(JSON.stringify({ ...AVISO_ML, topic: "items", resource: "/items/MLB12345678" }))).toBe(200);
    expect(await status("nada")).toBe(400);
    expect(await status(JSON.stringify({ ...AVISO_ML, extra: "x".repeat(70_000) }))).toBe(413);
    expect(await status("{}", { "content-length": "999999" })).toBe(413);
    expect(cenario.chamadas).toEqual([]);
  });

  it("o banco recusa o formato: 400; o token da fila recusado ou o banco fora do ar: 503 (o canal manda de novo)", async () => {
    ligar(ML);
    const status = async () => (await avisoDoMercadoLivre(pedido("/api/webhooks/mercadolivre", JSON.stringify(AVISO_ML)))).status;
    cenario.resposta = { data: null, error: { code: "22023" } };
    expect(await status()).toBe(400);
    const erro = vi.spyOn(console, "error").mockImplementation(() => {});
    cenario.resposta = { data: null, error: { code: "42501" } };
    expect(await status()).toBe(503);
    expect(erro).toHaveBeenCalledWith("aviso do marketplace (mercado_livre): o banco não guardou", { codigo: "42501" });
    cenario.semBanco = true;
    expect(await status()).toBe(503);
    erro.mockRestore();
  });
});

describe("o aviso do TikTok Shop (rota pública)", () => {
  it("sem as variáveis: 503 aguardando chave", async () => {
    const bruto = JSON.stringify(AVISO_TT);
    expect((await avisoDoTikTokShop(pedido("/api/webhooks/tiktokshop", bruto, { authorization: assinar(bruto) }))).status).toBe(503);
    expect(cenario.chamadas).toEqual([]);
  });

  it("assinado: entra na fila pela loja e pelo id do aviso; sem assinatura ou com a errada: 401", async () => {
    ligar(TT);
    const bruto = JSON.stringify(AVISO_TT);
    expect(await ler(await avisoDoTikTokShop(pedido("/api/webhooks/tiktokshop", bruto, { authorization: assinar(bruto) })))).toEqual({ status: 200, corpo: { ok: true, aviso: "na_fila" }, cache: "no-store" });
    expect(cenario.chamadas).toEqual([["marketplace_aviso_receber", {
      p_canal: "tiktok_shop", p_token: tokenDaFilaDeAvisos("tiktok_shop", TT.TIKTOKSHOP_APP_SECRET),
      p_aviso: { chave: "7300000000000000001", conta: "7490000000000000001", recurso: "576000000000000001", topico: "1" },
    }]]);
    cenario.chamadas = [];
    expect((await avisoDoTikTokShop(pedido("/api/webhooks/tiktokshop", bruto))).status).toBe(401);
    expect((await avisoDoTikTokShop(pedido("/api/webhooks/tiktokshop", bruto, { authorization: assinar(`${bruto} `) }))).status).toBe(401);
    expect(cenario.chamadas).toEqual([]);
  });
});
