// O aviso da PicPay (webhook da cobrança online, 03/12/2026) com o banco SIMULADO: o que a rota repassa e o que responde.
// O corpo segue o formato do exemplo da documentação oficial (https://developers-business.picpay.com/pix/docs/webhook e
// /checkout/en/docs/webhook, lidas em 03/12/2026: o token puro no cabeçalho Authorization, event-type
// TransactionUpdateMessage, type PAYMENT, data.merchantChargeId e data.status), com valores FICTÍCIOS; o token também é
// fictício. Quem confere o token e guarda o aviso é o banco (packages/banco/src/picpay-cobranca-online.test.ts).
import { beforeEach, describe, expect, it, vi } from "vitest";

import { avisoDaPicPay, TAMANHO_MAXIMO_DO_AVISO_DA_PICPAY, tokenDoAvisoDaPicPay } from "../../../../lib/pagamentos/aviso-da-picpay";

const cenario = vi.hoisted(() => ({
  endereco: "203.0.113.20",
  semBanco: false,
  resposta: { data: "guardado" as unknown, error: null as { code: string } | null },
  chamadas: [] as [string, unknown][],
}));
vi.mock("next/headers", () => ({ headers: async () => new Headers({ "x-forwarded-for": cenario.endereco }) }));
vi.mock("../../../../lib/supabase/servidor", () => ({
  clienteSupabaseServidor: async () => cenario.semBanco ? null : {
    rpc: async (nome: string, argumentos: unknown) => { cenario.chamadas.push([nome, argumentos]); return cenario.resposta; },
  },
}));

const { POST } = await import("./route");

// O exemplo da documentação traz um UUID no Authorization; este é fictício.
const TOKEN = "a45c2dee-0000-4000-8000-00000000ffff";
const COBRANCA = "5f0c7a12-0000-4000-8000-00000000c0b1";
// O esqueleto do exemplo do Pix pago (valores fictícios), com um campo a mais que a PicPay pode acrescentar um dia.
const AVISO = {
  type: "PAYMENT", eventDate: "2026-12-03T11:30:04.157929932", merchantDocument: "00000000000000", merchantCode: "000000000000000",
  id: "d0000000-0000-4000-8000-0000000000a1",
  data: {
    status: "PAID", amount: 7990, originalAmount: 7990, refundedAmount: 0,
    customer: { document: "00000000000", documentType: "CPF", email: "cliente@exemplo.invalid", name: "Cliente Fictício" },
    merchantChargeId: COBRANCA, smartCheckoutId: null, paymentSource: "GATEWAY", lateCapture: false,
    transactions: [{
      paymentType: "PIX", transactionId: "9b1e3c55-0000-4000-8000-0000000000f1", status: "PAID", amount: 7990, originalAmount: 7990, refundedAmount: 0,
      pix: { qrCode: "00020101021226ficticio", qrCodeBase64: null, endToEndId: "E00000000202612031130ficticio", payer: { name: "Pagador Fictício" } },
    }],
    campoNovo: { qualquer: true },
  },
};
const ESPERADO = { id: AVISO.id, tipo: "PAYMENT", data: AVISO.eventDate, cobranca: COBRANCA, situacao: "PAID" };

function pedido(corpo: string, cabecalhos: Record<string, string> = { authorization: TOKEN }) {
  return new Request("https://ora5g.com.br/api/pagamentos/picpay", {
    method: "POST", headers: { "content-type": "application/json", "event-type": "TransactionUpdateMessage", ...cabecalhos }, body: corpo,
  });
}

beforeEach(() => {
  cenario.endereco = "203.0.113.20";
  cenario.semBanco = false;
  cenario.resposta = { data: "guardado", error: null };
  cenario.chamadas = [];
});

