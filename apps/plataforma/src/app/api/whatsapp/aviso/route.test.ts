// O aviso da Meta (webhook do WhatsApp oficial, lote WHATS-b) com o banco SIMULADO: a verificação do endereço, a
// assinatura do corpo como veio e o que a rota repassa e responde. Os corpos seguem os exemplos da documentação oficial
// (lida em 03/12/2026), com valores FICTÍCIOS; as chaves também são fictícias. Quem confere o segredo e guarda o aviso é
// o banco (packages/banco/src/whatsapp-caixa.test.ts); o worker lê depois (apps/worker/src/whatsapp/ponta-a-ponta.test.ts).
import { createHmac } from "node:crypto";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  assinaturaConfere, chavesDoAviso, corpoDoAviso, desafioDaVerificacao, respostaDoAviso, ROTULO_DO_SEGREDO_DO_AVISO, segredoDoAviso, TAMANHO_MAXIMO_DO_AVISO,
} from "../../../../lib/whatsapp/aviso";

const cenario = vi.hoisted(() => ({
  endereco: "203.0.113.20",
  semBanco: false,
  resposta: { data: "guardado" as unknown, error: null as { code: string } | null },
  chamadas: [] as [string, Record<string, unknown>][],
}));
vi.mock("next/headers", () => ({ headers: async () => new Headers({ "x-forwarded-for": cenario.endereco }) }));
vi.mock("../../../../lib/supabase/servidor", () => ({
  clienteSupabaseServidor: async () => cenario.semBanco ? null : {
    rpc: async (nome: string, argumentos: Record<string, unknown>) => { cenario.chamadas.push([nome, argumentos]); return cenario.resposta; },
  },
}));

const { GET, POST } = await import("./route");

const SEGREDO_DO_APP = "segredo-do-app-ficticio-0123456789";
const VERIFICACAO = "verificacao-ficticia-0123456789";
const CORPO = JSON.stringify({
  object: "whatsapp_business_account",
  entry: [{ id: "100000000000001", changes: [{ field: "messages", value: {
    messaging_product: "whatsapp", metadata: { display_phone_number: "554130000000", phone_number_id: "109876543210" },
    contacts: [{ profile: { name: "Carla (perfil)" }, wa_id: "5541987650001" }],
    messages: [{ from: "5541987650001", id: "wamid.FICTICIO.1", timestamp: "1764790000", type: "text", text: { body: "Oi, ação já!" } }],
  } }] }],
});
const assinar = (corpo: string | Uint8Array, segredo = SEGREDO_DO_APP) => `sha256=${createHmac("sha256", segredo).update(corpo).digest("hex")}`;
const pedido = (corpo: string | Uint8Array, cabecalhos: Record<string, string> = { "x-hub-signature-256": assinar(corpo) }) =>
  new Request("https://ora5g.com.br/api/whatsapp/aviso", { method: "POST", headers: { "content-type": "application/json", ...cabecalhos }, body: typeof corpo === "string" ? corpo : new Blob([new Uint8Array(corpo)]) });
const verificacao = (busca: string) => new Request(`https://ora5g.com.br/api/whatsapp/aviso?${busca}`);

beforeEach(() => {
  vi.stubEnv("WHATSAPP_APP_SECRET", SEGREDO_DO_APP);
  vi.stubEnv("WHATSAPP_WEBHOOK_VERIFY_TOKEN", VERIFICACAO);
  cenario.endereco = `203.0.113.${Math.floor(Math.random() * 200) + 20}`;
  cenario.semBanco = false;
  cenario.resposta = { data: "guardado", error: null };
  cenario.chamadas = [];
});
afterEach(() => { vi.unstubAllEnvs(); });

