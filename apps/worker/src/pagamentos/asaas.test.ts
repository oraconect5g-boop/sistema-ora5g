// O cliente da Asaas (lote PAY-014a) contra um servidor HTTP local (127.0.0.1) no papel da Asaas, com o transporte de
// verdade: os caminhos, os cabeçalhos, o corpo e cada tipo de resposta, como a documentação oficial descreve. Chave, links e
// pagamentos FICTÍCIOS; nada sai da máquina.
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

import { ambienteDaChaveDaAsaas } from "@ora5g/dominio/integracoes";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { conferirAutorizacaoPix, conferirInstrucaoPix, conferirAvisoPix, enviarPixCarteira, processarAdesaoTeste } from "./pix-carteira.ts";
import { transporteHttp } from "../connect/transporte.ts";
import type { SupabaseClient } from "@supabase/supabase-js";
import { bancoPixCarteira } from "../supabase.ts";
import { centavosDe, ClienteAsaas, EVENTOS_DO_AVISO, lerPagamentoDaAsaas, MOTIVO_DA_PROCURA, situacaoDaAsaas } from "./asaas.ts";

const CHAVE = "$aact_hmlg_000000000000ChaveFicticiaDoTeste";
type Pedido = { metodo: string; caminho: string; cabecalhos: IncomingMessage["headers"]; corpo: unknown };
const recebidos: Pedido[] = [];
let responder: (req: IncomingMessage, res: ServerResponse) => void = () => undefined;
let servidor: Server;
let base = "";
const json = (status: number, dados: unknown) => (_: IncomingMessage, res: ServerResponse) => {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(dados));
};

beforeAll(async () => {
  servidor = createServer((req, res) => {
    let corpo = "";
    req.on("data", (c: Buffer) => { corpo += c.toString("utf8"); });
    req.on("end", () => {
      recebidos.push({ metodo: req.method ?? "", caminho: req.url ?? "", cabecalhos: req.headers, corpo: corpo ? JSON.parse(corpo) : undefined });
      responder(req, res);
    });
  });
  await new Promise<void>((pronto) => servidor.listen(0, "127.0.0.1", pronto));
  base = `http://127.0.0.1:${(servidor.address() as AddressInfo).port}/v3`;
});
afterAll(async () => { await new Promise((fim) => servidor.close(fim)); });
beforeEach(() => { recebidos.length = 0; });
const cliente = (tempo = 2_000) => new ClienteAsaas(transporteHttp(base, tempo, "Asaas"), CHAVE);
const LINK = { referencia: "00000000-0000-4000-8000-0000000000p1", nome: "Pedido ABC234 na Ora 5G", valorCentavos: 7_990, venceEm: "2026-11-25", retorno: "https://ora5g.com.br/loja/pedido?codigo=ABC234" };

describe("o formato da Asaas (PAY-014a)", () => {
  it("a situação no formato comum: só RECEIVED e CONFIRMED pagam; o removido conta como cancelado; o resto é desconhecido", () => {
    expect(["RECEIVED", "CONFIRMED"].map((s) => situacaoDaAsaas(s, false))).toEqual(["pago", "pago"]);
    expect(["PENDING", "OVERDUE", "AWAITING_RISK_ANALYSIS"].map((s) => situacaoDaAsaas(s, false))).toEqual(["pendente", "pendente", "pendente"]);
    expect(situacaoDaAsaas("REFUNDED", false)).toBe("estornado");
    expect(situacaoDaAsaas("RECEIVED", true)).toBe("cancelado");
    for (const s of ["REFUND_IN_PROGRESS", "CHARGEBACK_REQUESTED", "RECEIVED_IN_CASH", "DUNNING_REQUESTED", "QUALQUER"]) expect(situacaoDaAsaas(s, false), s).toBe("desconhecida");
  });

  // AUD-f (auditoria de e7f55b2): cada situação com o seu motivo; o estorno parcial não passa como pago. Pagamentos FICTÍCIOS
  // na forma da documentação da Asaas (lida em 26/11): status, value, netValue, refunds e chargeback.
  it("AUD-f: o pagamento lido inteiro: o estorno parcial, o estorno em andamento, a contestação, o recebido em dinheiro e a negativação não pagam", () => {
    const pago = { status: "RECEIVED", value: 79.9, netValue: 78.91 };
    expect(lerPagamentoDaAsaas(pago)).toEqual({ situacao: "pago", status: "RECEIVED", liquido_centavos: 7_891, estornado_centavos: 0 });
    expect(lerPagamentoDaAsaas({ ...pago, refunds: [{ status: "DONE", value: 20 }, { status: "CANCELLED", value: 5 }] }))
      .toEqual({ situacao: "desconhecida", motivo: "estorno_parcial", status: "RECEIVED", liquido_centavos: 7_891, estornado_centavos: 2_000 });
    expect(lerPagamentoDaAsaas({ ...pago, status: "CONFIRMED", refunds: [{ status: "AWAITING_CUSTOMER_EXTERNAL_AUTHORIZATION", value: 79.9 }] }))
      .toMatchObject({ situacao: "desconhecida", motivo: "estorno_em_andamento" });
    for (const status of ["REFUND_REQUESTED", "REFUND_IN_PROGRESS"]) expect(lerPagamentoDaAsaas({ ...pago, status }), status).toMatchObject({ motivo: "estorno_em_andamento" });
    for (const status of ["CHARGEBACK_REQUESTED", "CHARGEBACK_DISPUTE", "AWAITING_CHARGEBACK_REVERSAL"]) expect(lerPagamentoDaAsaas({ ...pago, status }), status).toMatchObject({ motivo: "contestacao" });
    expect(lerPagamentoDaAsaas({ ...pago, chargeback: { status: "IN_DISPUTE", value: 79.9 } })).toMatchObject({ situacao: "desconhecida", motivo: "contestacao" });
    expect(lerPagamentoDaAsaas({ ...pago, chargeback: { status: "REVERSED", value: 79.9 } })).toMatchObject({ situacao: "pago" });
    expect(lerPagamentoDaAsaas({ ...pago, status: "RECEIVED_IN_CASH" })).toMatchObject({ motivo: "recebido_em_dinheiro" });
    for (const status of ["DUNNING_REQUESTED", "DUNNING_RECEIVED"]) expect(lerPagamentoDaAsaas({ ...pago, status })).toMatchObject({ motivo: "negativacao" });
    expect(lerPagamentoDaAsaas({ ...pago, status: "REFUNDED", refunds: [{ status: "DONE", value: 79.9 }] })).toEqual({ situacao: "estornado", status: "REFUNDED", liquido_centavos: 7_891, estornado_centavos: 7_990 });
    expect(lerPagamentoDaAsaas({ status: "status fora do padrão" })).toEqual({ situacao: "desconhecida", estornado_centavos: 0 });
    // O caixa (o Pix e o cartão pela Asaas) usa a mesma leitura: o pago com estorno parcial não paga lá também.
    expect(situacaoDaAsaas("RECEIVED", false, { refunds: [{ status: "DONE", value: 1 }] })).toBe("desconhecida");
  });

  it("os centavos: reais com até dois decimais; o resto é nulo", () => {
    expect([79.9, 100.9, 0.01, 1234.56, 0].map(centavosDe)).toEqual([7_990, 10_090, 1, 123_456, 0]);
    expect([1.234, -1, "79.90", Number.NaN, null].map(centavosDe)).toEqual([null, null, null, null, null]);
  });

  it("o ambiente sai do começo da chave (a de teste começa com $aact_hmlg_, a de produção com $aact_prod_; 14/12: @ora5g/dominio/integracoes)", () => {
    expect(ambienteDaChaveDaAsaas(CHAVE)).toBe("sandbox");
    expect(ambienteDaChaveDaAsaas("$aact_prod_000000000000ChaveFicticiaDoTeste")).toBe("producao");
    expect(ambienteDaChaveDaAsaas("$aact_hmlg_curta")).toBeNull();
  });
});

