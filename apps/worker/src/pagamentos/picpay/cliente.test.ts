// O contrato do cliente da PicPay (03/12/2026), pelas fixtures em ./fixtures: as respostas têm a forma dos exemplos e dos
// esquemas da documentação oficial lida em 03/12/2026 (o ChargeResponse do POST /charge/pix, do GET /charge/{id} e do POST
// /charge/{id}/refund; o TokenResponse; o BusinessError), com valores FICTÍCIOS (nenhuma credencial, CPF ou QR de verdade).
// O transporte é simulado: prova o que sai (o caminho, o corpo, o token) e como cada resposta é lida; não chama a PicPay.
import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import type { PedidoHttp, RespostaHttp, Transporte } from "../../connect/transporte.ts";
import { ClientePicPay, ENDERECOS_DA_PICPAY, lerCobrancaDaPicPay, situacaoDaPicPay } from "./cliente.ts";

const fixture = (nome: string): unknown => JSON.parse(readFileSync(new URL(`./fixtures/${nome}.json`, import.meta.url), "utf8"));
const COBRANCA = "5f0c7a12-0000-4000-8000-00000000c0b1";
const ID = "9b1e3c55-0000-4000-8000-0000000000f1";
const QR = (fixture("charge-pix-200") as { transactions: { pix: { qrCode: string } }[] }).transactions[0]?.pix.qrCode as string;
const TOKEN = "ficticio-cabecalho.ficticio-corpo.ficticio-assinatura";
const CREDENCIAIS = { clientId: "client-id-ficticio-0001", clientSecret: "SegredoFicticioDoTeste0001" };
const resposta = (status: number, corpo: unknown): RespostaHttp => ({ tipo: "resposta", status, corpo });
const TOKEN_OK = resposta(200, fixture("token-200"));

/** Um transporte simulado: guarda os pedidos e devolve as respostas na ordem. */
function simulado(respostas: RespostaHttp[]) {
  const pedidos: PedidoHttp[] = [];
  const transporte: Transporte = async (p) => {
    pedidos.push(p);
    return respostas.shift() ?? { tipo: "falha", enviada: false, motivo: "sem resposta simulada" };
  };
  return { pedidos, transporte };
}
function cliente(daApi: RespostaHttp[], doToken: RespostaHttp[] = [TOKEN_OK], relogio = () => 1_000_000) {
  const token = simulado(doToken);
  const api = simulado(daApi);
  return { picpay: new ClientePicPay(token.transporte, api.transporte, CREDENCIAIS, relogio), token: token.pedidos, api: api.pedidos };
}

describe("os endereços e o token (OAuth2 client_credentials)", () => {
  it("o sandbox é o servidor da especificação oficial; a produção, o host da página de autenticação; os dois em https", () => {
    expect(ENDERECOS_DA_PICPAY.sandbox).toEqual({ token: "https://checkout-api-sandbox.picpay.com", api: "https://checkout-api-sandbox.picpay.com/api/v1" });
    expect(ENDERECOS_DA_PICPAY.producao.token).toBe("https://ecommerce-api.svcp.picpay.com");
    for (const e of Object.values(ENDERECOS_DA_PICPAY)) expect(`${e.token} ${e.api}`).toMatch(/^https:\/\/\S+ https:\/\/\S+\/api\/v1$/);
  });

  it("pede o token com grant_type, client_id e client_secret (sem token no pedido); usa o Bearer na API; guarda até 30 segundos antes de vencer", async () => {
    let agora = 1_000_000;
    const c = cliente([resposta(200, fixture("find-charge-pago")), resposta(200, fixture("find-charge-pago")), resposta(200, fixture("find-charge-pago"))],
      [TOKEN_OK, TOKEN_OK], () => agora);
    expect(await c.picpay.consultarCobranca(COBRANCA)).toMatchObject({ situacao: "pago" });
    expect(c.token).toEqual([{ metodo: "POST", caminho: "/oauth2/token",
      corpo: { grant_type: "client_credentials", client_id: CREDENCIAIS.clientId, client_secret: CREDENCIAIS.clientSecret } }]);
    expect(c.api[0]).toEqual({ metodo: "GET", caminho: `/charge/${COBRANCA}`, corpo: undefined, token: TOKEN });
    agora += 269_000;
    await c.picpay.consultarCobranca(COBRANCA);
    expect(c.token).toHaveLength(1);
    agora += 2_000;
    await c.picpay.consultarCobranca(COBRANCA);
    expect(c.token).toHaveLength(2);
  });

  it("a credencial recusada (401 do token) não chega à API; o 401 da API descarta o token e o próximo pedido pede outro", async () => {
    const recusada = cliente([], [resposta(401, fixture("token-401"))]);
    expect(await recusada.picpay.conferirCredenciais()).toEqual({ falha: "a PicPay recusou as credenciais (401)" });
    expect(await recusada.picpay.criarCobrancaPix({ cobranca: COBRANCA, valorCentavos: 7_900, validadeSegundos: 900 }))
      .toEqual({ tipo: "falha", motivo: "sem resposta simulada" });
    expect(recusada.api).toEqual([]);
    const c = cliente([resposta(401, fixture("erro-401")), resposta(200, fixture("find-charge-pago"))], [TOKEN_OK, TOKEN_OK]);
    expect(await c.picpay.consultarCobranca(COBRANCA)).toBe("falha");
    expect(await c.picpay.consultarCobranca(COBRANCA)).toMatchObject({ situacao: "pago" });
    expect(c.token).toHaveLength(2);
    const foraDaForma = cliente([], [resposta(200, { access_token: "sem pontos", expires_in: 300 })]);
    expect(await foraDaForma.picpay.conferirCredenciais()).toEqual({ falha: "o token da PicPay veio fora da forma" });
    expect(await cliente([]).picpay.conferirCredenciais()).toBe("ok");
  });
});