describe("a leitura do aviso da PicPay", () => {
  it("o token do Authorization, puro: de 32 a 200 caracteres visíveis, sem espaço; o \"Bearer ...\" não vale (a documentação manda o token puro)", () => {
    expect(tokenDoAvisoDaPicPay(null)).toBeNull();
    expect(tokenDoAvisoDaPicPay(TOKEN)).toBe(TOKEN);
    expect(tokenDoAvisoDaPicPay("a".repeat(31))).toBeNull();
    expect(tokenDoAvisoDaPicPay("a".repeat(32))).toBe("a".repeat(32));
    expect(tokenDoAvisoDaPicPay("a".repeat(200))).toBe("a".repeat(200));
    expect(tokenDoAvisoDaPicPay("a".repeat(201))).toBeNull();
    expect(tokenDoAvisoDaPicPay(`Bearer ${TOKEN}`)).toBeNull();
  });

  it("o aviso no formato do banco: só os cinco campos; o que não tem a forma vai nulo; o que não é objeto é nulo", () => {
    expect(avisoDaPicPay(AVISO)).toEqual(ESPERADO);
    expect(avisoDaPicPay({ type: "PAYMENT" })).toEqual({ id: null, tipo: "PAYMENT", data: null, cobranca: null, situacao: null });
    expect(avisoDaPicPay({ ...AVISO, data: { ...AVISO.data, merchantChargeId: "com espaço", status: 1 } })).toMatchObject({ cobranca: null, situacao: null });
    expect(avisoDaPicPay({ ...AVISO, data: [AVISO.data] })).toMatchObject({ cobranca: null, situacao: null });
    expect(avisoDaPicPay({ ...AVISO, id: "x".repeat(101) })?.id).toBeNull();
    for (const ruim of [null, [], "aviso", 1]) expect(avisoDaPicPay(ruim), JSON.stringify(ruim)).toBeNull();
  });
});

describe("POST /api/pagamentos/picpay", () => {
  it("repassa ao banco o token e só os cinco campos (nada do pagador); guardado ou repetido, responde 200", async () => {
    const r = await POST(pedido(JSON.stringify(AVISO)));
    expect(r.status).toBe(200);
    expect(r.headers.get("cache-control")).toBe("no-store");
    expect(await r.json()).toEqual({ ok: true, aviso: "guardado" });
    expect(cenario.chamadas).toEqual([["picpay_aviso_receber", { p_token: TOKEN, p_aviso: ESPERADO }]]);
    expect(JSON.stringify(cenario.chamadas)).not.toContain("Pagador");
    cenario.resposta = { data: "repetido", error: null };
    expect((await POST(pedido(JSON.stringify(AVISO)))).status).toBe(200);
  });

  it("sem o token (ou fora da forma), 401 sem ir ao banco; corpo que não é JSON de objeto, 400 sem ir ao banco; grande demais, 413", async () => {
    const semToken: Record<string, string>[] = [{}, { authorization: "curto" }, { authorization: `Bearer ${TOKEN}` }, { "asaas-access-token": "a".repeat(40) }];
    for (const cabecalhos of semToken) {
      expect((await POST(pedido(JSON.stringify(AVISO), cabecalhos))).status, JSON.stringify(cabecalhos)).toBe(401);
    }
    for (const corpo of ["não é json", "[]", "\"PAYMENT\"", "null", ""]) {
      expect((await POST(pedido(corpo))).status, corpo).toBe(400);
    }
    expect((await POST(pedido("{}", { authorization: TOKEN, "content-length": String(TAMANHO_MAXIMO_DO_AVISO_DA_PICPAY + 1) }))).status).toBe(413);
    expect((await POST(pedido(" ".repeat(TAMANHO_MAXIMO_DO_AVISO_DA_PICPAY + 1)))).status).toBe(413);
    expect(cenario.chamadas).toEqual([]);
  });

  it("o que o banco recusa: o token que não confere, 401; o aviso fora do formato, 400; banco fora do ar ou sem a função, 503", async () => {
    const silencio = [vi.spyOn(console, "warn").mockImplementation(() => undefined), vi.spyOn(console, "error").mockImplementation(() => undefined)];
    for (const [codigo, status] of [["42501", 401], ["22023", 400], ["PGRST202", 503], ["08006", 503]] as const) {
      cenario.resposta = { data: null, error: { code: codigo } };
      expect((await POST(pedido(JSON.stringify(AVISO)))).status, codigo).toBe(status);
    }
    cenario.semBanco = true;
    expect((await POST(pedido(JSON.stringify(AVISO)))).status).toBe(503);
    // Nada do aviso nem do token vai para o log: só o status e o código do erro.
    const escrito = JSON.stringify(silencio.flatMap((s) => s.mock.calls));
    expect(escrito).not.toContain(TOKEN);
    expect(escrito).not.toContain(COBRANCA);
    for (const s of silencio) s.mockRestore();
  });

  it("muitos pedidos seguidos do mesmo endereço: 429 (a conferência do worker acha o pagamento mesmo sem o aviso); outro endereço segue", async () => {
    cenario.endereco = "203.0.113.98";
    for (let i = 0; i < 300; i++) await POST(pedido("não é json"));
    expect((await POST(pedido(JSON.stringify(AVISO)))).status).toBe(429);
    cenario.endereco = "203.0.113.97";
    expect((await POST(pedido(JSON.stringify(AVISO)))).status).toBe(200);
  });
});