describe("o link de pagamento (PAY-014a)", () => {
  it("cria com Pix, uma venda só, até o dia do vencimento, com o nosso identificador; manda a chave e o User-Agent", async () => {
    responder = json(200, { id: "lnk_291089675759", url: "https://sandbox.asaas.com/c/291089675759", active: true });
    expect(await cliente().criarLink(LINK)).toEqual({ tipo: "criado", link: { id: "lnk_291089675759", url: "https://sandbox.asaas.com/c/291089675759" } });
    expect(recebidos).toHaveLength(1);
    expect(recebidos[0]).toMatchObject({ metodo: "POST", caminho: "/v3/paymentLinks" });
    expect(recebidos[0]?.cabecalhos.access_token).toBe(CHAVE);
    expect(recebidos[0]?.cabecalhos["user-agent"]).toBe("Ora5G-Plataforma/1.0");
    expect(recebidos[0]?.corpo).toEqual({
      name: "Pedido ABC234 na Ora 5G", billingType: "PIX", chargeType: "DETACHED", value: 79.9, endDate: "2026-11-25",
      externalReference: LINK.referencia, limit: 1, notificationEnabled: false,
      callback: { successUrl: "https://ora5g.com.br/loja/pedido?codigo=ABC234", autoRedirect: false },
    });
  });

  it("a recusa (4xx) para de vez; o 429 e a falta de conexão podem repetir; o 5xx, o tempo esgotado e a resposta fora da forma pedem procurar antes", async () => {
    responder = json(400, { errors: [{ code: "invalid_value", description: "Valor inválido" }] });
    expect(await cliente().criarLink(LINK)).toEqual({ tipo: "recusado", motivo: "a Asaas respondeu 400" });
    responder = json(429, { errors: [] });
    expect(await cliente().criarLink(LINK)).toEqual({ tipo: "falha", motivo: "a Asaas respondeu 429" });
    responder = json(500, {});
    expect(await cliente().criarLink(LINK)).toEqual({ tipo: "desconhecido", motivo: "a Asaas respondeu 500" });
    responder = json(200, { id: "lnk_1", url: "http://inseguro.invalid/c/1" });
    expect(await cliente().criarLink(LINK)).toEqual({ tipo: "desconhecido", motivo: "resposta da Asaas fora da forma" });
    responder = () => undefined;
    expect((await cliente(300).criarLink(LINK)).tipo).toBe("desconhecido");
    const fechado = createServer();
    await new Promise<void>((pronto) => fechado.listen(0, "127.0.0.1", pronto));
    const porta = (fechado.address() as AddressInfo).port;
    await new Promise((fim) => fechado.close(fim));
    const semConexao = new ClienteAsaas(transporteHttp(`http://127.0.0.1:${porta}/v3`, 2_000, "Asaas"), CHAVE);
    expect(await semConexao.criarLink(LINK)).toMatchObject({ tipo: "falha", motivo: expect.stringContaining("sem conexão com a Asaas") });
  });

  it("desativa com active falso (o que a Asaas não acha conta como desativado)", async () => {
    responder = json(200, { id: "lnk_certo", active: false });
    expect(await cliente().desativarLink("lnk_certo")).toBe(true);
    expect(recebidos.at(-1)).toMatchObject({ metodo: "PUT", caminho: "/v3/paymentLinks/lnk_certo", corpo: { active: false } });
    responder = json(404, {});
    expect(await cliente().desativarLink("lnk_sumido")).toBe(true);
    responder = json(500, {});
    expect(await cliente().desativarLink("lnk_certo")).toBe(false);
    expect(await cliente().desativarLink("../x")).toBe(false);
  });
});

describe("a procura do link pela referência, lida inteira (PAY-014, 015b e 015c)", () => {
  const ref = LINK.referencia;
  const exato = (id: string, extra: Record<string, unknown> = {}) =>
    ({ id, url: `https://sandbox.asaas.com/c/${id}`, externalReference: ref, active: true, deleted: false, ...extra });
  const outro = (id: string) => ({ id, url: `https://sandbox.asaas.com/c/${id}`, externalReference: "outra-referencia", active: true, deleted: false });
  /** Responde cada página pelo offset pedido: `paginas[offset / 100]`, com o envelope que o teste quiser. */
  const porPagina = (paginas: Record<string, unknown>[]) => (req: IncomingMessage, res: ServerResponse) => {
    const offset = Number(new URL(req.url ?? "", "http://x").searchParams.get("offset"));
    json(200, paginas[offset / 100] ?? { object: "list", hasMore: false, totalCount: 0, data: [] })(req, res);
  };
  const cheia = (pagina: number, total: number, extra: unknown[] = []) =>
    ({ object: "list", hasMore: true, totalCount: total, limit: 100, offset: pagina * 100,
      data: [...extra, ...Array.from({ length: 100 - extra.length }, (_, i) => outro(`lnk_p${pagina}_${i}`))] });

  it("um link só, ativo: reutiliza; o pedido leva includeDeleted, limit 100 e offset", async () => {
    responder = json(200, { object: "list", hasMore: false, totalCount: 2, limit: 100, offset: 0, data: [outro("lnk_outro"), exato("lnk_certo")] });
    expect(await cliente().procurarLink(ref)).toEqual({ id: "lnk_certo", url: "https://sandbox.asaas.com/c/lnk_certo" });
    expect(recebidos.map((p) => [p.metodo, p.caminho])).toEqual([["GET", `/v3/paymentLinks?externalReference=${ref}&includeDeleted=true&limit=100&offset=0`]]);
  });

  it("nenhum exato em todas as páginas: nulo (só então cria); o exato numa página posterior é achado", async () => {
    responder = porPagina([cheia(0, 150), { object: "list", hasMore: false, totalCount: 150, data: Array.from({ length: 50 }, (_, i) => outro(`lnk_f${i}`)) }]);
    expect(await cliente().procurarLink(ref)).toBeNull();
    expect(recebidos).toHaveLength(2);
    recebidos.length = 0;
    responder = porPagina([cheia(0, 101), { object: "list", hasMore: false, totalCount: 101, data: [exato("lnk_depois")] }]);
    expect(await cliente().procurarLink(ref)).toEqual({ id: "lnk_depois", url: "https://sandbox.asaas.com/c/lnk_depois" });
    expect(recebidos.map((p) => p.caminho.endsWith("offset=100"))).toEqual([false, true]);
  });

  it("exato apagado, inativo, sem o campo, com URL fora da forma, ou dois exatos: ambíguo (não cria)", async () => {
    for (const [nome, data] of [
      ["apagado", [exato("lnk_a", { deleted: true })]],
      ["inativo", [exato("lnk_a", { active: false })]],
      ["sem deleted", [exato("lnk_a", { deleted: undefined })]],
      ["sem active", [exato("lnk_a", { active: undefined })]],
      ["URL insegura", [exato("lnk_a", { url: "http://inseguro.invalid/c/1" })]],
      ["dois exatos", [exato("lnk_a"), exato("lnk_b")]],
      ["um válido e um apagado", [exato("lnk_a"), exato("lnk_b", { deleted: true })]],
    ] as const) {
      responder = json(200, { object: "list", hasMore: false, totalCount: data.length, data });
      expect(await cliente().procurarLink(ref), nome).toBe("ambiguo");
    }
    // dois exatos em páginas diferentes também
    responder = porPagina([cheia(0, 101, [exato("lnk_a")]), { object: "list", hasMore: false, totalCount: 101, data: [exato("lnk_b")] }]);
    expect(await cliente().procurarLink(ref)).toBe("ambiguo");
  });

  it("leitura incompleta ou fora da forma: falha (nunca nulo)", async () => {
    const casos: [string, (req: IncomingMessage, res: ServerResponse) => void][] = [
      ["HTTP 503", json(503, {})],
      ["sem data", json(200, { object: "list", hasMore: false, totalCount: 0 })],
      ["sem hasMore", json(200, { object: "list", totalCount: 0, data: [] })],
      ["hasMore texto", json(200, { object: "list", hasMore: "false", totalCount: 0, data: [] })],
      ["sem totalCount", json(200, { object: "list", hasMore: false, data: [] })],
      ["totalCount maior que o lido", json(200, { object: "list", hasMore: false, totalCount: 3, data: [outro("lnk_1")] })],
      ["offset errado", json(200, { object: "list", hasMore: false, totalCount: 0, offset: 100, data: [] })],
      ["limit errado", json(200, { object: "list", hasMore: false, totalCount: 0, limit: 10, data: [] })],
      ["item sem id", json(200, { object: "list", hasMore: false, totalCount: 1, data: [{ externalReference: ref }] })],
      ["item que não é objeto", json(200, { object: "list", hasMore: false, totalCount: 1, data: ["lnk_1"] })],
      ["ID repetido na página", json(200, { object: "list", hasMore: false, totalCount: 2, data: [outro("lnk_1"), outro("lnk_1")] })],
      ["página do meio vazia", porPagina([cheia(0, 250), { object: "list", hasMore: true, totalCount: 250, data: [] }])],
      ["página do meio curta", porPagina([cheia(0, 250), { object: "list", hasMore: true, totalCount: 250, data: [outro("lnk_x")] }])],
      ["totalCount muda", porPagina([cheia(0, 150), { object: "list", hasMore: false, totalCount: 151, data: Array.from({ length: 51 }, (_, i) => outro(`lnk_m${i}`)) }])],
      ["ID repetido entre páginas", porPagina([cheia(0, 101), { object: "list", hasMore: false, totalCount: 101, data: [outro("lnk_p0_0")] }])],
    ];
    for (const [nome, resposta] of casos) {
      responder = resposta;
      expect(await cliente().procurarLink(ref), nome).toBe("falha");
    }
  });

  it("lista vazia e completa (totalCount 0, sem mais): nulo", async () => {
    responder = json(200, { object: "list", hasMore: false, totalCount: 0, limit: 100, offset: 0, data: [] });
    expect(await cliente().procurarLink(ref)).toBeNull();
  });

  it("referência ausente, nula, numérica, vazia ou só espaços num item: falha (não conta como de outro pedido)", async () => {
    for (const [nome, item] of [
      ["ausente", { id: "lnk_a", url: "https://sandbox.asaas.com/c/a", active: true, deleted: false }],
      ["nula", { ...outro("lnk_a"), externalReference: null }],
      ["número", { ...outro("lnk_a"), externalReference: 123 }],
      ["vazia", { ...outro("lnk_a"), externalReference: "" }],
      ["só espaços", { ...outro("lnk_a"), externalReference: "   " }],
    ] as const) {
      responder = json(200, { object: "list", hasMore: false, totalCount: 1, data: [item] });
      expect(await cliente().procurarLink(ref), nome).toBe("falha");
    }
  });

  it("falha HTTP numa página do meio: falha, mesmo com a primeira cheia e sem o exato", async () => {
    responder = (req, res) => {
      const offset = new URL(req.url ?? "", "http://x").searchParams.get("offset");
      json(offset === "0" ? 200 : 503, offset === "0" ? cheia(0, 150) : {})(req, res);
    };
    expect(await cliente().procurarLink(ref)).toBe("falha");
    expect(recebidos).toHaveLength(2);
  });

  it("os motivos cabem no que o banco guarda (120 caracteres) e a falha diz que a consulta ficou inconclusiva", () => {
    for (const motivo of Object.values(MOTIVO_DA_PROCURA)) expect(motivo.length, motivo).toBeLessThanOrEqual(120);
    expect(MOTIVO_DA_PROCURA.falha).toContain("inconclusiva");
  });

  it("cinco páginas cheias e ainda hasMore: falha (o teto não vira ausência)", async () => {
    responder = porPagina(Array.from({ length: 6 }, (_, p) => cheia(p, 1_000)));
    expect(await cliente().procurarLink(ref)).toBe("falha");
    expect(recebidos).toHaveLength(5);
  });
});