describe("as regras do aviso (WHATS-b)", () => {
  it("o segredo derivado: o mesmo vetor do worker (apps/worker/src/whatsapp/meta.test.ts)", () => {
    expect(ROTULO_DO_SEGREDO_DO_AVISO).toBe("ora5g/whatsapp/aviso-v1");
    expect(segredoDoAviso(SEGREDO_DO_APP)).toBe("0ea76f48b76201b579000bed130760df50722686e2693ed579236b7c2acbc790");
  });

  it("as chaves: as duas, no formato; senão a rota fica desligada", () => {
    const ler = (valores: Record<string, string>) => (nome: string) => valores[nome];
    expect(chavesDoAviso(ler({ WHATSAPP_APP_SECRET: SEGREDO_DO_APP, WHATSAPP_WEBHOOK_VERIFY_TOKEN: VERIFICACAO }))).toEqual({ segredoDoApp: SEGREDO_DO_APP, tokenDaVerificacao: VERIFICACAO });
    expect(chavesDoAviso(ler({ WHATSAPP_APP_SECRET: SEGREDO_DO_APP }))).toBeNull();
    expect(chavesDoAviso(ler({ WHATSAPP_WEBHOOK_VERIFY_TOKEN: VERIFICACAO }))).toBeNull();
    expect(chavesDoAviso(ler({ WHATSAPP_APP_SECRET: "curto", WHATSAPP_WEBHOOK_VERIFY_TOKEN: VERIFICACAO }))).toBeNull();
  });

  it("a verificação: subscribe, o token certo e o desafio visível", () => {
    const busca = (s: string) => new URLSearchParams(s);
    expect(desafioDaVerificacao(busca(`hub.mode=subscribe&hub.verify_token=${VERIFICACAO}&hub.challenge=1158201444`), VERIFICACAO)).toBe("1158201444");
    expect(desafioDaVerificacao(busca(`hub.mode=subscribe&hub.verify_token=${VERIFICACAO}x&hub.challenge=1`), VERIFICACAO)).toBeNull();
    expect(desafioDaVerificacao(busca(`hub.mode=unsubscribe&hub.verify_token=${VERIFICACAO}&hub.challenge=1`), VERIFICACAO)).toBeNull();
    expect(desafioDaVerificacao(busca(`hub.mode=subscribe&hub.verify_token=${VERIFICACAO}&hub.challenge=%3Cscript%3E%20x`), VERIFICACAO)).toBeNull();
    expect(desafioDaVerificacao(busca(`hub.mode=subscribe&hub.verify_token=${VERIFICACAO}`), VERIFICACAO)).toBeNull();
  });

  it("a assinatura confere com os bytes como vieram; o corpo é UTF-8 válido e um objeto JSON", () => {
    const bytes = new TextEncoder().encode(CORPO);
    expect(assinaturaConfere(bytes, assinar(CORPO), SEGREDO_DO_APP)).toBe(true);
    expect(assinaturaConfere(bytes, assinar(`${CORPO} `), SEGREDO_DO_APP)).toBe(false);
    expect(assinaturaConfere(bytes, assinar(CORPO).toUpperCase(), SEGREDO_DO_APP)).toBe(false);
    expect(assinaturaConfere(bytes, null, SEGREDO_DO_APP)).toBe(false);
    expect(corpoDoAviso(bytes)).toBe(CORPO);
    const comBom = new Uint8Array([0xef, 0xbb, 0xbf, ...bytes]);
    expect(corpoDoAviso(comBom)).toBe(`﻿${CORPO}`);
    expect(corpoDoAviso(new Uint8Array([0x7b, 0xff, 0x7d]))).toBeNull();
    for (const ruim of ["[]", "null", "\"texto\"", "{", ""]) expect(corpoDoAviso(new TextEncoder().encode(ruim)), ruim).toBeNull();
  });

  it("a resposta pelo que o banco disse: 200 só com o aviso guardado; o formato, 400; o resto (segredo, fila cheia, banco), 503", () => {
    expect(respostaDoAviso("guardado", null)).toEqual({ status: 200, corpo: { ok: true, aviso: "guardado" } });
    expect(respostaDoAviso("repetido", null)).toEqual({ status: 200, corpo: { ok: true, aviso: "repetido" } });
    expect(respostaDoAviso(null, { code: "22023" }).status).toBe(400);
    for (const codigo of ["42501", "OR070", "PGRST202", "57014"]) expect(respostaDoAviso(null, { code: codigo }).status, codigo).toBe(503);
    expect(respostaDoAviso("outra coisa", null).status).toBe(503);
  });
});

