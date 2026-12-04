// O feed servido (lote INTEG-MG): sem a senha configurada, o endereço não existe ("aguardando chave") e nada vai ao banco;
// sem a senha certa, 401; com ela, a lista do banco no formato do destino. Supabase SIMULADO; dados FICTÍCIOS.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const cenario = vi.hoisted(() => ({ chamadas: [] as string[], resposta: { data: [] as unknown, error: null as null | { code: string } } }));
vi.mock("../supabase/servidor", () => ({
  clienteSupabaseServidor: async () => ({ rpc: async (nome: string) => { cenario.chamadas.push(nome); return cenario.resposta; } }),
}));

import { configuracao as doGoogle } from "@ora5g/dominio/integracoes/google-merchant/descricao";
import { configuracao as daMeta } from "@ora5g/dominio/integracoes/meta-catalogo/descricao";

import { feedDaMeta, feedDoGoogle } from "./feeds";
import { servirFeed } from "./feeds-no-servidor";

const SENHA = "senha-de-mentira-com-mais-de-24-letras";
const pedido = (senha?: string) => new Request("https://loja.exemplo.invalid/loja/feed/google.xml", senha ? { headers: { authorization: `Basic ${Buffer.from(`feed:${senha}`).toString("base64")}` } } : {});
const ler = (valores: Record<string, string>) => (nome: string) => valores[nome];

beforeEach(() => {
  vi.stubEnv("LOJA_ONLINE_ORGANIZACAO", "00000000-0000-4000-8000-000000000001");
  vi.stubEnv("NEXT_PUBLIC_APP_URL", "https://loja.exemplo.invalid");
  cenario.chamadas = [];
  cenario.resposta = { data: [], error: null };
});
afterEach(() => { vi.unstubAllEnvs(); });

describe("o feed servido", () => {
  it("sem a senha configurada: 404, aguardando chave, sem ir ao banco (os dois feeds)", async () => {
    for (const config of [doGoogle(ler({})), daMeta(ler({}))]) {
      const r = await servirFeed(pedido(SENHA), config, feedDoGoogle, "application/xml");
      expect(r.status).toBe(404);
      expect(await r.text()).toContain("aguardando chave");
    }
    expect(cenario.chamadas).toEqual([]);
  });

  it("sem a senha certa: 401 com o pedido da autenticação básica, sem ir ao banco", async () => {
    const config = doGoogle(ler({ GOOGLE_MERCHANT_SENHA_DO_FEED: SENHA }));
    for (const r of [await servirFeed(pedido(), config, feedDoGoogle, "application/xml"), await servirFeed(pedido(`${SENHA}-errada`), config, feedDoGoogle, "application/xml")]) {
      expect(r.status).toBe(401);
      expect(r.headers.get("www-authenticate")).toMatch(/^Basic realm=/);
    }
    expect(cenario.chamadas).toEqual([]);
  });

  it("com a senha: a lista do banco, sem cache; o banco fora do ar dá 503", async () => {
    const config = daMeta(ler({ META_CATALOGO_SENHA_DO_FEED: SENHA }));
    const r = await servirFeed(pedido(SENHA), config, feedDaMeta, "text/csv; charset=utf-8");
    expect(r.status).toBe(200);
    expect(r.headers.get("content-type")).toBe("text/csv; charset=utf-8");
    expect(r.headers.get("cache-control")).toBe("private, no-store");
    expect((await r.text()).startsWith("id,title,description")).toBe(true);
    expect(cenario.chamadas).toEqual(["loja_feed_produtos"]);
    cenario.resposta = { data: null, error: { code: "57014" } };
    expect((await servirFeed(pedido(SENHA), config, feedDaMeta, "text/csv")).status).toBe(503);
  });
});