describe("o pagamento e o aviso (PAY-014a)", () => {
  it("consulta o pagamento pelo id do aviso, no formato comum; 404 é nulo; outra resposta é falha", async () => {
    responder = json(200, { object: "payment", id: "pay_1", status: "RECEIVED", value: 79.9, paymentLink: "lnk_291089675759", deleted: false });
    expect(await cliente().consultarPagamento("pay_1")).toEqual({ id_no_provedor: "pay_1", link: "lnk_291089675759", valor_centavos: 7_990, situacao: "pago",
      status: "RECEIVED", estornado_centavos: 0 });
    // AUD-f: o líquido e o estorno parcial vão para a conciliação; o estorno maior que o pagamento é desconhecido.
    responder = json(200, { object: "payment", id: "pay_1", status: "RECEIVED", value: 79.9, netValue: 78.91, paymentLink: "lnk_291089675759", deleted: false,
      refunds: [{ status: "DONE", value: 10 }] });
    expect(await cliente().consultarPagamento("pay_1")).toEqual({ id_no_provedor: "pay_1", link: "lnk_291089675759", valor_centavos: 7_990, situacao: "desconhecida",
      motivo: "estorno_parcial", status: "RECEIVED", liquido_centavos: 7_891, estornado_centavos: 1_000 });
    responder = json(200, { object: "payment", id: "pay_1", status: "RECEIVED", value: 79.9, paymentLink: "lnk_291089675759", refunds: [{ status: "DONE", value: 90 }] });
    expect(await cliente().consultarPagamento("pay_1")).toMatchObject({ situacao: "desconhecida", estornado_centavos: 0 });
    expect(recebidos[0]).toMatchObject({ metodo: "GET", caminho: "/v3/payments/pay_1" });
    responder = json(200, { object: "payment", id: "pay_1", status: "PENDING", value: 79.9, paymentLink: "lnk_291089675759", deleted: true });
    expect((await cliente().consultarPagamento("pay_1"))).toMatchObject({ situacao: "cancelado" });
    responder = json(404, {});
    expect(await cliente().consultarPagamento("pay_1")).toBeNull();
    for (const ruim of [{ id: "pay_2", status: "RECEIVED", value: 79.9, paymentLink: "lnk_1" }, { id: "pay_1", status: "RECEIVED", value: "79.9", paymentLink: "lnk_1" },
      { id: "pay_1", status: "RECEIVED", value: 79.9 }]) {
      responder = json(200, ruim);
      expect(await cliente().consultarPagamento("pay_1"), JSON.stringify(ruim)).toBe("falha");
    }
    expect(await cliente().consultarPagamento("../x")).toBeNull();
  });

  it("registra o aviso com o token, o e-mail, os eventos dos pagamentos e a entrega em ordem", async () => {
    responder = json(200, { id: "bbf67496-1379-4b6d-a348-fd5fa229f1c", name: "Ora 5G: pagamentos do site", hasAuthToken: true });
    const token = "token-ficticio-do-aviso-da-asaas-0123456789abcdef";
    expect(await cliente().registrarAviso({ url: "https://ora5g.com.br/api/pagamentos/asaas", token, email: "pagamentos@exemplo.invalid" }))
      .toEqual({ id: "bbf67496-1379-4b6d-a348-fd5fa229f1c" });
    expect(recebidos[0]).toMatchObject({ metodo: "POST", caminho: "/v3/webhooks" });
    expect(recebidos[0]?.corpo).toEqual({
      name: "Ora 5G: pagamentos do site", url: "https://ora5g.com.br/api/pagamentos/asaas", email: "pagamentos@exemplo.invalid", enabled: true,
      interrupted: false, apiVersion: 3, authToken: token, sendType: "SEQUENTIALLY", events: [...EVENTOS_DO_AVISO],
    });
    const pix = { url: "https://ora5g.com.br/api/pagamentos/asaas", token, email: "pagamentos@exemplo.invalid", autorizacoesPix: true };
    await cliente().registrarAviso(pix);
    const eventos = (recebidos[1]?.corpo as { events:string[] }).events;
    expect(eventos).toHaveLength(EVENTOS_DO_AVISO.length + 9);
    responder = json(200,{id:"wh_1",url:pix.url,enabled:true,interrupted:false,events:eventos});
    expect(await cliente().eventosPixInscritos("wh_1",pix.url)).toBe(true);
    responder = json(200, { id:"wh_1", url:pix.url, enabled:true, interrupted:false,
      events:eventos.filter(e => !e.includes("PAYMENT_INSTRUCTION")) });
    expect(await cliente().eventosPixInscritos("wh_1",pix.url)).toBe("faltam_instrucoes");
    responder = json(200,{id:"wh_1",url:pix.url,enabled:true,interrupted:false,events:EVENTOS_DO_AVISO});
    expect(await cliente().eventosPixInscritos("wh_1",pix.url)).toBe(false);
    expect(recebidos.slice(2).every(x => x.metodo === "GET")).toBe(true);
    responder = json(400, {});
    expect(await cliente().registrarAviso({ url: "https://ora5g.com.br/api/pagamentos/asaas", token, email: "x@exemplo.invalid" })).toEqual({ falha: "a Asaas respondeu 400" });
  });
});

