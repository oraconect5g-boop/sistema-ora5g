// O cliente da API de e-commerce da PicPay: o Pix com QR Code (03/12/2026; ORA-PAY-014 e ORA-ONLINE-002). Só o que a
// documentação oficial diz, lida em 03/12/2026:
//   * https://developers-business.picpay.com/pix/docs/introduction (a cobrança Pix, a consulta, o cancelamento e o estorno,
//     o aviso; a validade padrão do QR quando não se manda);
//   * https://developers-business.picpay.com/pix/docs/authentication e /pix/en/docs/api/token (POST /oauth2/token com
//     grant_type client_credentials, client_id e client_secret; o token vale 5 minutos e vai no Authorization: Bearer; o
//     servidor de produção: https://ecommerce-api.svcp.picpay.com);
//   * /pix/en/docs/api/charge-pix (POST /charge/pix: paymentSource GATEWAY, o merchantChargeId nosso, uma transação PIX com
//     o valor em centavos e pix.expiration em segundos; o customer é opcional nesta página);
//   * /pix/en/docs/api/find-charge (GET /charge/{merchantChargeId}; o 422 é "falha não transitória: não repita a mesma
//     consulta");
//   * /pix/en/docs/api/charge-refund e /pix/en/docs/total_and_parcial_cancelation (POST /charge/{merchantChargeId}/refund
//     com o amount: na cobrança que espera o pagamento, cancela e vence o QR; na paga, devolve; o cancelamento que falhou
//     só se tenta de novo depois de 3 minutos);
//   * /pix/en/docs/sandbox/test_scenarios/pix_scenarios e /pix/en/docs/api-error-codes/pix-api-error-codes-and-returns;
//   * a especificação OpenAPI oficial (en-transactions-external.yaml, versão 1.5.0):
//     https://picpay.github.io/picpay-docs-ms-ecommerce-checkout/swagger/current/en-transactions-external.yaml (o servidor
//     do sandbox, https://checkout-api-sandbox.picpay.com/api/v1, com o token na raiz do mesmo host; os esquemas
//     ChargeResponse, PixResponse, RefundRequest, BusinessError e os enums das situações).
// A CONFIRMAR no sandbox, antes de ligar (a documentação diverge ou não diz): o prefixo /api/v1 na produção (só o sandbox o
// documenta; aqui, o mesmo); o customer (opcional na página do Pix, obrigatório no esquema do YAML: aqui não vai, o pedido do
// site não tem CPF nem e-mail); o pix como objeto (o esquema) e não lista (um exemplo do YAML); o paymentType "PIX" na
// transação (a página do Pix o pede; o esquema do YAML não o lista); o "não achou" da consulta (a documentação não traz o
// 404; o 422 conta como não achada); o scopes do pedido do token (o esquema do YAML o pede; a página e o exemplo, não).
// Valores em centavos inteiros na PicPay e aqui. O token e as credenciais nunca vão para o log nem para mensagem de erro.
import type { RespostaHttp, Transporte } from "../../connect/transporte.ts";

/** O host do token (a raiz) e a base da API, por ambiente. */
export const ENDERECOS_DA_PICPAY = {
  sandbox: { token: "https://checkout-api-sandbox.picpay.com", api: "https://checkout-api-sandbox.picpay.com/api/v1" },
  producao: { token: "https://ecommerce-api.svcp.picpay.com", api: "https://ecommerce-api.svcp.picpay.com/api/v1" },
} as const;

/** O merchantChargeId: de 6 a 36 letras, números e hífen (a especificação). Aqui é o id do pagamento (um UUID). */
export const COBRANCA = /^[A-Za-z0-9-]{6,36}$/;
const ID = /^[A-Za-z0-9_-]{1,80}$/;
const STATUS = /^[A-Z_]{1,40}$/;
const COPIA_E_COLA = /^[ -~]{20,600}$/;
const TOKEN = /^[\w-]+\.[\w-]+\.[\w\-+/=]*$/;
const CODIGO_DE_NEGOCIO = /^[A-Z0-9_-]{3,60}$/;
const ehObjeto = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const inteiro = (v: unknown) => (typeof v === "number" && Number.isSafeInteger(v) && v >= 0 ? v : null);