describe("a cobrança Pix (POST /charge/pix)", () => {
  it("sai com paymentSource GATEWAY, o merchantChargeId nosso, uma transação PIX em centavos e a validade em segundos, sem customer; criada, traz o QR", async () => {
    const c = cliente([resposta(200, fixture("charge-pix-200"))]);
    const r = await c.picpay.criarCobrancaPix({ cobranca: COBRANCA, valorCentavos: 7_900, validadeSegundos: 86_400 });
    expect(c.api).toEqual([{ metodo: "POST", caminho: "/charge/pix", token: TOKEN, corpo: {
      paymentSource: "GATEWAY", merchantChargeId: COBRANCA, transactions: [{ paymentType: "PIX", amount: 7_900, pix: { expiration: 86_400 } }] } }]);
    expect(r).toEqual({ tipo: "criada", cobranca: { cobranca: COBRANCA, id_no_provedor: ID, valor_centavos: 7_900, estornado_centavos: 0,
      situacao: "pendente", status: "PRE_AUTHORIZED", copiaECola: QR } });
  });

  it("422 e 400: recusada (com o código de negócio); 429 e 401: falha (repetir é seguro); 5xx, sem resposta depois do envio e fora da forma: desconhecido", async () => {
    const criar = async (r: RespostaHttp) => cliente([r]).picpay.criarCobrancaPix({ cobranca: COBRANCA, valorCentavos: 7_900, validadeSegundos: 900 });
    expect(await criar(resposta(422, fixture("erro-422")))).toEqual({ tipo: "recusada", motivo: "a PicPay respondeu 422 (DEVOLUTION_DEADLINE_EXCEEDED)" });
    expect(await criar(resposta(400, { message: "Bad Request", success: false }))).toEqual({ tipo: "recusada", motivo: "a PicPay respondeu 400" });
    expect(await criar(resposta(429, null))).toEqual({ tipo: "falha", motivo: "a PicPay respondeu 429" });
    expect(await criar(resposta(401, fixture("erro-401")))).toEqual({ tipo: "falha", motivo: "a PicPay respondeu 401" });
    expect(await criar(resposta(502, null))).toEqual({ tipo: "desconhecido", motivo: "a PicPay respondeu 502" });
    expect(await criar({ tipo: "falha", enviada: true, motivo: "sem resposta da PicPay depois do envio" }))
      .toEqual({ tipo: "desconhecido", motivo: "sem resposta da PicPay depois do envio" });
    expect(await criar({ tipo: "falha", enviada: false, motivo: "sem conexão com a PicPay (ECONNREFUSED)" }))
      .toEqual({ tipo: "falha", motivo: "sem conexão com a PicPay (ECONNREFUSED)" });
    const outra = { ...(fixture("charge-pix-200") as object), merchantChargeId: "outra-cobranca-0001" };
    expect(await criar(resposta(200, outra))).toEqual({ tipo: "desconhecido", motivo: "resposta da PicPay fora da forma" });
    const semQr = fixture("charge-pix-200") as { transactions: { pix: unknown }[] };
    (semQr.transactions[0] as { pix: unknown }).pix = null;
    expect(await criar(resposta(200, semQr))).toEqual({ tipo: "desconhecido", motivo: "resposta da PicPay fora da forma" });
    const fora = cliente([]);
    expect(await fora.picpay.criarCobrancaPix({ cobranca: "curto", valorCentavos: 7_900, validadeSegundos: 900 })).toMatchObject({ tipo: "recusada" });
    expect(await fora.picpay.criarCobrancaPix({ cobranca: COBRANCA, valorCentavos: 0, validadeSegundos: 900 })).toMatchObject({ tipo: "recusada" });
    expect(fora.api).toEqual([]);
  });
});