// PAY-015a (25/11/2026): o Pix pela Asaas no caixa: a chave Pix ativa, o QR estático com valor, as cobranças do QR e a
// exclusão, como a documentação oficial descreve (lida em 25/11). QR e cobranças FICTÍCIOS.
describe("o Pix do caixa na Asaas (PAY-015a)", () => {
  const IMAGEM = "iVBORw0KGgo".padEnd(400, "A");
  const COPIA = "00020126580014br.gov.bcb.pix0136ficticio-0000-4000-8000-0000000000005204000053039865802BR5925ORA5G6009CURITIBA6304ABCD";
  const QR = { referencia: "00000000-0000-4000-8000-0000000000q1", chavePix: "b6295ee1-f054-47d1-9e90-ee57b74f60d9", valorCentavos: 7_990,
    descricao: "Venda nº 12 na Ora 5G", validadeSegundos: 1_800 };

  it("a chave Pix ativa da conta: a primeira ACTIVE; sem nenhuma, nulo; sem resposta, falha", async () => {
    responder = json(200, { data: [{ id: "k1", key: "b6295ee1-f054-47d1-9e90-ee57b74f60d9", type: "EVP", status: "ACTIVE", canBeDeleted: true }] });
    expect(await cliente().chavePixAtiva()).toBe("b6295ee1-f054-47d1-9e90-ee57b74f60d9");
    expect(recebidos[0]).toMatchObject({ metodo: "GET", caminho: "/v3/pix/addressKeys?status=ACTIVE&limit=10" });
    expect(recebidos[0]?.cabecalhos.access_token).toBe(CHAVE);
    responder = json(200, { data: [{ id: "k2", key: "x", type: "EVP", status: "AWAITING_ACTIVATION" }] });
    expect(await cliente().chavePixAtiva()).toBeNull();
    responder = json(500, {});
    expect(await cliente().chavePixAtiva()).toBe("falha");
  });

  it("o QR estático: o valor em reais, um pagamento só, a validade e o nosso identificador; cada resposta no seu tipo", async () => {
    responder = json(200, { id: "9bea9bcd126b45c7939960f577be84d6", encodedImage: IMAGEM, payload: COPIA, allowsMultiplePayments: false,
      expirationDate: "2026-11-25 14:20:50", externalReference: QR.referencia, description: QR.descricao });
    expect(await cliente().criarQrEstatico(QR)).toEqual({ tipo: "criado", qr: { id: "9bea9bcd126b45c7939960f577be84d6", copiaECola: COPIA, imagem: IMAGEM } });
    expect(recebidos[0]).toMatchObject({ metodo: "POST", caminho: "/v3/pix/qrCodes/static", corpo: {
      addressKey: QR.chavePix, description: QR.descricao, value: 79.9, format: "ALL", expirationSeconds: 1_800, allowsMultiplePayments: false,
      externalReference: QR.referencia } });
    responder = json(400, { errors: [{ code: "invalid_value", description: "Valor inválido" }] });
    expect(await cliente().criarQrEstatico(QR)).toEqual({ tipo: "recusado", motivo: "a Asaas respondeu 400" });
    responder = json(429, {});
    expect(await cliente().criarQrEstatico(QR)).toEqual({ tipo: "falha", motivo: "a Asaas respondeu 429" });
    responder = json(502, {});
    expect(await cliente().criarQrEstatico(QR)).toEqual({ tipo: "desconhecido", motivo: "a Asaas respondeu 502" });
    responder = json(200, { id: "qr com espaço", encodedImage: IMAGEM, payload: COPIA });
    expect(await cliente().criarQrEstatico(QR)).toEqual({ tipo: "desconhecido", motivo: "resposta da Asaas fora da forma" });
  });

  it("aceita imagem ou payload sozinho; recusa os dois ausentes ou qualquer formato fornecido inválido",async()=>{
    for (const [corpo,esperado] of [
      [{id:"qr_payload",payload:COPIA},{id:"qr_payload",copiaECola:COPIA,imagem:null}],
      [{id:"qr_imagem",encodedImage:IMAGEM},{id:"qr_imagem",copiaECola:null,imagem:IMAGEM}],
    ]) {responder=json(200,corpo);expect(await cliente().criarQrEstatico(QR)).toEqual({tipo:"criado",qr:esperado});}
    for(const corpo of [{id:"qr_vazio"},{id:"qr_vazio",payload:null,encodedImage:null},
      {id:"qr_ruim",payload:COPIA,encodedImage:"!"},{id:"qr_ruim",encodedImage:IMAGEM,payload:"x"},
      {id:"qr_ruim",payload:""},{id:"qr_ruim",payload:123}]){
      responder=json(200,corpo);expect((await cliente().criarQrEstatico(QR)).tipo).toBe("desconhecido");
    }
  });

  it("as cobranças do QR: paga, estornada, nenhuma, pendente e divergências", async () => {
    const cobranca = (id: string, status: string, value = 79.9) => ({ object: "payment", id, status, value, billingType: "PIX", pixQrCodeId: "qr1", deleted: false });
    const lista = (data: unknown[]) => json(200,{ object:"list",hasMore:false,totalCount:data.length,data });
    responder = lista([cobranca("pay_1","RECEIVED")]);
    expect(await cliente().cobrancasDoQr("qr1")).toEqual({ situacao:"pago",id_no_provedor:"pay_1",valor_centavos:7_990 });
    expect(recebidos[0]).toMatchObject({ metodo:"GET",caminho:"/v3/payments?pixQrCodeId=qr1&limit=10" });
    responder = lista([cobranca("pay_1","REFUNDED")]);
    expect(await cliente().cobrancasDoQr("qr1")).toEqual({ situacao:"estornado",id_no_provedor:"pay_1",valor_centavos:7_990 });
    responder = lista([]);
    expect(await cliente().cobrancasDoQr("qr1")).toEqual({ situacao: "nenhum" });
    responder = lista([cobranca("pay_1", "PENDING")]);
    expect(await cliente().cobrancasDoQr("qr1")).toBe("pendente");
    for (const data of [
      [cobranca("pay_1","PENDING"),{...cobranca("pay_9","RECEIVED"),pixQrCodeId:"outro"}],
      [cobranca("pay_1","RECEIVED"),cobranca("pay_2","RECEIVED")],
      [cobranca("pay_1","CHARGEBACK_REQUESTED")],
      [null],[{...cobranca("pay_1","RECEIVED"),id:"ruim com espaço"}],
    ]) {responder=lista(data);expect(await cliente().cobrancasDoQr("qr1")).toEqual({situacao:"desconhecida"});}
    responder=json(503,{});expect(await cliente().cobrancasDoQr("qr1")).toBe("falha");
  });

  it("consulta a segunda página antes de afirmar ausência ou pagamento único", async () => {
    const cobranca=(i:number,status="PENDING")=>({id:"pay_"+i,status,value:79.9,pixQrCodeId:"qr1",deleted:false});
    const primeira=Array.from({length:10},(_,i)=>cobranca(i));
    responder=(req,res)=>req.url?.includes("offset=10")
      ?json(200,{data:[cobranca(10,"RECEIVED")],totalCount:11,hasMore:false,limit:10,offset:10})(req,res)
      :json(200,{data:primeira,totalCount:11,hasMore:true,limit:10,offset:0})(req,res);
    expect(await cliente().cobrancasDoQr("qr1")).toEqual({situacao:"pago",id_no_provedor:"pay_10",valor_centavos:7990});
    expect(recebidos.map(r=>r.caminho)).toEqual(["/v3/payments?pixQrCodeId=qr1&limit=10","/v3/payments?pixQrCodeId=qr1&limit=10&offset=10"]);
    primeira[0]=cobranca(0,"RECEIVED");
    expect(await cliente().cobrancasDoQr("qr1")).toEqual({situacao:"desconhecida"});
  });

  it("página incompleta, total instável ou identidade repetida nunca significam ausência",async()=>{
    const primeira=Array.from({length:10},(_,i)=>({id:"pay_"+i,status:"PENDING",value:79.9,pixQrCodeId:"qr1",deleted:false}));
    for(const corpo of [
      {data:[]},{data:[],totalCount:1,hasMore:false},{data:[],totalCount:11,hasMore:true},
      {data:primeira,totalCount:11,hasMore:false},{data:[],totalCount:0,hasMore:"false"},
    ]){responder=json(200,corpo);expect(await cliente().cobrancasDoQr("qr1")).toEqual({situacao:"desconhecida"});}
    for(const segunda of [
      {data:[primeira[0]],totalCount:11,hasMore:false},
      {data:[],totalCount:10,hasMore:false},
      {data:[{...primeira[0],id:"pay_10"}],totalCount:11,hasMore:false,offset:0},
    ]) {
      responder=(req,res)=>json(200,req.url?.includes("offset=10")?segunda:{data:primeira,totalCount:11,hasMore:true})(req,res);
      expect(await cliente().cobrancasDoQr("qr1")).toEqual({situacao:"desconhecida"});
    }
    responder=(req,res)=>req.url?.includes("offset=10")?json(503,{})(req,res):json(200,{data:primeira,totalCount:11,hasMore:true})(req,res);
    expect(await cliente().cobrancasDoQr("qr1")).toBe("falha");
  });

  it("excluir o QR: o DELETE; o que a Asaas não acha conta como excluído", async () => {
    responder = json(200, { id: "9bea9bcd126b45c7939960f577be84d6", deleted: true });
    expect(await cliente().excluirQr("9bea9bcd126b45c7939960f577be84d6")).toBe(true);
    expect(recebidos[0]).toMatchObject({ metodo: "DELETE", caminho: "/v3/pix/qrCodes/static/9bea9bcd126b45c7939960f577be84d6" });
    responder = json(404, {});
    expect(await cliente().excluirQr("qr2")).toBe(true);
    responder = json(500, {});
    expect(await cliente().excluirQr("qr3")).toBe(false);
    expect(await cliente().excluirQr("qr com espaço")).toBe(false);
  });
});