export type SituacaoDaPicPay = "pago" | "pendente" | "cancelado" | "estornado" | "desconhecida";
export type MotivoDaPicPay = "estorno_parcial" | "contestacao" | "recusada" | "erro";
/** A cobrança no formato que o banco confere (public.picpay_consulta_aplicar), mais o copia e cola do QR. */
export type ConsultaDaPicPay = {
  cobranca: string; id_no_provedor: string; valor_centavos: number; estornado_centavos: number; situacao: SituacaoDaPicPay;
  motivo?: MotivoDaPicPay; status: string; copiaECola: string | null;
};

/**
 * A situação da PicPay no formato comum. Pago: PAID sem nada devolvido. Pendente: PRE_AUTHORIZED (o QR esperando). Cancelado:
 * CANCELED, e o PRE_AUTHORIZED com a transação EXPIRED ou CANCELED (o QR venceu ou foi cancelado sem pagamento). Estornado:
 * REFUNDED com tudo devolvido. Nenhum outro confirma: o estorno parcial (PARTIAL, PARTIALLY_REFUNDED, o pago com algo
 * devolvido), a contestação (CHARGEBACK), a recusa (DENIED), o erro (ERROR) e o que não se conhece viram divergência.
 */
export function situacaoDaPicPay(status: string, transacao: string | null, original: number, estornado: number): { situacao: SituacaoDaPicPay; motivo?: MotivoDaPicPay } {
  if (status === "CHARGEBACK" || transacao === "CHARGEBACK") return { situacao: "desconhecida", motivo: "contestacao" };
  if (status === "DENIED") return { situacao: "desconhecida", motivo: "recusada" };
  if (status === "ERROR") return { situacao: "desconhecida", motivo: "erro" };
  if (status === "REFUNDED") return original > 0 && estornado >= original ? { situacao: "estornado" } : { situacao: "desconhecida", motivo: "estorno_parcial" };
  if (status === "PARTIAL" || transacao === "PARTIALLY_REFUNDED") return { situacao: "desconhecida", motivo: "estorno_parcial" };
  if (status === "PAID") return estornado > 0 ? { situacao: "desconhecida", motivo: "estorno_parcial" } : { situacao: "pago" };
  if (status === "CANCELED") return { situacao: "cancelado" };
  if (status === "PRE_AUTHORIZED") return transacao === "EXPIRED" || transacao === "CANCELED" ? { situacao: "cancelado" } : { situacao: "pendente" };
  return { situacao: "desconhecida" };
}

/**
 * O ChargeResponse da PicPay lido para o banco: a cobrança tem de ser a pedida, com o id da PicPay, a situação e o valor
 * original. O QR (o copia e cola) vem da transação PIX. Nulo: fora da forma (o worker trata como resposta que não se entende).
 */
export function lerCobrancaDaPicPay(c: unknown, cobranca: string): ConsultaDaPicPay | null {
  if (!ehObjeto(c) || c.merchantChargeId !== cobranca || typeof c.id !== "string" || !ID.test(c.id)) return null;
  const status = typeof c.chargeStatus === "string" && STATUS.test(c.chargeStatus) ? c.chargeStatus : null;
  const original = inteiro(c.originalAmount);
  const estornado = c.refundedAmount === undefined || c.refundedAmount === null ? 0 : inteiro(c.refundedAmount);
  if (status === null || original === null || estornado === null) return null;
  const transacoes = Array.isArray(c.transactions) ? c.transactions.filter(ehObjeto) : [];
  const pix = transacoes.find((t) => t.paymentType === "PIX") ?? (transacoes.length === 1 ? transacoes[0] : undefined);
  const transacao = pix && typeof pix.transactionStatus === "string" && STATUS.test(pix.transactionStatus) ? pix.transactionStatus : null;
  const qr = pix && ehObjeto(pix.pix) && typeof pix.pix.qrCode === "string" && COPIA_E_COLA.test(pix.pix.qrCode) ? pix.pix.qrCode : null;
  return {
    cobranca, id_no_provedor: c.id, valor_centavos: original, estornado_centavos: estornado, status, copiaECola: qr,
    ...situacaoDaPicPay(status, transacao, original, estornado),
  };
}