describe("a consulta (GET /charge/{merchantChargeId})", () => {
  it("cada situação no formato comum: pago, a que venceu sem pagamento, o estorno parcial e a contestação (nenhum dos dois confirma)", async () => {
    const consultar = async (nome: string) => cliente([resposta(200, fixture(nome))]).picpay.consultarCobranca(COBRANCA);
    expect(await consultar("find-charge-pago")).toEqual({ cobranca: COBRANCA, id_no_provedor: ID, valor_centavos: 7_900, estornado_centavos: 0,
      situacao: "pago", status: "PAID", copiaECola: QR });
    expect(await consultar("find-charge-vencida")).toMatchObject({ situacao: "cancelado", status: "PRE_AUTHORIZED" });
    expect(await consultar("find-charge-estorno-parcial")).toMatchObject({ situacao: "desconhecida", motivo: "estorno_parcial", estornado_centavos: 500, valor_centavos: 7_900 });
    expect(await consultar("find-charge-contestacao")).toMatchObject({ situacao: "desconhecida", motivo: "contestacao" });
  });

  it("404 e 422: não achada; 5xx, sem resposta e fora da forma: falha; a cobrança fora do formato nem sai", async () => {
    const consultar = async (r: RespostaHttp) => cliente([r]).picpay.consultarCobranca(COBRANCA);
    expect(await consultar(resposta(422, { message: "Transaction not found.", success: false, businessCode: "TRANSACTION_NOT_FOUND" }))).toBe("nao_encontrada");
    expect(await consultar(resposta(404, null))).toBe("nao_encontrada");
    expect(await consultar(resposta(500, { message: "Internal Server Error", success: false }))).toBe("falha");
    expect(await consultar({ tipo: "falha", enviada: true, motivo: "tempo esgotado" })).toBe("falha");
    expect(await consultar(resposta(200, { merchantChargeId: COBRANCA, id: ID, chargeStatus: "PAID" }))).toBe("falha");
    const c = cliente([]);
    expect(await c.picpay.consultarCobranca("com espaço")).toBe("falha");
    expect(c.api).toEqual([]);
  });
});

describe("o cancelamento e o estorno (POST /charge/{merchantChargeId}/refund)", () => {
  it("sai com o amount em centavos; a estornada e a cancelada voltam no formato comum", async () => {
    const c = cliente([resposta(200, fixture("refund-estornada"))]);
    expect(await c.picpay.devolver(COBRANCA, 7_900)).toEqual({ tipo: "feita", cobranca: { cobranca: COBRANCA, id_no_provedor: ID, valor_centavos: 7_900,
      estornado_centavos: 7_900, situacao: "estornado", status: "REFUNDED", copiaECola: QR } });
    expect(c.api).toEqual([{ metodo: "POST", caminho: `/charge/${COBRANCA}/refund`, corpo: { amount: 7_900 }, token: TOKEN }]);
    expect(await cliente([resposta(200, fixture("refund-cancelada"))]).picpay.devolver(COBRANCA, 7_900)).toMatchObject({ tipo: "feita", cobranca: { situacao: "cancelado" } });
  });

  it("422 (o prazo da devolução passou): recusada; 401, 429 e sem conexão: falha (nada aconteceu); 5xx e sem resposta depois do envio: desconhecido", async () => {
    const devolver = async (r: RespostaHttp) => cliente([r]).picpay.devolver(COBRANCA, 7_900);
    expect(await devolver(resposta(422, fixture("erro-422")))).toEqual({ tipo: "recusada", motivo: "a PicPay respondeu 422 (DEVOLUTION_DEADLINE_EXCEEDED)" });
    expect(await devolver(resposta(401, fixture("erro-401")))).toEqual({ tipo: "falha", motivo: "a PicPay respondeu 401" });
    expect(await devolver(resposta(429, null))).toEqual({ tipo: "falha", motivo: "a PicPay respondeu 429" });
    expect(await devolver({ tipo: "falha", enviada: false, motivo: "sem conexão com a PicPay (ENOTFOUND)" })).toMatchObject({ tipo: "falha" });
    expect(await devolver(resposta(503, null))).toEqual({ tipo: "desconhecido", motivo: "a PicPay respondeu 503" });
    expect(await devolver({ tipo: "falha", enviada: true, motivo: "sem resposta da PicPay depois do envio" })).toMatchObject({ tipo: "desconhecido" });
    expect(await devolver(resposta(200, { success: true }))).toEqual({ tipo: "desconhecido", motivo: "resposta da PicPay fora da forma" });
  });
});