describe("o cartão do caixa na Asaas (PAY-015b)", () => {
  it("o link no cartão: avulso, uma venda só, sem aviso ao cliente e com o nosso identificador; a resposta fora da forma é desconhecida", async () => {
    responder = json(200, { id: "lnk_cartao_1", url: "https://sandbox.asaas.com/c/lnk_cartao_1", active: true });
    expect(await cliente().criarLinkDoCartao({ referencia: "00000000-0000-4000-8000-0000000000c1", nome: "Venda nº 12 na Ora 5G", valorCentavos: 7_990, venceEm: "2026-11-26" }))
      .toEqual({ tipo: "criado", link: { id: "lnk_cartao_1", url: "https://sandbox.asaas.com/c/lnk_cartao_1" } });
    expect(recebidos[0]).toMatchObject({ metodo: "POST", caminho: "/v3/paymentLinks", corpo: {
      name: "Venda nº 12 na Ora 5G", billingType: "CREDIT_CARD", chargeType: "DETACHED", value: 79.9, endDate: "2026-11-26",
      externalReference: "00000000-0000-4000-8000-0000000000c1", limit: 1, notificationEnabled: false } });
    expect((recebidos[0]?.corpo as Record<string, unknown>).callback).toBeUndefined();
    responder = json(200, { id: "lnk_cartao_2", url: "http://sem-https.invalid/x" });
    expect((await cliente().criarLinkDoCartao({ referencia: "r", nome: "n", valorCentavos: 100, venceEm: "2026-11-26" })).tipo).toBe("desconhecido");
    responder = json(400, { errors: [{ code: "invalid_value" }] });
    expect((await cliente().criarLinkDoCartao({ referencia: "r", nome: "n", valorCentavos: 100, venceEm: "2026-11-26" })).tipo).toBe("recusado");
  });

  it("as cobranças de cartão desde o dia: página por página, só as de link, sem as removidas; do cartão, só o final e a bandeira", async () => {
    let paginas = 0;
    // A primeira página cheia (100): as três do caso e 97 de fora de link; a segunda fecha a cobertura (101).
    const fora = Array.from({ length: 97 }, (_, i) => ({ id: `pay_f${i}`, status: "PENDING", value: 1, paymentLink: null }));
    responder = (req, res) => {
      paginas += 1;
      const primeira = /offset=0$/.test(req.url ?? "");
      json(200, { object: "list", hasMore: primeira, totalCount: 101, limit: 100, offset: primeira ? 0 : 100, data: primeira
        ? [{ id: "pay_1", status: "CONFIRMED", value: 79.9, paymentLink: "lnk_1", creditCard: { creditCardNumber: "8829", creditCardBrand: "VISA", creditCardToken: "tok" } },
          { id: "pay_2", status: "PENDING", value: 10, paymentLink: null },
          { id: "pay_3", status: "RECEIVED", value: 10, paymentLink: "lnk_3", deleted: true }, ...fora]
        : [{ id: "pay_4", status: "REFUNDED", value: 5, paymentLink: "lnk_4", creditCard: { creditCardNumber: "12345", creditCardBrand: "visa" } }] })(req, res);
    };
    expect(await cliente().cobrancasDeCartaoDesde("2026-11-25")).toEqual([
      { id: "pay_1", link: "lnk_1", situacao: "pago", valor_centavos: 7_990, final: "8829", bandeira: "VISA", assinatura: null },
      { id: "pay_4", link: "lnk_4", situacao: "estornado", valor_centavos: 500, final: null, bandeira: null, assinatura: null },
    ]);
    expect(paginas).toBe(2);
    expect(recebidos.map((r) => r.caminho)).toEqual([
      "/v3/payments?billingType=CREDIT_CARD&dateCreated%5Bge%5D=2026-11-25&limit=100&offset=0",
      "/v3/payments?billingType=CREDIT_CARD&dateCreated%5Bge%5D=2026-11-25&limit=100&offset=100",
    ]);
    // Mais de 5 páginas: falha (pela metade esconderia o pago); o dia fora da forma nem pergunta.
    responder = json(200, { object: "list", hasMore: true, data: [] });
    expect(await cliente().cobrancasDeCartaoDesde("2026-11-25")).toBe("falha");
    recebidos.length = 0;
    expect(await cliente().cobrancasDeCartaoDesde("25/11/2026")).toBe("falha");
    expect(recebidos).toEqual([]);
    responder = json(500, {});
    expect(await cliente().cobrancasDeCartaoDesde("2026-11-25")).toBe("falha");
  });

  it("P0: as cobranças de cartão só valem completas; envelope incoerente, ID repetido ou paymentLink ausente ou fora da forma: falha", async () => {
    const pagina = (data: unknown[], extra: object = {}) => json(200, { object: "list", hasMore: false, totalCount: data.length, limit: 100, offset: 0, data, ...extra });
    const um = { id: "pay_1", status: "PENDING", value: 79, paymentLink: "lnk_1" };
    responder = pagina([um]);
    expect(await cliente().cobrancasDeCartaoDesde("2026-11-25")).toEqual([expect.objectContaining({ id: "pay_1", link: "lnk_1", situacao: "pendente" })]);
    responder = pagina([]);
    expect(await cliente().cobrancasDeCartaoDesde("2026-11-25")).toEqual([]);
    for (const [caso, resposta] of [
      ["sem totalCount", json(200, { object: "list", hasMore: false, data: [um] })],
      ["sem hasMore", json(200, { object: "list", totalCount: 1, data: [um] })],
      ["cobertura curta", pagina([um], { totalCount: 2 })],
      ["hasMore sem página cheia", pagina([um], { hasMore: true, totalCount: 200 })],
      ["offset trocado", pagina([um], { offset: 100 })],
      ["limit trocado", pagina([um], { limit: 10 })],
      ["ID repetido", pagina([um, um])],
      ["paymentLink ausente", pagina([{ id: "pay_1", status: "PENDING", value: 79 }])],
      ["paymentLink fora da forma", pagina([{ ...um, paymentLink: "lnk 1" }])],
      ["cobrança fora da forma", pagina([um, "x"])],
    ] as const) {
      responder = resposta;
      expect(await cliente().cobrancasDeCartaoDesde("2026-11-25"), caso).toBe("falha");
    }
    // totalCount que muda entre as páginas: falha.
    const cheia = Array.from({ length: 100 }, (_, i) => ({ ...um, id: `pay_c${i}` }));
    responder = (req, res) => {
      const primeira = /offset=0$/.test(req.url ?? "");
      json(200, primeira ? { object: "list", hasMore: true, totalCount: 101, limit: 100, offset: 0, data: cheia }
        : { object: "list", hasMore: false, totalCount: 102, limit: 100, offset: 100, data: [{ ...um, id: "pay_x" }] })(req, res);
    };
    expect(await cliente().cobrancasDeCartaoDesde("2026-11-25")).toBe("falha");
    // ID repetido entre as páginas: falha.
    responder = (req, res) => {
      const primeira = /offset=0$/.test(req.url ?? "");
      json(200, primeira ? { object: "list", hasMore: true, totalCount: 101, limit: 100, offset: 0, data: cheia }
        : { object: "list", hasMore: false, totalCount: 101, limit: 100, offset: 100, data: [{ ...um, id: "pay_c0" }] })(req, res);
    };
    expect(await cliente().cobrancasDeCartaoDesde("2026-11-25")).toBe("falha");
    // Cinco páginas cheias e ainda hasMore: falha no teto, sem sexta leitura.
    let leituras = 0;
    responder = (req, res) => {
      const offset = Number(/offset=(\d+)$/.exec(req.url ?? "")?.[1]);
      leituras += 1;
      json(200, { object: "list", hasMore: true, totalCount: 600, limit: 100, offset,
        data: Array.from({ length: 100 }, (_, i) => ({ ...um, id: `pay_t${offset + i}` })) })(req, res);
    };
    expect(await cliente().cobrancasDeCartaoDesde("2026-11-25")).toBe("falha");
    expect(leituras).toBe(5);
  });
});