export type ResultadoDaCriacao =
  | { tipo: "criada"; cobranca: ConsultaDaPicPay & { copiaECola: string } }
  /** A PicPay recusou (400, 415, 422...): não adianta repetir igual. */
  | { tipo: "recusada"; motivo: string }
  /** Nada saiu (sem conexão, sem token) ou a PicPay mandou esperar (429): repetir é seguro. */
  | { tipo: "falha"; motivo: string }
  /** Pode ter sido criada (tempo esgotado, 5xx, resposta fora da forma): antes de criar de novo, consultar. */
  | { tipo: "desconhecido"; motivo: string };
export type ResultadoDaDevolucao =
  | { tipo: "feita"; cobranca: ConsultaDaPicPay }
  | { tipo: "recusada"; motivo: string }
  /** Nada aconteceu na PicPay (sem conexão, sem token, 401 ou 429). */
  | { tipo: "falha"; motivo: string }
  /** Pode ter acontecido: sem resposta depois do envio, 5xx ou resposta fora da forma. */
  | { tipo: "desconhecido"; motivo: string };

const motivoHttp = (status: number, corpo: unknown) => {
  const codigo = ehObjeto(corpo) && typeof corpo.businessCode === "string" && CODIGO_DE_NEGOCIO.test(corpo.businessCode) ? ` (${corpo.businessCode})` : "";
  return `a PicPay respondeu ${status}${codigo}`;
};
const recusa = (status: number) => status >= 400 && status < 500 && status !== 401 && status !== 408 && status !== 429;

export type CredenciaisDaPicPay = { clientId: string; clientSecret: string };

export class ClientePicPay {
  private readonly transporteDoToken: Transporte;
  private readonly transporteDaApi: Transporte;
  private readonly credenciais: CredenciaisDaPicPay;
  private readonly relogio: () => number;
  private guardado: { token: string; ate: number } | null = null;

  constructor(transporteDoToken: Transporte, transporteDaApi: Transporte, credenciais: CredenciaisDaPicPay, relogio: () => number = Date.now) {
    this.transporteDoToken = transporteDoToken;
    this.transporteDaApi = transporteDaApi;
    this.credenciais = credenciais;
    this.relogio = relogio;
  }

  /** O token de acesso (5 minutos, pela documentação): guardado até 30 segundos antes de vencer. */
  private async token(): Promise<{ token: string } | { falha: string }> {
    if (this.guardado && this.guardado.ate > this.relogio()) return { token: this.guardado.token };
    const r = await this.transporteDoToken({
      metodo: "POST", caminho: "/oauth2/token",
      corpo: { grant_type: "client_credentials", client_id: this.credenciais.clientId, client_secret: this.credenciais.clientSecret },
    });
    if (r.tipo === "falha") return { falha: r.motivo };
    const c = ehObjeto(r.corpo) ? r.corpo : null;
    const validade = c ? inteiro(c.expires_in) : null;
    if (r.status !== 200 || !c || typeof c.access_token !== "string" || c.access_token.length > 8_000 || !TOKEN.test(c.access_token) || !validade) {
      return { falha: r.status === 200 ? "o token da PicPay veio fora da forma" : `a PicPay recusou as credenciais (${r.status})` };
    }
    const folga = validade > 60 ? 30 : Math.floor(validade / 2);
    this.guardado = { token: c.access_token, ate: this.relogio() + (validade - folga) * 1_000 };
    return { token: c.access_token };
  }

  private async pedir(metodo: "GET" | "POST", caminho: string, corpo?: unknown): Promise<RespostaHttp> {
    const t = await this.token();
    if ("falha" in t) return { tipo: "falha", enviada: false, motivo: t.falha };
    const r = await this.transporteDaApi({ metodo, caminho, corpo, token: t.token });
    // O token recusado (vencido antes da hora, a credencial trocada): o próximo pedido pede outro.
    if (r.tipo === "resposta" && r.status === 401) this.guardado = null;
    return r;
  }

  /** As credenciais valem? (pede um token novo; o worker liga a PicPay no banco só com a resposta). */
  async conferirCredenciais(): Promise<"ok" | { falha: string }> {
    this.guardado = null;
    const t = await this.token();
    return "falha" in t ? { falha: t.falha } : "ok";
  }