describe("as situações da PicPay no formato comum", () => {
  it("só PAID sem devolução é pago; só REFUNDED inteiro é estornado; o resto que não é pendente nem cancelado vira divergência, com o motivo", () => {
    expect(situacaoDaPicPay("PAID", "PAID", 7_900, 0)).toEqual({ situacao: "pago" });
    expect(situacaoDaPicPay("PAID", "PAID", 7_900, 100)).toEqual({ situacao: "desconhecida", motivo: "estorno_parcial" });
    expect(situacaoDaPicPay("PARTIAL", null, 7_900, 100)).toEqual({ situacao: "desconhecida", motivo: "estorno_parcial" });
    expect(situacaoDaPicPay("REFUNDED", "REFUNDED", 7_900, 7_900)).toEqual({ situacao: "estornado" });
    expect(situacaoDaPicPay("REFUNDED", "REFUNDED", 7_900, 7_000)).toEqual({ situacao: "desconhecida", motivo: "estorno_parcial" });
    expect(situacaoDaPicPay("PRE_AUTHORIZED", "PENDING", 7_900, 0)).toEqual({ situacao: "pendente" });
    expect(situacaoDaPicPay("PRE_AUTHORIZED", "EXPIRED", 7_900, 0)).toEqual({ situacao: "cancelado" });
    expect(situacaoDaPicPay("CANCELED", "CANCELED", 7_900, 0)).toEqual({ situacao: "cancelado" });
    expect(situacaoDaPicPay("CHARGEBACK", null, 7_900, 0)).toEqual({ situacao: "desconhecida", motivo: "contestacao" });
    expect(situacaoDaPicPay("PAID", "CHARGEBACK", 7_900, 0)).toEqual({ situacao: "desconhecida", motivo: "contestacao" });
    expect(situacaoDaPicPay("DENIED", null, 7_900, 0)).toEqual({ situacao: "desconhecida", motivo: "recusada" });
    expect(situacaoDaPicPay("ERROR", null, 7_900, 0)).toEqual({ situacao: "desconhecida", motivo: "erro" });
    expect(situacaoDaPicPay("NOVA_SITUACAO", null, 7_900, 0)).toEqual({ situacao: "desconhecida" });
  });

  it("a leitura recusa a cobrança de outro, o id fora do formato, o valor negativo e a situação fora do padrão", () => {
    const base = fixture("find-charge-pago") as Record<string, unknown>;
    expect(lerCobrancaDaPicPay(base, "outra-cobranca-0001")).toBeNull();
    expect(lerCobrancaDaPicPay({ ...base, id: "id com espaço" }, COBRANCA)).toBeNull();
    expect(lerCobrancaDaPicPay({ ...base, originalAmount: -1 }, COBRANCA)).toBeNull();
    expect(lerCobrancaDaPicPay({ ...base, refundedAmount: 1.5 }, COBRANCA)).toBeNull();
    expect(lerCobrancaDaPicPay({ ...base, chargeStatus: "paid" }, COBRANCA)).toBeNull();
    expect(lerCobrancaDaPicPay({ ...base, refundedAmount: undefined }, COBRANCA)).toMatchObject({ estornado_centavos: 0, situacao: "pago" });
  });
});