describe("a assinatura no cartão na Asaas (PAY-015c)", () => {
  it("o link recorrente: só no cartão, com o ciclo, uma assinatura só, sem aviso ao cliente e com o nosso identificador", async () => {
    responder = json(200, { id: "lnk_rec_1", url: "https://sandbox.asaas.com/c/lnk_rec_1", active: true });
    expect(await cliente().criarLinkRecorrente({ referencia: "00000000-0000-4000-8000-0000000000a1", nome: "Plano 10 GB (assinatura nº 3 na Ora 5G)",
      valorCentavos: 5_490, ciclo: "MONTHLY", venceEm: "2026-11-29" })).toEqual({ tipo: "criado", link: { id: "lnk_rec_1", url: "https://sandbox.asaas.com/c/lnk_rec_1" } });
    expect(recebidos[0]).toMatchObject({ metodo: "POST", caminho: "/v3/paymentLinks", corpo: {
      billingType: "CREDIT_CARD", chargeType: "RECURRENT", subscriptionCycle: "MONTHLY", value: 54.9, endDate: "2026-11-29",
      externalReference: "00000000-0000-4000-8000-0000000000a1", limit: 1, notificationEnabled: false } });
  });

  it("a assinatura: a situação, o valor, o ciclo, a próxima cobrança e o link; 404 é nulo; fora da forma é falha", async () => {
    responder = json(200, { object: "subscription", id: "sub_1", status: "ACTIVE", value: 54.9, cycle: "MONTHLY", nextDueDate: "2026-12-25",
      paymentLink: "lnk_rec_1", deleted: false });
    expect(await cliente().assinatura("sub_1")).toEqual({ id: "sub_1", status: "ACTIVE", removida: false, valor_centavos: 5_490, ciclo: "MONTHLY",
      proxima_cobranca: "2026-12-25", link: "lnk_rec_1" });
    expect(recebidos.at(-1)).toMatchObject({ metodo: "GET", caminho: "/v3/subscriptions/sub_1" });
    responder = json(404, {});
    expect(await cliente().assinatura("sub_1")).toBeNull();
    responder = json(200, { id: "sub_1", status: "PAUSED" });
    expect(await cliente().assinatura("sub_1")).toBe("falha");
    expect(await cliente().assinatura("sub com espaço")).toBeNull();
  });

  it("as cobranças da assinatura, página por página: a situação (o vencido à parte), o vencimento, o dia pago e o cartão; remover a assinatura", async () => {
    responder = (req, res) => json(200, { object: "list", hasMore: !(req.url ?? "").includes("offset"), data: (req.url ?? "").includes("offset")
      ? [{ id: "pay_2", status: "OVERDUE", value: 54.9, dueDate: "2026-12-25" }]
      : [{ id: "pay_1", status: "CONFIRMED", value: 54.9, dueDate: "2026-11-25", clientPaymentDate: "2026-11-25",
        creditCard: { creditCardNumber: "8829", creditCardBrand: "VISA" } }, { id: "pay_x", status: "PENDING", value: 54.9, deleted: true }] })(req, res);
    expect(await cliente().cobrancasDaAssinatura("sub_1")).toEqual([
      { id: "pay_1", situacao: "pago", valor_centavos: 5_490, vencimento: "2026-11-25", pago_em: "2026-11-25", final: "8829", bandeira: "VISA" },
      { id: "pay_2", situacao: "vencido", valor_centavos: 5_490, vencimento: "2026-12-25", pago_em: null, final: null, bandeira: null },
    ]);
    expect(recebidos.map((r) => r.caminho)).toEqual(["/v3/subscriptions/sub_1/payments", "/v3/subscriptions/sub_1/payments?offset=10"]);
    responder = json(200, {});
    expect(await cliente().removerAssinatura("sub_1")).toBe(true);
    expect(recebidos.at(-1)).toMatchObject({ metodo: "DELETE", caminho: "/v3/subscriptions/sub_1" });
    responder = json(500, {});
    expect(await cliente().removerAssinatura("sub_1")).toBe(false);
  });
});


describe("Pix Automático com prazo e valor fixo",()=>{
  const p={contrato:"LOJA-42",cliente:"cus_000000000001",inicio:"2026-12-21",fim:"2027-12-21",
    frequencia:"MONTHLY",centavos:9990,inicialCentavos:5000,validadeSegundos:3600} as const;
  const resposta={id:"aut_01",customerId:p.cliente,contractId:p.contrato,frequency:p.frequencia,startDate:p.inicio,
    finishDate:p.fim,paymentCreationMode:"SUBSCRIPTION",value:99.9,payload:"000201FICTICIO",status:"CREATED"};
  it("separa a primeira cobrança da mensalidade e só apresenta QR na criação",async()=>{
    responder=json(200,resposta);
    expect(await cliente().criarPixAutomatico(p)).toMatchObject({tipo:"autorizacao",estado:"CREATED",codigo:resposta.payload});
    expect(recebidos[0]).toMatchObject({metodo:"POST",caminho:"/v3/pix/automatic/authorizations",
      corpo:{value:99.9,paymentCreationMode:"SUBSCRIPTION",immediateQrCode:{originalValue:50,expirationSeconds:3600}}});
    responder=json(200,{...resposta,status:"ACTIVE",subscriptionId:"sub_02"});
    expect(await cliente().consultarPixAutomatico(resposta.id,p)).toMatchObject({estado:"ACTIVE",assinatura:"sub_02",codigo:null});
    expect(recebidos[1]).toMatchObject({metodo:"GET",caminho:"/v3/pix/automatic/authorizations/aut_01"});
  });
  it("recusa de recorrência não muda a classificação do primeiro pagamento",async()=>{
    responder=json(200,{...resposta,status:"REFUSED"});
    expect(await cliente().consultarPixAutomatico(resposta.id,p)).toMatchObject({estado:"REFUSED",codigo:null});
    expect(situacaoDaAsaas("RECEIVED",false)).toBe("pago");
  });
  it("não repete criação inconclusiva nem aceita autorização divergente",async()=>{
    responder=json(503,{});
    expect(await cliente().criarPixAutomatico(p)).toEqual({tipo:"desconhecido"});
    expect(recebidos).toHaveLength(1);
    for(const x of [{id:"outra"},{customerId:"cus_2"},{contractId:"outro"},{value:99.91},{status:"INVALID"},{paymentCreationMode:"MANUAL"}]){
      responder=json(200,{...resposta,...x});
      expect(await cliente().consultarPixAutomatico(resposta.id,p)).toEqual({tipo:"desconhecido"});
    }
  });
  it("não chama o provedor com valores ou datas inválidos",async()=>{
    for(const x of [{centavos:0},{inicialCentavos:0},{fim:"2027-02-30"},{fim:p.inicio},{validadeSegundos:-1}]){
      expect(await cliente().criarPixAutomatico({...p,...x})).toEqual({tipo:"invalido"});
    }
    expect(recebidos).toHaveLength(0);
  });
});

describe("Pix Automático mensal da Ora Connect, sem fidelidade",()=>{
  const p={contrato:"O0123456789abcdef0123456789abcdef",cliente:"cus_42",inicio:"2026-12-29",fim:null,
    frequencia:"MONTHLY",centavos:5490,inicialCentavos:5490,validadeSegundos:300} as const;
  const resposta={id:"aut_01",customerId:p.cliente,contractId:p.contrato,frequency:p.frequencia,startDate:p.inicio,
    paymentCreationMode:"SUBSCRIPTION",value:54.9,status:"CREATED",payload:"000201FICTICIO"};
  it("omite a data final em vez de inventar fidelidade e confere o retorno",async()=>{
    responder=json(200,resposta);
    expect(await cliente().criarPixAutomatico(p)).toMatchObject({tipo:"autorizacao",estado:"CREATED"});
    expect(recebidos[0]?.corpo).not.toHaveProperty("finishDate");
    expect(recebidos[0]?.corpo).toMatchObject({frequency:"MONTHLY",value:54.9,immediateQrCode:{originalValue:54.9}});
    responder=json(200,{...resposta,status:"ACTIVE",finishDate:null,subscriptionId:"sub_42"});
    expect(await cliente().consultarPixAutomatico(resposta.id,p)).toMatchObject({estado:"ACTIVE",assinatura:"sub_42"});
    responder=json(200,{...resposta,finishDate:"2027-12-29"});
    expect(await cliente().consultarPixAutomatico(resposta.id,p)).toEqual({tipo:"desconhecido"});
  });
  it("recupera só uma autorização exata por GET do cliente, sem filtro inventado nem POST",async()=>{
    responder=(req,res)=>req.url?.includes("?")?json(200,{object:"list",totalCount:1,hasMore:false,limit:100,offset:0,data:[resposta]})(req,res):json(200,resposta)(req,res);
    expect(await cliente().procurarAutorizacaoConnect(p)).toMatchObject({tipo:"autorizacao",id:resposta.id});
    expect(recebidos.map(x=>x.metodo)).toEqual(["GET","GET"]);expect(recebidos[0]?.caminho).toContain("customerId=");expect(recebidos[0]?.caminho).not.toContain("contractId=");
    for(const data of [[],[resposta,{...resposta,id:"aut_2"}],[{...resposta,contractId:"outra"}]]){
      responder=json(200,{object:"list",totalCount:data.length,hasMore:false,limit:100,offset:0,data});
      expect(await cliente().procurarAutorizacaoConnect(p)).toEqual({tipo:"desconhecido"});
    }
    expect(recebidos.every(x=>x.metodo==="GET")).toBe(true);
  });
  it("reconsulta sem ID lê a segunda página e recusa página incompleta, sem POST",async()=>{
    const outros=Array.from({length:100},(_,i)=>({...resposta,id:`aut_${i+100}`,contractId:`C${i}`}));
    let falha=false;
    responder=(req,res)=>{const url=req.url??"";if(!url.includes("?"))return json(200,resposta)(req,res);const seg=url.includes("offset=100");return json(200,{object:"list",totalCount:101,hasMore:!seg,limit:100,offset:seg?100:0,data:seg?(falha?[]:[resposta]):outros})(req,res);};
    expect(await cliente().procurarAutorizacaoConnect(p)).toMatchObject({tipo:"autorizacao",id:resposta.id});
    expect(recebidos.map(r=>r.metodo)).toEqual(["GET","GET","GET"]);
    falha=true;expect(await cliente().procurarAutorizacaoConnect(p)).toEqual({tipo:"desconhecido"});expect(recebidos.every(r=>r.metodo==="GET")).toBe(true);
  });
  it("cancelamento exige estado terminal depois do DELETE",async()=>{
    responder=(req,res)=>json(200,req.method==="DELETE"?{}:{...resposta,status:"ACTIVE"})(req,res);
    expect(await cliente().pedirCancelamentoPixAutomatico(resposta.id,p)).toMatchObject({tipo:"autorizacao",estado:"ACTIVE"});
    expect(recebidos.map(r=>r.metodo)).toEqual(["GET","DELETE","GET"]);
  });
  it("só aceita o contrato Connect mensal sem fim com valor inicial igual",async()=>{
    for(const x of [{contrato:"C0123456789abcdef0123456789abcdef"},{inicialCentavos:4990}]){
      expect(await cliente().criarPixAutomatico({...p,...x})).toEqual({tipo:"invalido"});
    }
    expect(recebidos).toHaveLength(0);
  });
});