  /**
   * A cobrança Pix do pedido: o merchantChargeId é o NOSSO (o id do pagamento, o mesmo em toda tentativa: a documentação diz
   * que repetir o merchantChargeId falha a criação, o que impede a cobrança em dobro), o valor em centavos e a validade do QR
   * em segundos. Sem customer (o pedido do site não tem CPF nem e-mail; a confirmar no sandbox).
   */
  async criarCobrancaPix(p: { cobranca: string; valorCentavos: number; validadeSegundos: number }): Promise<ResultadoDaCriacao> {
    if (!COBRANCA.test(p.cobranca) || !Number.isSafeInteger(p.valorCentavos) || p.valorCentavos < 1 || !Number.isSafeInteger(p.validadeSegundos) || p.validadeSegundos < 1) {
      return { tipo: "recusada", motivo: "cobrança fora da forma (não enviada)" };
    }
    const r = await this.pedir("POST", "/charge/pix", {
      paymentSource: "GATEWAY", merchantChargeId: p.cobranca,
      transactions: [{ paymentType: "PIX", amount: p.valorCentavos, pix: { expiration: p.validadeSegundos } }],
    });
    if (r.tipo === "falha") return r.enviada ? { tipo: "desconhecido", motivo: r.motivo } : { tipo: "falha", motivo: r.motivo };
    if (r.status === 401 || r.status === 429) return { tipo: "falha", motivo: motivoHttp(r.status, r.corpo) };
    if (recusa(r.status)) return { tipo: "recusada", motivo: motivoHttp(r.status, r.corpo) };
    const lida = r.status === 200 ? lerCobrancaDaPicPay(r.corpo, p.cobranca) : null;
    if (!lida || lida.copiaECola === null) {
      return { tipo: "desconhecido", motivo: r.status === 200 ? "resposta da PicPay fora da forma" : motivoHttp(r.status, r.corpo) };
    }
    return { tipo: "criada", cobranca: { ...lida, copiaECola: lida.copiaECola } };
  }

  /** A cobrança pelo merchantChargeId. "nao_encontrada": 404 ou 422 (a documentação: não repetir a mesma consulta). */
  async consultarCobranca(cobranca: string): Promise<ConsultaDaPicPay | "nao_encontrada" | "falha"> {
    if (!COBRANCA.test(cobranca)) return "falha";
    const r = await this.pedir("GET", `/charge/${cobranca}`);
    if (r.tipo === "resposta" && (r.status === 404 || r.status === 422)) return "nao_encontrada";
    if (r.tipo !== "resposta" || r.status !== 200) return "falha";
    return lerCobrancaDaPicPay(r.corpo, cobranca) ?? "falha";
  }

  /**
   * O cancelamento (a cobrança que espera o pagamento: o QR deixa de valer) e o estorno (a paga: o dinheiro volta), pela
   * mesma chamada, com o valor inteiro em centavos. Quem decide o que a resposta quer dizer é o banco (a consulta aplicada).
   */
  async devolver(cobranca: string, valorCentavos: number): Promise<ResultadoDaDevolucao> {
    if (!COBRANCA.test(cobranca) || !Number.isSafeInteger(valorCentavos) || valorCentavos < 1) return { tipo: "recusada", motivo: "pedido fora da forma (não enviado)" };
    const r = await this.pedir("POST", `/charge/${cobranca}/refund`, { amount: valorCentavos });
    if (r.tipo === "falha") return r.enviada ? { tipo: "desconhecido", motivo: r.motivo } : { tipo: "falha", motivo: r.motivo };
    if (r.status === 401 || r.status === 429) return { tipo: "falha", motivo: motivoHttp(r.status, r.corpo) };
    if (recusa(r.status)) return { tipo: "recusada", motivo: motivoHttp(r.status, r.corpo) };
    const lida = r.status === 200 ? lerCobrancaDaPicPay(r.corpo, cobranca) : null;
    if (!lida) return { tipo: "desconhecido", motivo: r.status === 200 ? "resposta da PicPay fora da forma" : motivoHttp(r.status, r.corpo) };
    return { tipo: "feita", cobranca: lida };
  }
}