describe("GET e POST /api/whatsapp/aviso (WHATS-b)", () => {
  it("GET: devolve o desafio em texto com o token certo; 403 sem ele; 503 sem as chaves", async () => {
    const r = await GET(verificacao(`hub.mode=subscribe&hub.verify_token=${VERIFICACAO}&hub.challenge=1158201444`));
    expect(r.status).toBe(200);
    expect(await r.text()).toBe("1158201444");
    expect(r.headers.get("content-type")).toContain("text/plain");
    expect(r.headers.get("x-content-type-options")).toBe("nosniff");
    expect((await GET(verificacao("hub.mode=subscribe&hub.verify_token=errado-0123456789-0123&hub.challenge=1"))).status).toBe(403);
    vi.stubEnv("WHATSAPP_WEBHOOK_VERIFY_TOKEN", "");
    expect((await GET(verificacao(`hub.mode=subscribe&hub.verify_token=${VERIFICACAO}&hub.challenge=1`))).status).toBe(503);
  });

  it("POST: repassa ao banco o corpo como veio, a assinatura e o segredo derivado; guardado ou repetido, 200", async () => {
    const r = await POST(pedido(CORPO));
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ ok: true, aviso: "guardado" });
    expect(cenario.chamadas).toEqual([["whatsapp_aviso_receber", { p_token: segredoDoAviso(SEGREDO_DO_APP), p_corpo: CORPO, p_assinatura: assinar(CORPO) }]]);
    cenario.resposta = { data: "repetido", error: null };
    expect((await POST(pedido(CORPO))).status).toBe(200);
  });

  it("POST: a assinatura que não confere (outro segredo, outro corpo, sem cabeçalho) é 401 e nada vai ao banco", async () => {
    expect((await POST(pedido(CORPO, { "x-hub-signature-256": assinar(CORPO, `${SEGREDO_DO_APP}x`) }))).status).toBe(401);
    expect((await POST(pedido(`${CORPO} `, { "x-hub-signature-256": assinar(CORPO) }))).status).toBe(401);
    expect((await POST(pedido(CORPO, {}))).status).toBe(401);
    expect(cenario.chamadas).toEqual([]);
  });

  it("POST: assinado mas fora do formato é 400; grande demais é 413; sem as chaves, 503; nada vai ao banco", async () => {
    expect((await POST(pedido("[1,2]"))).status).toBe(400);
    const grande = new Uint8Array(TAMANHO_MAXIMO_DO_AVISO + 1).fill(0x20);
    expect((await POST(pedido(grande))).status).toBe(413);
    vi.stubEnv("WHATSAPP_APP_SECRET", "");
    expect((await POST(pedido(CORPO))).status).toBe(503);
    expect(cenario.chamadas).toEqual([]);
  });

  it("POST: o banco que não guardou (segredo ainda não gravado pelo worker, fila cheia, fora do ar) é 503, para a Meta mandar de novo", async () => {
    const erro = vi.spyOn(console, "error").mockImplementation(() => undefined);
    for (const codigo of ["42501", "OR070", "PGRST202"]) {
      cenario.resposta = { data: null, error: { code: codigo } };
      expect((await POST(pedido(CORPO))).status, codigo).toBe(503);
    }
    cenario.semBanco = true;
    expect((await POST(pedido(CORPO))).status).toBe(503);
    // O log leva só o código: nem o corpo, nem a assinatura, nem o segredo.
    expect(JSON.stringify(erro.mock.calls)).not.toMatch(/wamid|5541987650001|sha256=|0ea76f48/);
    erro.mockRestore();
  });

  it("POST: muitos pedidos do mesmo endereço em um minuto: 429", async () => {
    cenario.endereco = "203.0.113.250";
    let ultimo = 0;
    for (let i = 0; i < 1_201; i++) ultimo = (await POST(pedido(CORPO))).status;
    expect(ultimo).toBe(429);
  });
});