describe("Pix da carteira da Ora",()=>{
  const base={contratoId:"f4870b26-7aa0-49e3-aa3d-d751c341c3bb",cliente:"cus_42",ativo:true,jaVinculado:false,
    hoje:"2027-01-03",validadeSegundos:600};
  const parcelas=["2026-12-03","2027-01-03","2027-02-03"].map((vencimento,i)=>({
    id:String(i),numero:i+1,vencimento,centavos:4900,situacao:i?"aberta":"paga",tipo:"mensalidade"
  }));
  it.each(["locacao","credito"] as const)("deriva o valor do contrato de %s e separa as referências",async carteira=>{
    const contractId=(carteira==="credito"?"C":"L")+base.contratoId.replaceAll("-","");
    responder=json(200,{id:"aut_42",customerId:base.cliente,contractId,frequency:"MONTHLY",startDate:base.hoje,
      finishDate:"2027-02-03",paymentCreationMode:"SUBSCRIPTION",value:49,status:"CREATED"});
    const lista=carteira==="credito"?parcelas.map(x=>({...x,tipo:"credito"})):parcelas;
    expect(await cliente().autorizarCarteiraPix({...base,carteira,parcelas:lista})).toMatchObject({tipo:"autorizacao"});
    expect(recebidos[0]?.corpo).toMatchObject({contractId,value:49,immediateQrCode:{originalValue:49}});
  });
  it("adesão de teste só envia no sandbox e confere o documento antes de reservar",async()=>{
    const chamadas:string[]=[];
    const banco={
      proximo:async()=>{chamadas.push("fila");return {...base,carteira:"locacao" as const,unidade:"loja",clienteLocal:"local",parcelas,pedido:"pedido"};},
      reservar:async(_:unknown,doc:string)=>{chamadas.push(doc==="52998224725"?"documento":"erro");return "t";},
      responder:async()=>{chamadas.push("salvou");return true;},
      resultado:async(_:string,estado:string)=>{chamadas.push(estado);return true;},
    };
    await processarAdesaoTeste(banco,cliente(),"producao");
    expect(chamadas).toEqual([]);
    responder=json(403,{});
    await processarAdesaoTeste(banco,cliente(),"sandbox");
    expect(chamadas).toEqual(["fila","aguardar_conta"]);
    expect(recebidos.map(r => r.caminho)).toEqual(["/v3/myAccount/status/"]);
    chamadas.length = 0;
    responder=(req,res)=>(req.url==="/v3/myAccount/status/" ? json(200,{id:"conta_1"}) :
      req.method==="GET"?json(200,{id:base.cliente,deleted:false,cpfCnpj:"529.982.247-25"}):json(400,{}))(req,res);
    await processarAdesaoTeste(banco,cliente(),"sandbox");
    expect(chamadas).toEqual(["fila","documento","salvou","recusado"]);
  });
  it("amarra autorização à conta e ao ambiente e só usa a RPC local para retorno sem autorização",async()=>{
    const chamadas: unknown[] = [];
    const banco = { rpc: async (...args: unknown[]) => { chamadas.push(args); return {data: true, error: null}; } } as unknown as SupabaseClient;
    expect(() => bancoPixCarteira(banco, "producao")).toThrow("somente no sandbox");
    const fila = bancoPixCarteira(banco, "sandbox");
    expect(await fila.responder("t","CREATED","aut_42","")).toBe(false);
    expect(await fila.responder("t","CREATED",null,"conta_1")).toBe(false);
    expect(await fila.responder("t","conferir","aut_42","conta_1")).toBe(false);
    expect(chamadas).toEqual([]);
    expect(await fila.responder("t","CREATED","aut_42","conta_1")).toBe(true);
    expect(await fila.responder("t","conferir",null,"conta_1")).toBe(true);
    expect(await fila.responder("t","recusado",null,"conta_1")).toBe(true);
    expect(chamadas).toEqual([
      ["pix_responder_na_conta",{p_id:"t",p_estado:"CREATED",p_autorizacao:"aut_42",p_conta:"conta_1",p_ambiente:"sandbox"}],
      ["pix_carteira_responder",{p_id:"t",p_estado:"conferir",p_autorizacao:null}],
      ["pix_carteira_responder",{p_id:"t",p_estado:"recusado",p_autorizacao:null}],
    ]);
  });
  it("duas tentativas e uma resposta perdida não repetem o POST",async()=>{
    const p={...base,unidade:"loja",clienteLocal:"cliente",carteira:"locacao" as const,parcelas};
    const registros:unknown[]=[];
    let livre=true;
    const banco={reservar:async()=>{if(!livre)return null;livre=false;return "id";},
      responder:async(...args:unknown[])=>{registros.push(args);return true;}};
    responder=(req,res)=>(req.method==="GET"?json(200,{id:base.cliente,deleted:false,cpfCnpj:"529.982.247-25"}):json(500,{}))(req,res);
    expect(await enviarPixCarteira(banco,cliente(),p,"")).toEqual({tipo:"indisponivel"});
    expect(recebidos).toHaveLength(0);
    expect(livre).toBe(true);
    const resultados=await Promise.all([enviarPixCarteira(banco,cliente(),p,"conta_1"),enviarPixCarteira(banco,cliente(),p,"conta_1")]);
    expect(recebidos.filter(x=>x.metodo==="POST")).toHaveLength(1);
    expect(registros).toEqual([["id","conferir",null,"conta_1"]]);
    expect(resultados.map(x=>x.tipo).sort()).toEqual(["desconhecido","indisponivel"]);
  });
  it("não envia contrato inativo, vinculado, antecipado ou vencido",async()=>{
    for(const x of [{ativo:false},{jaVinculado:true},{hoje:"2027-01-02"},{hoje:"2027-01-04"},{contratoId:""}]){
      expect(await cliente().autorizarCarteiraPix({...base,carteira:"locacao",parcelas,...x})).toEqual({tipo:"invalido"});
    }
    expect(recebidos).toHaveLength(0);
  });
});

describe("conferência de Pix sem link",()=>{
  const v={id:"t1",autorizacao:"aut_01",cliente:"cus_01",contrato:"C012",centavos:1500,
    frequencia:"MONTHLY" as const,inicio:"2027-01-03",fim:"2027-05-03"};
  const a={id:v.autorizacao,customerId:v.cliente,contractId:v.contrato,frequency:v.frequencia,startDate:v.inicio,
    finishDate:v.fim,paymentCreationMode:"SUBSCRIPTION",value:15,status:"ACTIVE",subscriptionId:"sub_1",
    immediateQrCode:{conciliationIdentifier:"QR123"}};
  const pagamento={id:"pay_1",billingType:"PIX",customer:v.cliente,value:15,status:"RECEIVED",dueDate:v.inicio,pixTransaction:"tx_1"};
  it.each([
    [{}, "pix_conferido","pago"],
    [{status:"REFUNDED"},"pix_conferido","estornado"],
    [{status:"PENDING"},"pix_conferido","pendente"],
    [{dueDate:"2027-02-03",subscription:"sub_1"},"pix_conferido","pago"],
    [{dueDate:"2027-02-03",subscription:"sub_2"},"sem_link",null],
    [{pixTransaction:"tx_errada"},"sem_link",null],
    [{customer:"cus_99"},"sem_link",null],
    [{id:"pay_outra"},"reconsultar",null],
    [{billingType:"CREDIT_CARD"},"sem_link",null],
  ] as const)("confere parcelas e vínculo %j",async(mudanca,resultado,estado)=>{
    const registro:unknown[]=[];
    const p={...pagamento,...mudanca};
    responder=(req,res)=>{
      const dados=req.url==="/v3/payments/pay_1"?p:req.url==="/v3/pix/automatic/authorizations/aut_01"?a:
        {id:p.pixTransaction,conciliationIdentifier:p.pixTransaction==="tx_1"?"QR123":"outro"};
      json(200,dados)(req,res);
    };
    const banco={buscar:async()=>[v],conferir:async(...args:unknown[])=>{registro.push(args);return true;}};
    expect(await conferirAvisoPix(banco,cliente(),"pay_1")).toBe(resultado);
    expect(registro).toEqual(estado?[[v.id,p.id,p.dueDate,1500,estado]]:[]);
    expect(recebidos.every(x=>x.metodo==="GET")).toBe(true);
  });
  it.each([
    [{ payment: "pay_1", qrCode: { conciliationIdentifier: "QR123" } }, "pix_conferido"],
    [{ payment: "pay_1", conciliationIdentifier: "QR123", qrCode: { conciliationIdentifier: "QR123" } }, "pix_conferido"],
    [{ payment: "pay_outra", conciliationIdentifier: "QR123" }, "reconsultar"],
    [{ payment: "pay_1", conciliationIdentifier: "QR123", qrCode: { conciliationIdentifier: "QR999" } }, "reconsultar"],
    [{ payment: "pay_1", qrCode: {} }, "reconsultar"],
  ] as const)("confere a cobrança e os identificadores da transação inicial %j", async (transacao, esperado) => {
    responder = (req, res) => {
      const rotas: Record<string, unknown> = {
        "/v3/payments/pay_1": pagamento,
        "/v3/pix/automatic/authorizations/aut_01": a,
        "/v3/pix/transactions/tx_1": { id: "tx_1", ...transacao },
      };
      json(200, rotas[req.url ?? ""])(req, res);
    };
    const registros: unknown[] = [];
    const banco = { buscar: async () => [v], conferir: async (...args: unknown[]) => { registros.push(args); return true; } };
    expect(await conferirAvisoPix(banco, cliente(), pagamento.id)).toBe(esperado);
    expect(registros).toHaveLength(esperado === "pix_conferido" ? 1 : 0);
    expect(recebidos.every(r => r.metodo === "GET")).toBe(true);
  });
  it.each([
    ["REFUSED", { refusalReason:"ACCOUNT_CLOSED" }, "registrado", "ACCOUNT_CLOSED"],
    ["REFUSED", { refusalReason:"A instituição recusou o débito" }, "registrado", null],
    ["CANCELLED", {}, "registrado", null],
    ["DONE", {}, "registrado", null],
    ["SCHEDULED", { dueDate:"2027-02-06", purpose:"RETRY_AFTER_DUE_DATE", retryAttempt:1 }, "registrado", null],
    ["SCHEDULED", { dueDate:"2027-02-06", purpose:"SCHEDULE" }, "reconsultar", null],
    ["SCHEDULED", { purpose:"RETRY_AFTER_DUE_DATE" }, "reconsultar", null],
    ["SCHEDULED", { purpose:"SCHEDULE", retryAttempt:1 }, "reconsultar", null],
    ["SCHEDULED", { retryAttempt:1 }, "reconsultar", null],
    ["SCHEDULED", { purpose:"SCHEDULE", retryAttempt:0 }, "registrado", null],
    ["SCHEDULED", { purpose:"SCHEDULE", retryAttempt:null }, "registrado", null],
    ["SCHEDULED", { purpose:"SCHEDULE" }, "registrado", null],
    ["SCHEDULED", { authorization:{id:"aut_errada"} }, "reconsultar", null],
    ["SCHEDULED", { authorization:{id:"aut_01",customerId:"cus_2"} }, "reconsultar", null],
    ["SCHEDULED", { paymentId:"pay_outra" }, "reconsultar", null],
    ["SCHEDULED", { id:"outra" }, "reconsultar", null],
    ["DESCONHECIDO", {}, "reconsultar", null],
  ] as const)("confere instrução %s, autorização, assinatura e cobrança por GET %j", async (status, diferenca, esperado, motivo) => {
    const original = "2027-02-03";
    const instrucao = { id:"inst_1", paymentId:"pay_1", authorization:{id:v.autorizacao}, dueDate:original, status, ...diferenca };
    responder = (req, res) => {
      const recursos: Record<string, unknown> = {
        "/v3/myAccount/status/": {id:"conta_1"}, "/v3/pix/automatic/paymentInstructions/inst_1": instrucao,
        "/v3/payments/pay_1": {...pagamento,dueDate:original,subscription:"sub_1"},
        "/v3/pix/automatic/authorizations/aut_01": a,
      };
      json(200,recursos[req.url ?? ""])(req,res);
    };
    const registros: unknown[] = [];
    const banco = { localizar:async () => ({...v,instrucao:"inst_1",cobranca:"pay_1",conta:"conta_1"}),
      aplicar:async (...args:unknown[]) => { registros.push(args); return true; } };
    expect(await conferirInstrucaoPix(banco,cliente(),"aviso")).toBe(esperado);
    if (esperado === "registrado") {
      expect(registros).toEqual([["aviso",v.id,{vencimento:original,data:instrucao.dueDate,estado:status,
        motivo,centavos:1500,retentativa:"purpose" in diferenca && diferenca.purpose === "RETRY_AFTER_DUE_DATE" ? 1 : null}]]);
      expect(recebidos.map(r => r.caminho)).toContain("/v3/pix/automatic/authorizations/aut_01");
    } else expect(registros).toEqual([]);
    expect(recebidos.every(r => r.metodo === "GET")).toBe(true);
  });

  it.each([
    ["origem", "outra", {}, {}],
    ["sem assinatura", "conta_1", {subscription:null}, {}],
    ["assinatura divergente", "conta_1", {subscription:"sub_2"}, {}],
    ["cliente divergente", "conta_1", {customer:"cus_2"}, {}],
    ["valor divergente", "conta_1", {value:12}, {}],
    ["contrato divergente", "conta_1", {}, {contractId:"outro"}],
  ] as const)("deixa instrução em conferência para %s", async (_caso, conta, mudancaPagamento, mudancaAutorizacao) => {
    responder = (req,res) => {
      const recursos:Record<string, unknown> = {
        "/v3/myAccount/status/":{id:conta},
        "/v3/pix/automatic/paymentInstructions/i":{id:"i",paymentId:"pay_1",authorization:{id:v.autorizacao},dueDate:"2027-02-03",status:"REFUSED"},
        "/v3/payments/pay_1":{...pagamento,subscription:"sub_1",dueDate:"2027-02-03",...mudancaPagamento},
        "/v3/pix/automatic/authorizations/aut_01":{...a,...mudancaAutorizacao},
      };
      json(200, recursos[req.url ?? ""])(req,res);
    };
    const banco={localizar:async()=>({...v,conta:"conta_1",instrucao:"i",cobranca:"pay_1"}),
      aplicar:async()=>{throw new Error("vínculo incorreto");}};
    expect(await conferirInstrucaoPix(banco,cliente(),"aviso")).toBe("reconsultar");
  });

  it("reconsulta a autorização pela conta autenticada e não produz pagamentos", async () => {
    const vinculo = { ...v, conta: "conta_1" };
    const registros: unknown[] = [];
    const banco = { localizar: async () => vinculo, aplicar: async (...args: unknown[]) => { registros.push(args); return true; } };
    for (const [conta, resposta, esperado] of [
      ["conta_outra", a, "reconsultar"],
      ["conta_1", { ...a, contractId: "outro" }, "reconsultar"],
      ["conta_1", a, "registrado"],
    ] as const) {
      responder = (req, res) => json(200, req.url === "/v3/myAccount/status/" ? { id: conta } : resposta)(req, res);
      expect(await conferirAutorizacaoPix(banco, cliente(), "evt_1")).toBe(esperado);
    }
    expect(registros).toEqual([["evt_1", v.id, "ACTIVE"]]);
    expect(recebidos.map(r => r.caminho)).toEqual([
      "/v3/myAccount/status/", "/v3/myAccount/status/", "/v3/pix/automatic/authorizations/aut_01",
      "/v3/myAccount/status/", "/v3/pix/automatic/authorizations/aut_01",
    ]);
    expect(recebidos.every(r => r.metodo === "GET")).toBe(true);
  });

  it("rejeita cadastro removido, divergente ou incompleto",async()=>{
    for(const x of [{deleted:true},{id:"cus_02"},{cpfCnpj:""}]){
      responder=json(200,{id:"cus_01",deleted:false,cpfCnpj:"52998224725",...x});
      expect(await cliente().documentoPix("cus_01")).toBeNull();
    }
  });
});
