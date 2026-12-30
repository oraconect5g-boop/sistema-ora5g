// O cliente da Asaas (lote PAY-014a; ADR-025). Só o que a documentação oficial (docs.asaas.com, lida em 24/11) diz: os
// endereços do sandbox e da produção, o cabeçalho access_token e o User-Agent, o link de pagamento (criar, procurar pelo
// externalReference e desativar), o pagamento (consultar pelo id) e o webhook (registrar). PAY-015a (lida em 25/11): a
// chave Pix ativa da conta (GET /pix/addressKeys), o QR Code estático com valor (POST /pix/qrCodes/static), as cobranças
// que a Asaas cria ao receber pelo QR (GET /payments?pixQrCodeId=) e a exclusão do QR (DELETE /pix/qrCodes/static/{id}).
// ONLINE-005 (lida em 04/12/2026, https://docs.asaas.com/reference/estornar-cobranca): o estorno da cobrança
// (POST /payments/{id}/refund), o da desistência do pedido pago pelo site (ADR-032).
// Valores em reais com centavos na Asaas; em centavos inteiros aqui. A chave nunca vai para o log nem para mensagem de erro.
import { avaliarPix, EVENTOS_DE_AUTORIZACAO_PIX, EVENTOS_DE_INSTRUCAO_PIX, type CarteiraPix, type ParcelaPix } from "@ora5g/dominio/pix-automatico";
import type { RespostaHttp, Transporte } from "../connect/transporte.ts";

export const ENDERECOS_DA_ASAAS = { sandbox: "https://api-sandbox.asaas.com/v3", producao: "https://api.asaas.com/v3" } as const;
export type AmbienteDaAsaas = keyof typeof ENDERECOS_DA_ASAAS;
// O ambiente sai do começo da chave ($aact_prod_ ou $aact_hmlg_): ambienteDaChaveDaAsaas, em @ora5g/dominio/integracoes.

const AGENTE = "Ora5G-Plataforma/1.0";
const ID = /^[A-Za-z0-9_-]{1,80}$/;
const URL_SEGURA = /^https:\/\/[^\s]{1,490}$/;

/** Os eventos de pagamento que o aviso manda (cada um só faz o worker perguntar de novo à Asaas). */
export const EVENTOS_DO_AVISO = [
  "PAYMENT_CONFIRMED", "PAYMENT_RECEIVED", "PAYMENT_REFUNDED", "PAYMENT_PARTIALLY_REFUNDED", "PAYMENT_DELETED", "PAYMENT_RESTORED",
  "PAYMENT_CHARGEBACK_REQUESTED", "PAYMENT_CHARGEBACK_DISPUTE",
] as const;

export type SituacaoDaConsulta = "pago" | "pendente" | "cancelado" | "estornado" | "desconhecida";
/**
 * A situação da Asaas no formato comum. Pago: RECEIVED e CONFIRMED (a documentação: confirmado é o pagamento feito, com o
 * saldo ainda não disponível). Pendente: PENDING, OVERDUE e AWAITING_RISK_ANALYSIS. Estornado: REFUNDED. O pagamento
 * removido conta como cancelado. Todo o resto (estorno em andamento, chargeback, recebido em dinheiro, cobrança) é
 * desconhecida: vira divergência para alguém olhar, nunca confirma.
 */
export function situacaoDaAsaas(status: string, removido: boolean, cobranca: Record<string, unknown> = {}): SituacaoDaConsulta {
  return lerPagamentoDaAsaas({ ...cobranca, status, deleted: removido }).situacao;
}

/**
 * AUD-f (auditoria de e7f55b2): o motivo de cada situação que não é pago, pendente, cancelado nem estornado (a documentação da
 * Asaas, lida em 26/11: os status do pagamento, os estornos em "refunds" e a contestação em "chargeback"). Nenhum confirma.
 */
export type MotivoDaAsaas = "estorno_parcial" | "estorno_em_andamento" | "contestacao" | "recebido_em_dinheiro" | "negativacao";
export type LeituraDaAsaas = { situacao: SituacaoDaConsulta; motivo?: MotivoDaAsaas; status?: string; liquido_centavos?: number; estornado_centavos: number };
const ESTORNO_PENDENTE = new Set(["PENDING", "AWAITING_CRITICAL_ACTION_AUTHORIZATION", "AWAITING_CUSTOMER_EXTERNAL_AUTHORIZATION"]);
const CONTESTACAO = new Set(["CHARGEBACK_REQUESTED", "CHARGEBACK_DISPUTE", "AWAITING_CHARGEBACK_REVERSAL"]);
const ehObjeto = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/**
 * O pagamento da Asaas lido inteiro: a situação, o motivo, a situação na Asaas, o líquido (netValue: o bruto menos a taxa) e a
 * soma dos estornos concluídos. Pago (RECEIVED ou CONFIRMED) com estorno concluído é o estorno PARCIAL (o REFUNDED é o total):
 * não passa como pago. O estorno pedido ou em andamento e a contestação aberta (a que não foi revertida) também não; o pagamento
 * removido conta como cancelado. Tudo o que não for conhecido é desconhecida, sem motivo.
 */
export function lerPagamentoDaAsaas(c: Record<string, unknown>): LeituraDaAsaas {
  const status = typeof c.status === "string" && /^[A-Z_]{1,40}$/.test(c.status) ? c.status : undefined;
  const estornos = Array.isArray(c.refunds) ? c.refunds.filter(ehObjeto) : [];
  const estornado = estornos.filter((e) => e.status === "DONE").reduce((soma, e) => soma + (centavosDe(e.value) ?? 0), 0);
  const estornoPendente = estornos.some((e) => typeof e.status === "string" && ESTORNO_PENDENTE.has(e.status));
  const contestacaoAberta = ehObjeto(c.chargeback) && c.chargeback.status !== "REVERSED";
  const liquido = centavosDe(c.netValue);
  const base = { estornado_centavos: estornado, ...(status ? { status } : {}), ...(liquido !== null ? { liquido_centavos: liquido } : {}) };
  const motivo = (m: MotivoDaAsaas): LeituraDaAsaas => ({ ...base, situacao: "desconhecida", motivo: m });
  if (c.deleted === true) return { ...base, situacao: "cancelado" };
  if ((status && CONTESTACAO.has(status)) || contestacaoAberta) return motivo("contestacao");
  if (status === "REFUNDED") return { ...base, situacao: "estornado" };
  if (status === "REFUND_REQUESTED" || status === "REFUND_IN_PROGRESS" || estornoPendente) return motivo("estorno_em_andamento");
  if (status === "RECEIVED" || status === "CONFIRMED") return estornado > 0 ? motivo("estorno_parcial") : { ...base, situacao: "pago" };
  if (status === "RECEIVED_IN_CASH") return motivo("recebido_em_dinheiro");
  if (status === "DUNNING_REQUESTED" || status === "DUNNING_RECEIVED") return motivo("negativacao");
  if (status === "PENDING" || status === "OVERDUE" || status === "AWAITING_RISK_ANALYSIS") return { ...base, situacao: "pendente" };
  return { ...base, situacao: "desconhecida" };
}

/** Reais com centavos (o número da Asaas) em centavos inteiros; fora disso, nulo. */
export function centavosDe(valor: unknown): number | null {
  if (typeof valor !== "number" || !Number.isFinite(valor) || valor < 0) return null;
  const centavos = Math.round(valor * 100);
  return Math.abs(centavos - valor * 100) < 1e-6 && Number.isSafeInteger(centavos) ? centavos : null;
}

export type LinkDaAsaas = { id: string; url: string };
export type ResultadoDoLink =
  | { tipo: "criado"; link: LinkDaAsaas }
  /** A Asaas recusou (4xx): não adianta repetir igual. */
  | { tipo: "recusado"; motivo: string }
  /** Nada saiu (sem conexão) ou a Asaas mandou esperar (429): repetir é seguro. */
  | { tipo: "falha"; motivo: string }
  /** Pode ter sido criado (tempo esgotado, 5xx, resposta fora da forma): antes de criar de novo, procurar. */
  | { tipo: "desconhecido"; motivo: string };
export type ConsultaDaAsaas = { id_no_provedor: string; link: string; valor_centavos: number } & LeituraDaAsaas;

/**
 * ONLINE-005: o pedido de estorno. "pedido": a Asaas aceitou (200; a resposta é a cobrança, e só a consulta depois confirma o
 * estorno); "recusado": 4xx (nada saiu; a documentação cita o Pix estornado logo depois de recebido sem saldo na conta);
 * "falha": nada saiu (sem conexão, 429); "desconhecido": pode ter saído (tempo esgotado, 5xx, resposta fora da forma).
 */
export type ResultadoDoEstorno =
  | { tipo: "pedido"; situacao: SituacaoDaConsulta }
  | { tipo: "recusado"; motivo: string }
  | { tipo: "falha"; motivo: string }
  | { tipo: "desconhecido"; motivo: string };

/** PAY-015a: o QR Code estático criado (o id, o copia e cola e a imagem em base64). */
export type QrDaAsaas = { id: string; copiaECola: string | null; imagem: string | null };
export type ResultadoDoQr =
  | { tipo: "criado"; qr: QrDaAsaas }
  | { tipo: "recusado"; motivo: string }
  | { tipo: "falha"; motivo: string }
  | { tipo: "desconhecido"; motivo: string };
/**
 * PAY-015a: as cobranças que a Asaas criou ao receber pelo QR, no formato que o banco confere. Pago: RECEIVED ou CONFIRMED;
 * estornado: REFUNDED; nenhum: sem cobrança (ou só pendente). Mais de uma cobrança paga ou estornada, ou outra situação
 * (estorno em andamento, chargeback...): desconhecida, para alguém olhar (o QR é de um pagamento só).
 */
export type ConsultaDoQr =
  | { situacao: "pago" | "estornado"; id_no_provedor: string; valor_centavos: number }
  | { situacao: "nenhum" | "desconhecida" };
/**
 * PAY-015b: uma cobrança de cartão com o link que a gerou. Do cartão, só os 4 últimos dígitos e a bandeira
 * (creditCard.creditCardNumber e creditCardBrand): o número inteiro nunca passa pelo sistema.
 */
export type CobrancaDeCartao = {
  id: string; link: string; situacao: SituacaoDaConsulta; valor_centavos: number | null; final: string | null; bandeira: string | null;
  /** PAY-015c: a assinatura que a cobrança é (o subscription), quando o link era recorrente. */
  assinatura: string | null;
};
/** PAY-015c: os ciclos da assinatura (subscriptionCycle). */
export const CICLOS_DA_ASSINATURA = ["WEEKLY", "BIWEEKLY", "MONTHLY", "BIMONTHLY", "QUARTERLY", "SEMIANNUALLY", "YEARLY"] as const;
export type CicloDaAssinatura = (typeof CICLOS_DA_ASSINATURA)[number];
/** PAY-015c: a assinatura na Asaas, no formato que o banco confere. */
export type AssinaturaDaAsaas = {
  id: string; status: "ACTIVE" | "INACTIVE" | "EXPIRED"; removida: boolean; valor_centavos: number | null; ciclo: string | null;
  proxima_cobranca: string | null; link: string | null;
};
/** PAY-015c: uma cobrança da assinatura (pago, pendente, vencido, estornado ou desconhecida), com o cartão dela. */
export type CobrancaDaAssinatura = {
  id: string; situacao: "pago" | "pendente" | "vencido" | "estornado" | "desconhecida"; valor_centavos: number; vencimento: string | null;
  pago_em: string | null; final: string | null; bandeira: string | null;
};
const DIA = /^\d{4}-\d{2}-\d{2}$/;
/** PAY-015c: a situação de uma cobrança da assinatura (o vencido conta à parte, para a loja ver). */
export function situacaoDaCobranca(status: string): CobrancaDaAssinatura["situacao"] {
  if (status === "RECEIVED" || status === "CONFIRMED") return "pago";
  if (status === "PENDING" || status === "AWAITING_RISK_ANALYSIS") return "pendente";
  if (status === "OVERDUE") return "vencido";
  if (status === "REFUNDED") return "estornado";
  return "desconhecida";
}
const cartaoDe = (x: Record<string, unknown>) => {
  const c = x.creditCard && typeof x.creditCard === "object" ? (x.creditCard as Record<string, unknown>) : {};
  return {
    final: typeof c.creditCardNumber === "string" && /^\d{4}$/.test(c.creditCardNumber) ? c.creditCardNumber : null,
    bandeira: typeof c.creditCardBrand === "string" && /^[A-Z]{2,20}$/.test(c.creditCardBrand) ? c.creditCardBrand : null,
  };
};
/** PAY-015b: o que as cobranças de um link dizem, no formato que o banco confere (como ConsultaDoQr). */
export type ConsultaDoCartao =
  | { situacao: "pago" | "estornado"; id_no_provedor: string; valor_centavos: number; cartao_final: string | null; cartao_bandeira: string | null }
  | { situacao: "nenhum" | "desconhecida" };
/**
 * PAY-015b: até 5 páginas de 100 por leitura (as cobranças de cartão e a procura do link); passou disso, a leitura falha
 * (pela metade esconderia o pago, ou o link já criado).
 */
export const PAGINAS_DE_COBRANCAS = 5;

/**
 * A página de uma lista da Asaas lida inteira (PAY-015b): hasMore booleano, totalCount inteiro e estável entre as páginas,
 * offset e limit iguais aos pedidos quando vierem, e a cobertura exata (cheia enquanto há mais; nada além do total).
 */
export function paginaInteira(c: Record<string, unknown>, quantos: number, offset: number, limite: number, total: number | undefined): boolean {
  return typeof c.hasMore === "boolean" && typeof c.totalCount === "number" &&
    Number.isSafeInteger(c.totalCount) && c.totalCount >= 0 &&
    (total === undefined || total === c.totalCount) &&
    (c.offset === undefined || c.offset === offset) && (c.limit === undefined || c.limit === limite) &&
    quantos <= limite && offset + quantos <= c.totalCount &&
    c.hasMore === (offset + quantos < c.totalCount) &&
    (!c.hasMore || quantos === limite);
}

/**
 * O motivo que fica na fila quando a procura do link não deixa criar (nenhum dos dois cria outro link). O banco guarda até
 * 120 caracteres (left(..., 120) nas três funções de criação falha).
 */
export const MOTIVO_DA_PROCURA = {
  falha: "a consulta do link na Asaas ficou inconclusiva (sem resposta, lista incompleta ou fora da forma)",
  ambiguo: "a procura achou um link apagado, inativo, fora da forma ou mais de um: conferir na Asaas",
} as const;
const COPIA_E_COLA = /^[ -~]{20,600}$/;
const BASE64 = /^[A-Za-z0-9+/=]+$/;

const motivoHttp = (status: number) => `a Asaas respondeu ${status}`;
const corpoDe = (r: RespostaHttp) => (r.tipo === "resposta" && r.corpo && typeof r.corpo === "object" ? (r.corpo as Record<string, unknown>) : null);

// Pix Automático, jornada 3. A autorização não comprova pagamento de nenhuma parcela.
export type ContratoPix = {
  contrato:string; cliente:string; inicio:string; fim:string;
  frequencia:"WEEKLY"|"MONTHLY"|"QUARTERLY"|"SEMIANNUALLY"|"ANNUALLY";
  centavos:number; inicialCentavos:number; validadeSegundos:number;
};
// Somente Connect usa mensalidade sem fidelidade. Carteiras finitas mantêm seu contrato anterior.
export type ContratoPixConnect = Omit<ContratoPix,"fim"|"frequencia"> & {fim:null;frequencia:"MONTHLY"};
type ContratoPixDaAsaas = ContratoPix | ContratoPixConnect;
const estadosPix=["CREATED","ACTIVE","CANCELLED","REFUSED","EXPIRED"] as const;
type EstadoPix=typeof estadosPix[number];
export type RetornoPixAutomatico =
  | {tipo:"autorizacao";id:string;estado:EstadoPix;codigo:string|null;assinatura:string|null;conciliacao?:string}
  | {tipo:"invalido"|"desconhecido"|"recusado"|"indisponivel"};

function contratoValido(p:ContratoPixDaAsaas){
  const data=(s:string)=>DIA.test(s)&&Number.isFinite(Date.parse(s))&&new Date(s).toISOString().slice(0,10)===s;
  return /^[a-zA-Z0-9_-]{1,35}$/.test(p.contrato)&&/^cus_[a-zA-Z0-9_-]{1,76}$/.test(p.cliente)
    && data(p.inicio)&&(p.fim===null ? /^O[0-9a-f]{32}$/.test(p.contrato)&&p.frequencia==="MONTHLY"&&p.inicialCentavos===p.centavos : data(p.fim)&&p.fim>p.inicio)
    && ["WEEKLY","MONTHLY","QUARTERLY","SEMIANNUALLY","ANNUALLY"].includes(p.frequencia)
    && [p.centavos,p.inicialCentavos].every(v=>Number.isSafeInteger(v)&&v>0&&centavosDe(v/100)===v)
    && Number.isInteger(p.validadeSegundos)&&p.validadeSegundos>0&&p.validadeSegundos<=2147483647;
}
function conferirAutorizacao(r:RespostaHttp,p:ContratoPixDaAsaas,id?:string):RetornoPixAutomatico {
  const c=corpoDe(r);
  if(r.tipo!=="resposta"||r.status!==200||!c||typeof c.id!=="string"||!ID.test(c.id)||(id&&c.id!==id)
    ||c.customerId!==p.cliente||c.contractId!==p.contrato||c.paymentCreationMode!=="SUBSCRIPTION"
    ||c.startDate!==p.inicio||(p.fim===null ? c.finishDate!=null : c.finishDate!==p.fim)||c.frequency!==p.frequencia||centavosDe(c.value)!==p.centavos
    ||!estadosPix.some(s=>s===c.status)) return {tipo:"desconhecido"};
  const codigo=c.status==="CREATED"&&typeof c.payload==="string"&&c.payload.startsWith("000201")&&c.payload.length<=4096?c.payload:null;
  const assinatura=typeof c.subscriptionId==="string"&&ID.test(c.subscriptionId)?c.subscriptionId:null;
  const tx=ehObjeto(c.immediateQrCode)?c.immediateQrCode.conciliationIdentifier:null;
  return {tipo:"autorizacao",id:c.id,estado:c.status as EstadoPix,codigo,assinatura,
    ...(typeof tx==="string"&&ID.test(tx)?{conciliacao:tx}:{})};
}

// Códigos documentados em docs.asaas.com/docs/motivos-de-recusa. Texto livre fica no provedor.
const MOTIVOS_DE_RECUSA_PIX = new Set([
  "PAYMENT_OVERDUE", "EXTERNAL_INSTITUTION_ERROR", "ACCOUNT_CLOSED", "ACCOUNT_BLOCKED",
  "SAME_INSTITUTION_ERROR", "MAXIMUM_AMOUNT_EXCEEDED", "AMOUNT_MISMATCH", "RECEIVER_CPF_CNPJ_MISMATCH",
  "PAYER_CPF_CNPJ_MISMATCH", "PARTICIPANT_NOT_REGISTERED", "DUE_DATE_MISMATCH", "POST_DUE_DATE_ATTEMPT_NOT_ALLOWED",
  "RECEIVED_TOO_EARLY", "RECEIVED_TOO_LATE", "OTHER", "OUT_OF_TIME_FRAME_FOR_RETRY",
  "INVALID_RECURRING_PAYMENT_ID", "RECURRING_PAYMENT_NOT_CONFIRMED", "PAYMENT_ALREADY_SCHEDULED", "PAYMENT_ALREADY_DONE",
  "PAYMENT_INSTRUCTION_WITHOUT_AUTHORIZATION", "EXCEEDED_MAXIMUM_RETRY_ATTEMPTS", "PARTICIPANT_ISPB_INVALID", "INVALID_CUSTOMER_CPF_CNPJ",
  "INCORRECT_CUSTOMER_CPF_CNPJ",
]);

export class ClienteAsaas {
  private readonly transporte: Transporte;
  private readonly chave: string;

  constructor(transporte: Transporte, chave: string) {
    this.transporte = transporte;
    this.chave = chave;
  }

  private pedir(metodo: "GET" | "POST" | "PUT" | "DELETE", caminho: string, corpo?: unknown) {
    return this.transporte({ metodo, caminho, corpo, cabecalhos: { access_token: this.chave, "User-Agent": AGENTE } });
  }

  async contaDoPix(): Promise<string | null> {
    const r = await this.pedir("GET", "/myAccount/status/");
    const conta = corpoDe(r)?.id;
    return r.tipo === "resposta" && r.status === 200 && typeof conta === "string" && ID.test(conta) ? conta : null;
  }

  async instrucaoPix(id: string) {
    if (!ID.test(id)) return null;
    const resposta = await this.pedir("GET", "/pix/automatic/paymentInstructions/" + id);
    const i = corpoDe(resposta);
    if (resposta.tipo !== "resposta" || resposta.status !== 200 || i?.id !== id || !ehObjeto(i.authorization)) return null;
    const estados = ["AWAITING_REQUEST", "SCHEDULED", "REFUSED", "CANCELLED", "DONE"];
    if (typeof i.status !== "string" || !estados.includes(i.status) || typeof i.paymentId !== "string" ||
      !/^pay_[A-Za-z0-9_-]{1,76}$/.test(i.paymentId) || typeof i.authorization.id !== "string" || !ID.test(i.authorization.id) ||
      typeof i.dueDate !== "string" || !DIA.test(i.dueDate) || !Number.isFinite(Date.parse(i.dueDate)) ||
      new Date(i.dueDate).toISOString().slice(0, 10) !== i.dueDate) return null;
    const cliente = i.authorization.customerId;
    if (cliente != null && (typeof cliente !== "string" || !/^cus_[A-Za-z0-9_-]{1,76}$/.test(cliente))) return null;
    if (i.purpose != null && i.purpose !== "SCHEDULE" && i.purpose !== "RETRY_AFTER_DUE_DATE") return null;
    // Instruções originais podem omitir o contador ou usar zero. Um número de retentativa exige sua finalidade.
    if (i.purpose !== "RETRY_AFTER_DUE_DATE" && i.retryAttempt != null && i.retryAttempt !== 0) return null;
    const retentativa = i.purpose === "RETRY_AFTER_DUE_DATE" ? i.retryAttempt : null;
    if (i.purpose === "RETRY_AFTER_DUE_DATE" &&
      (typeof retentativa !== "number" || !Number.isInteger(retentativa) || retentativa < 1 || retentativa > 3)) return null;
    const motivo = i.refusalReason;
    const codigo = typeof motivo === "string" && MOTIVOS_DE_RECUSA_PIX.has(motivo) ? motivo : null;
    return { id, autorizacao: i.authorization.id, cobranca: i.paymentId, cliente: cliente ?? null,
      data: i.dueDate, estado: i.status, retentativa: typeof retentativa === "number" ? retentativa : null,
      motivo: i.status === "REFUSED" ? codigo : null };
  }

  async documentoPix(cliente:string) {
    if(!/^cus_[a-zA-Z0-9_-]{1,76}$/.test(cliente)) return null;
    const r=await this.pedir("GET","/customers/"+cliente);
    const c=corpoDe(r);
    if(r.tipo!=="resposta"||r.status!==200||c?.id!==cliente||c.deleted!==false||typeof c.cpfCnpj!=="string") return null;
    const doc=c.cpfCnpj.replace(/[.\\/ -]/g,"");
    return /^(?:[0-9]{11}|[0-9]{14})$/.test(doc)?doc:null;
  }

  async pagamentoPixCarteira(id:string) {
    if(!/^pay_[a-zA-Z0-9_-]{1,76}$/.test(id))return null;
    const r=await this.pedir("GET","/payments/"+id);
    if(r.tipo==="resposta"&&r.status===404)return null;
    const c=corpoDe(r);
    if(r.tipo!=="resposta"||r.status!==200||c?.id!==id)return "falha" as const;
    if(c.billingType!=="PIX")return null;
    const valor=centavosDe(c.value);
    if(valor===null||typeof c.customer!=="string"||!/^cus_[a-zA-Z0-9_-]{1,76}$/.test(c.customer)||
      typeof c.dueDate!=="string"||!DIA.test(c.dueDate)||!Number.isFinite(Date.parse(c.dueDate))||
      new Date(c.dueDate).toISOString().slice(0,10)!==c.dueDate)return "falha" as const;
    const leitura=lerPagamentoDaAsaas(c);
    return {valor,dia:c.dueDate,cliente:c.customer,situacao:leitura.situacao,
      assinatura:typeof c.subscription==="string"&&ID.test(c.subscription)?c.subscription:null,
      transacao:typeof c.pixTransaction==="string"&&ID.test(c.pixTransaction)?c.pixTransaction:null};
  }

  async conciliacaoPixInicial(transacao: string, pagamento: string): Promise<string | null> {
    if (!ID.test(transacao)) return null;
    const resposta = await this.pedir("GET", "/pix/transactions/" + transacao);
    const dados = corpoDe(resposta);
    if (resposta.tipo !== "resposta" || resposta.status !== 200 || dados?.id !== transacao) return null;
    if (dados.payment != null && dados.payment !== pagamento) return null;

    const naTransacao = dados.conciliationIdentifier;
    const noQr = ehObjeto(dados.qrCode) ? dados.qrCode.conciliationIdentifier : null;
    if (naTransacao != null && noQr != null && naTransacao !== noQr) return null;
    const identificador = naTransacao ?? noQr;
    return typeof identificador === "string" && ID.test(identificador) ? identificador : null;
  }

  // A fila deve reservar uma única tentativa em transação antes do envio.
  async autorizarCarteiraPix(p: {
    carteira: CarteiraPix; contratoId: string; cliente: string; parcelas: ParcelaPix[];
    ativo: boolean; jaVinculado: boolean; hoje: string; validadeSegundos: number;
  }): Promise<RetornoPixAutomatico> {
    const plano = avaliarPix(p.carteira,p.parcelas,p.hoje);
    if (!plano.apto || !plano.hoje || p.ativo !== true || p.jaVinculado !== false ||
      !/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(p.contratoId)) return { tipo:"invalido" };
    return this.criarPixAutomatico({
      contrato: (p.carteira === "credito" ? "C" : "L") + p.contratoId.replaceAll("-","").toLowerCase(),
      cliente:p.cliente, frequencia:plano.frequencia, inicio:plano.inicio, fim:plano.fim,
      inicialCentavos:plano.centavos, centavos:plano.centavos, validadeSegundos:p.validadeSegundos,
    });
  }

  // Não repetir o POST após resposta inconclusiva. O contrato exige datas e valor inicial explícitos.
  async criarPixAutomatico(p:ContratoPixDaAsaas):Promise<RetornoPixAutomatico>{
    if(!contratoValido(p))return {tipo:"invalido"};
    const r=await this.pedir("POST","/pix/automatic/authorizations",{
      contractId:p.contrato,customerId:p.cliente,frequency:p.frequencia,startDate:p.inicio,...(p.fim===null?{}:{finishDate:p.fim}),
      paymentCreationMode:"SUBSCRIPTION",value:p.centavos/100,
      immediateQrCode:{originalValue:p.inicialCentavos/100,expirationSeconds:p.validadeSegundos},
    });
    if(r.tipo==="falha")return {tipo:r.enviada?"desconhecido":"indisponivel"};
    if(r.status===400||r.status===403||r.status===422)return {tipo:"recusado"};
    return conferirAutorizacao(r,p);
  }

  async consultarPixAutomatico(id:string,p:ContratoPixDaAsaas):Promise<RetornoPixAutomatico>{
    if(!ID.test(id)||!contratoValido(p))return {tipo:"invalido"};
    return conferirAutorizacao(await this.pedir("GET",`/pix/automatic/authorizations/${id}`),p,id);
  }

  // Não há filtro contractId na API. Ler todas as páginas do customerId (teto defensivo),
  // encontrar uma única referência exata e depois conferir a autorização pelo ID. Nunca criar de novo.
  async procurarAutorizacaoConnect(p:ContratoPixConnect):Promise<RetornoPixAutomatico>{
    if(!contratoValido(p))return {tipo:"invalido"};
    let total:number|undefined;const vistos=new Set<string>();const exatos:string[]=[];const limite=100;
    for(let pagina=0;pagina<PAGINAS_DE_COBRANCAS;pagina++){
      const offset=pagina*limite;
      const r=await this.pedir("GET",`/pix/automatic/authorizations?customerId=${encodeURIComponent(p.cliente)}&limit=${limite}&offset=${offset}`);
      const c=corpoDe(r);
      if(r.tipo!=="resposta"||r.status!==200||!c||!Array.isArray(c.data)||!paginaInteira(c,c.data.length,offset,limite,total))return {tipo:"desconhecido"};
      total=c.totalCount as number;
      for(const item of c.data as unknown[]){
        if(!ehObjeto(item)||typeof item.id!=="string"||!ID.test(item.id)||vistos.has(item.id)||typeof item.contractId!=="string"||!item.contractId||item.customerId!==p.cliente)return {tipo:"desconhecido"};
        vistos.add(item.id);if(item.contractId===p.contrato)exatos.push(item.id);
      }
      if(c.hasMore)continue;
      if(vistos.size!==total||exatos.length!==1)return {tipo:"desconhecido"};
      return this.consultarPixAutomatico(exatos[0]!,p);
    }
    return {tipo:"desconhecido"};
  }

  // Ref. Asaas: cancelar autorização por DELETE; só a leitura posterior confirma o terminal.
  async pedirCancelamentoPixAutomatico(id:string,p:ContratoPixConnect):Promise<RetornoPixAutomatico>{
    if(!ID.test(id)||!contratoValido(p))return {tipo:"invalido"};
    const antes=await this.consultarPixAutomatico(id,p);
    if(antes.tipo!=="autorizacao"||antes.estado!=="ACTIVE")return antes;
    await this.pedir("DELETE",`/pix/automatic/authorizations/${id}`);
    return this.consultarPixAutomatico(id,p);
  }

  /** O link de pagamento de um pedido: Pix, uma venda só, até o dia do vencimento, com o NOSSO identificador. */
  async criarLink(p: { referencia: string; nome: string; valorCentavos: number; venceEm: string; retorno: string }): Promise<ResultadoDoLink> {
    return this.criarLinkCom({
      name: p.nome, billingType: "PIX", chargeType: "DETACHED", value: p.valorCentavos / 100, endDate: p.venceEm,
      externalReference: p.referencia, limit: 1, notificationEnabled: false, callback: { successUrl: p.retorno, autoRedirect: false },
    });
  }

  /**
   * PAY-015b: o link de pagamento no cartão do caixa: avulso (DETACHED), uma venda só (limit 1), sem aviso ao cliente e com o
   * NOSSO identificador. O endDate é um dia: a validade de verdade é a do caixa (o worker desativa o link vencido).
   */
  async criarLinkDoCartao(p: { referencia: string; nome: string; valorCentavos: number; venceEm: string }): Promise<ResultadoDoLink> {
    return this.criarLinkCom({
      name: p.nome, billingType: "CREDIT_CARD", chargeType: "DETACHED", value: p.valorCentavos / 100, endDate: p.venceEm,
      externalReference: p.referencia, limit: 1, notificationEnabled: false,
    });
  }

  private async criarLinkCom(corpo: Record<string, unknown>): Promise<ResultadoDoLink> {
    const r = await this.pedir("POST", "/paymentLinks", corpo);
    if (r.tipo === "falha") return r.enviada ? { tipo: "desconhecido", motivo: r.motivo } : { tipo: "falha", motivo: r.motivo };
    if (r.status === 429) return { tipo: "falha", motivo: motivoHttp(429) };
    if (r.status >= 400 && r.status < 500) return { tipo: "recusado", motivo: motivoHttp(r.status) };
    const c = corpoDe(r);
    if (r.status !== 200 || !c || typeof c.id !== "string" || !ID.test(c.id) || typeof c.url !== "string" || !URL_SEGURA.test(c.url)) {
      return { tipo: "desconhecido", motivo: r.status === 200 ? "resposta da Asaas fora da forma" : motivoHttp(r.status) };
    }
    return { tipo: "criado", link: { id: c.id, url: c.url } };
  }

  /**
   * O link de um pagamento nosso, pelo externalReference (depois de um resultado desconhecido), lido inteiro como as cobranças
   * de cartão: GET /paymentLinks com includeDeleted (o apagado também aparece), página por página, com o envelope conferido
   * (paginaInteira) e IDs únicos. Nulo só quando a leitura completa prova que não há link com a referência EXATA. Um só,
   * ativo, não apagado e na forma: é ele. Um exato apagado, inativo ou fora da forma, ou mais de um: "ambiguo". Qualquer
   * lacuna da leitura (HTTP, página fora da forma, ID repetido, referência ausente ou fora da forma, mais de 5 páginas):
   * "falha". Nos dois, nada de criar outro.
   */
  async procurarLink(referencia: string): Promise<LinkDaAsaas | null | "falha" | "ambiguo"> {
    const vistos = new Set<string>();
    const exatos: Record<string, unknown>[] = [];
    let total: number | undefined;
    const limite = 100;
    for (let pagina = 0; pagina < PAGINAS_DE_COBRANCAS; pagina++) {
      const offset = pagina * limite;
      const r = await this.pedir("GET", `/paymentLinks?externalReference=${encodeURIComponent(referencia)}&includeDeleted=true&limit=${limite}&offset=${offset}`);
      const c = corpoDe(r);
      if (r.tipo !== "resposta" || r.status !== 200 || !c || !Array.isArray(c.data) || !paginaInteira(c, c.data.length, offset, limite, total)) return "falha";
      total = c.totalCount as number;
      for (const item of c.data as unknown[]) {
        if (!ehObjeto(item) || typeof item.id !== "string" || !ID.test(item.id) || vistos.has(item.id)) return "falha";
        // A referência é texto na resposta da Asaas: ausente, nula, vazia (ou só espaços) ou de outro tipo não vira "de outro pedido".
        if (typeof item.externalReference !== "string" || item.externalReference.trim() === "") return "falha";
        vistos.add(item.id);
        if (item.externalReference === referencia) exatos.push(item);
      }
      if (c.hasMore) continue;
      if (vistos.size !== total) return "falha";
      const [unico] = exatos;
      if (!unico) return null;
      if (exatos.length > 1 || unico.deleted !== false || unico.active !== true || typeof unico.url !== "string" || !URL_SEGURA.test(unico.url)) return "ambiguo";
      return { id: unico.id as string, url: unico.url };
    }
    return "falha";
  }

  /** Desativa o link (o pedido cancelado ou vencido sem pagamento). O link que a Asaas não acha conta como desativado. */
  async desativarLink(id: string): Promise<boolean> {
    if (!ID.test(id)) return false;
    const r = await this.pedir("PUT", `/paymentLinks/${id}`, { active: false });
    return r.tipo === "resposta" && (r.status === 200 || r.status === 404);
  }

  /** O pagamento pelo id do aviso, no formato comum. Nulo: a Asaas não conhece (404). "falha": tente de novo depois. */
  async consultarPagamento(id: string): Promise<ConsultaDaAsaas | null | "falha"> {
    if (!ID.test(id)) return null;
    const r = await this.pedir("GET", `/payments/${id}`);
    if (r.tipo === "resposta" && r.status === 404) return null;
    const c = corpoDe(r);
    if (r.tipo !== "resposta" || r.status !== 200 || !c) return "falha";
    const valor = centavosDe(c.value);
    if (c.id !== id || typeof c.status !== "string" || valor === null || typeof c.paymentLink !== "string" || !ID.test(c.paymentLink)) return "falha";
    // AUD-f: a leitura inteira (o motivo, o líquido e o estornado, para a conciliação). O estorno maior que o pagamento é
    // desconhecido (sem o número, que o banco recusaria).
    const leitura = lerPagamentoDaAsaas(c);
    if (leitura.estornado_centavos > valor) return { id_no_provedor: id, link: c.paymentLink, valor_centavos: valor, situacao: "desconhecida", estornado_centavos: 0 };
    return { id_no_provedor: id, link: c.paymentLink, valor_centavos: valor, ...leitura };
  }

  /**
   * ONLINE-005: o estorno da cobrança paga (Pix ou cartão), com o valor total a estornar (value, em reais) e o motivo
   * (description), como a documentação de 04/12/2026 descreve. Sem value a Asaas estorna tudo; aqui vai o valor, para o
   * estorno ser o do pagamento que o banco conferiu.
   */
  async estornarPagamento(id: string, p: { valorCentavos: number; descricao: string }): Promise<ResultadoDoEstorno> {
    if (!ID.test(id) || !Number.isSafeInteger(p.valorCentavos) || p.valorCentavos <= 0) return { tipo: "recusado", motivo: "estorno fora da forma" };
    const r = await this.pedir("POST", `/payments/${id}/refund`, { value: p.valorCentavos / 100, description: p.descricao.slice(0, 200) });
    if (r.tipo === "falha") return r.enviada ? { tipo: "desconhecido", motivo: r.motivo } : { tipo: "falha", motivo: r.motivo };
    if (r.status === 429) return { tipo: "falha", motivo: motivoHttp(429) };
    if (r.status >= 400 && r.status < 500) return { tipo: "recusado", motivo: motivoHttp(r.status) };
    const c = corpoDe(r);
    if (r.status !== 200 || !c || c.id !== id) return { tipo: "desconhecido", motivo: r.status === 200 ? "resposta da Asaas fora da forma" : motivoHttp(r.status) };
    return { tipo: "pedido", situacao: lerPagamentoDaAsaas(c).situacao };
  }

  /** PAY-015a: a chave Pix ativa da conta (a primeira), que recebe os pagamentos do QR. Nulo: a conta não tem chave ativa. */
  async chavePixAtiva(): Promise<string | null | "falha"> {
    const r = await this.pedir("GET", "/pix/addressKeys?status=ACTIVE&limit=10");
    const c = corpoDe(r);
    if (r.tipo !== "resposta" || r.status !== 200 || !c || !Array.isArray(c.data)) return "falha";
    for (const item of c.data as Record<string, unknown>[]) {
      if (item && item.status === "ACTIVE" && typeof item.key === "string" && /^[^\s]{1,120}$/.test(item.key)) return item.key;
    }
    return null;
  }

  /**
   * PAY-015a: o QR Code estático do caixa: com o valor, um pagamento só, a validade em segundos e o NOSSO identificador. Sem
   * resposta clara (tempo esgotado, 5xx): desconhecido; o worker pede outro (o QR sem resposta ninguém viu, e ele vence).
   */
  async criarQrEstatico(p: { referencia: string; chavePix: string; valorCentavos: number; descricao: string; validadeSegundos: number }): Promise<ResultadoDoQr> {
    const r = await this.pedir("POST", "/pix/qrCodes/static", {
      addressKey: p.chavePix, description: p.descricao, value: p.valorCentavos / 100, format: "ALL",
      expirationSeconds: p.validadeSegundos, allowsMultiplePayments: false, externalReference: p.referencia,
    });
    if (r.tipo === "falha") return r.enviada ? { tipo: "desconhecido", motivo: r.motivo } : { tipo: "falha", motivo: r.motivo };
    if (r.status === 429) return { tipo: "falha", motivo: motivoHttp(429) };
    if (r.status >= 400 && r.status < 500) return { tipo: "recusado", motivo: motivoHttp(r.status) };
    const c = corpoDe(r);
    // ALL continua solicitado; tolerar ausência de um formato, mas não aceitar formato fornecido inválido.
    const payload = c?.payload ?? null, imagem = c?.encodedImage ?? null;
    if (r.status !== 200 || !c || typeof c.id !== "string" || !ID.test(c.id)
      || (payload === null && imagem === null)
      || (payload !== null && (typeof payload !== "string" || !COPIA_E_COLA.test(payload)))
      || (imagem !== null && (typeof imagem !== "string" || imagem.length < 100 || imagem.length > 60_000 || !BASE64.test(imagem)))) {
      return { tipo: "desconhecido", motivo: r.status === 200 ? "resposta da Asaas fora da forma" : motivoHttp(r.status) };
    }
    return { tipo: "criado", qr: { id: c.id, copiaECola: payload, imagem } };
  }

  /** PAY-015a: as cobranças criadas pelo pagamento do QR (o filtro pixQrCodeId), no formato que o banco confere. */
  async cobrancasDoQr(qrId: string): Promise<ConsultaDoQr | "falha" | "pendente"> {
    if (!ID.test(qrId)) return "falha";
    // A primeira página não prova ausência de cobrança. Validar cobertura e identidade
    // de todas as páginas; qualquer lacuna impede confirmação ou cancelamento por ausência.
    const cobrancas: Record<string, unknown>[] = [];
    const vistos = new Set<string>();
    let total: number | undefined;
    let completa = false;
    const limite = 10;
    for (let pagina = 0; pagina < PAGINAS_DE_COBRANCAS; pagina++) {
      const offset = pagina * limite;
      const r = await this.pedir("GET", `/payments?pixQrCodeId=${encodeURIComponent(qrId)}&limit=${limite}${offset ? "&offset=" + offset : ""}`);
      const c = corpoDe(r);
      if (r.tipo !== "resposta" || r.status !== 200 || !c || !Array.isArray(c.data)) return "falha";
      if (typeof c.hasMore !== "boolean" || typeof c.totalCount !== "number" ||
          !Number.isSafeInteger(c.totalCount) || c.totalCount < 0 ||
          (total !== undefined && total !== c.totalCount) ||
          (c.offset !== undefined && c.offset !== offset) || (c.limit !== undefined && c.limit !== limite) ||
          c.data.length > limite || offset + c.data.length > c.totalCount ||
          c.hasMore !== (offset + c.data.length < c.totalCount) ||
          (c.hasMore && c.data.length !== limite)) return { situacao: "desconhecida" };
      total = c.totalCount;
      for (const x of c.data as Record<string, unknown>[]) {
        if (!x || typeof x !== "object" || Array.isArray(x) || x.pixQrCodeId !== qrId ||
            typeof x.id !== "string" || !ID.test(x.id) || vistos.has(x.id)) return { situacao: "desconhecida" };
        vistos.add(x.id);
        if (x.deleted !== true) cobrancas.push(x);
      }
      if (!c.hasMore) { completa = vistos.size === total; break; }
    }
    if (!completa) return { situacao: "desconhecida" };
    const contam = cobrancas.map((x) => ({ x, situacao: typeof x.status === "string" ? situacaoDaAsaas(x.status, false, x) : "desconhecida" as const }))
      .filter((y) => y.situacao !== "pendente");
    if (contam.length === 0) return cobrancas.length ? "pendente" : { situacao: "nenhum" };
    const [unica] = contam;
    if (contam.length > 1 || !unica || (unica.situacao !== "pago" && unica.situacao !== "estornado")) return { situacao: "desconhecida" };
    const valor = centavosDe(unica.x.value);
    if (typeof unica.x.id !== "string" || !ID.test(unica.x.id) || valor === null) return { situacao: "desconhecida" };
    return { situacao: unica.situacao, id_no_provedor: unica.x.id, valor_centavos: valor };
  }

  /**
   * PAY-015b: as cobranças de cartão criadas desde o dia (GET /payments com billingType=CREDIT_CARD e dateCreated[ge]), página
   * por página, só as que vieram de um link (a Asaas não tem a consulta das cobranças de um link: o caixa acha a do link pelo
   * paymentLink). A cobrança removida não conta. O dia no formato das datas da Asaas (AAAA-MM-DD; a confirmar no sandbox).
   * Como no Pix (cobrancasDoQr), só vale a leitura completa: o envelope de cada página (hasMore, totalCount estável, offset
   * e limit quando vierem) bate com a cobertura exata; os IDs são únicos; cada cobrança traz o paymentLink (null é a de
   * fora de link; ausente ou fora da forma, falha). Qualquer lacuna é "falha": nada de ausência por leitura parcial.
   */
  async cobrancasDeCartaoDesde(dia: string): Promise<CobrancaDeCartao[] | "falha"> {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dia)) return "falha";
    const todas: CobrancaDeCartao[] = [];
    const vistos = new Set<string>();
    let total: number | undefined;
    const limite = 100;
    for (let pagina = 0; pagina < PAGINAS_DE_COBRANCAS; pagina++) {
      const offset = pagina * limite;
      const r = await this.pedir("GET", `/payments?billingType=CREDIT_CARD&dateCreated%5Bge%5D=${dia}&limit=${limite}&offset=${offset}`);
      const c = corpoDe(r);
      if (r.tipo !== "resposta" || r.status !== 200 || !c || !Array.isArray(c.data) || !paginaInteira(c, c.data.length, offset, limite, total)) return "falha";
      total = c.totalCount as number;
      for (const item of c.data as unknown[]) {
        if (!item || typeof item !== "object" || Array.isArray(item)) return "falha";
        const x = item as Record<string, unknown>;
        if (typeof x.id !== "string" || !ID.test(x.id) || vistos.has(x.id) || !Object.hasOwn(x, "paymentLink")) return "falha";
        if (x.paymentLink !== null && (typeof x.paymentLink !== "string" || !ID.test(x.paymentLink))) return "falha";
        vistos.add(x.id);
        // a removida e a de fora de link (paymentLink null) contam na cobertura, mas não entram
        if (x.deleted === true || typeof x.paymentLink !== "string") continue;
        todas.push({
          id: x.id, link: x.paymentLink, situacao: typeof x.status === "string" ? situacaoDaAsaas(x.status, false, x) : "desconhecida",
          valor_centavos: centavosDe(x.value), ...cartaoDe(x),
          assinatura: typeof x.subscription === "string" && ID.test(x.subscription) ? x.subscription : null,
        });
      }
      if (!c.hasMore) return vistos.size === total ? todas : "falha";
    }
    return "falha";
  }

  /**
   * PAY-015c: o link recorrente da assinatura no cartão: preenchido, ele cria a assinatura (chargeType RECURRENT, com o ciclo);
   * uma assinatura só (limit 1), sem aviso ao cliente e com o NOSSO identificador.
   */
  async criarLinkRecorrente(p: { referencia: string; nome: string; valorCentavos: number; ciclo: CicloDaAssinatura; venceEm: string }): Promise<ResultadoDoLink> {
    return this.criarLinkCom({
      name: p.nome, billingType: "CREDIT_CARD", chargeType: "RECURRENT", subscriptionCycle: p.ciclo, value: p.valorCentavos / 100,
      endDate: p.venceEm, externalReference: p.referencia, limit: 1, notificationEnabled: false,
    });
  }

  /** PAY-015c: a assinatura (GET /subscriptions/{id}). Nulo: a Asaas não conhece (404). "falha": tente de novo depois. */
  async assinatura(id: string): Promise<AssinaturaDaAsaas | null | "falha"> {
    if (!ID.test(id)) return null;
    const r = await this.pedir("GET", `/subscriptions/${id}`);
    if (r.tipo === "resposta" && r.status === 404) return null;
    const c = corpoDe(r);
    if (r.tipo !== "resposta" || r.status !== 200 || !c || c.id !== id) return "falha";
    if (c.status !== "ACTIVE" && c.status !== "INACTIVE" && c.status !== "EXPIRED") return "falha";
    return {
      id, status: c.status, removida: c.deleted === true, valor_centavos: centavosDe(c.value), ciclo: typeof c.cycle === "string" ? c.cycle : null,
      proxima_cobranca: typeof c.nextDueDate === "string" && DIA.test(c.nextDueDate) ? c.nextDueDate : null,
      link: typeof c.paymentLink === "string" && ID.test(c.paymentLink) ? c.paymentLink : null,
    };
  }

  /** PAY-015c: as cobranças que a assinatura já gerou (GET /subscriptions/{id}/payments), página por página (até 5). */
  async cobrancasDaAssinatura(id: string): Promise<CobrancaDaAssinatura[] | "falha"> {
    if (!ID.test(id)) return "falha";
    const todas: CobrancaDaAssinatura[] = [];
    for (let pagina = 0; pagina < PAGINAS_DE_COBRANCAS; pagina++) {
      const r = await this.pedir("GET", `/subscriptions/${id}/payments${pagina ? `?offset=${pagina * 10}` : ""}`);
      const c = corpoDe(r);
      if (r.tipo !== "resposta" || r.status !== 200 || !c || !Array.isArray(c.data)) return "falha";
      for (const x of c.data as Record<string, unknown>[]) {
        const valor = x ? centavosDe(x.value) : null;
        if (!x || x.deleted === true || typeof x.id !== "string" || !ID.test(x.id) || valor === null) continue;
        const pago = typeof x.clientPaymentDate === "string" && DIA.test(x.clientPaymentDate) ? x.clientPaymentDate
          : typeof x.paymentDate === "string" && DIA.test(x.paymentDate) ? x.paymentDate : null;
        todas.push({
          id: x.id, situacao: typeof x.status === "string" ? situacaoDaCobranca(x.status) : "desconhecida", valor_centavos: valor,
          vencimento: typeof x.dueDate === "string" && DIA.test(x.dueDate) ? x.dueDate : null, pago_em: pago, ...cartaoDe(x),
        });
      }
      if (c.hasMore !== true) return todas;
    }
    return todas;
  }

  /** PAY-015c: remove a assinatura (as cobranças futuras param). A que a Asaas não acha conta como removida. */
  async removerAssinatura(id: string): Promise<boolean> {
    if (!ID.test(id)) return false;
    const r = await this.pedir("DELETE", `/subscriptions/${id}`);
    return r.tipo === "resposta" && (r.status === 200 || r.status === 404);
  }

  /** PAY-015a: exclui o QR (o cancelado e o vencido). O QR que a Asaas não acha conta como excluído. */
  async excluirQr(qrId: string): Promise<boolean> {
    if (!ID.test(qrId)) return false;
    const r = await this.pedir("DELETE", `/pix/qrCodes/static/${qrId}`);
    return r.tipo === "resposta" && (r.status === 200 || r.status === 404);
  }

  async eventosPixInscritos(id: string, url: string): Promise<boolean | "faltam_instrucoes"> {
    if (!ID.test(id)) return false;
    const r = await this.pedir("GET", "/webhooks/" + id);
    const dados = corpoDe(r);
    if (r.tipo !== "resposta" || r.status !== 200 || dados?.id !== id || dados.url !== url ||
      dados.enabled !== true || dados.interrupted !== false || !Array.isArray(dados.events)) return false;
    const eventos = new Set<unknown>(dados.events);
    if (![...EVENTOS_DO_AVISO, ...EVENTOS_DE_AUTORIZACAO_PIX].every(nome => eventos.has(nome))) return false;
    return EVENTOS_DE_INSTRUCAO_PIX.every(nome => eventos.has(nome)) || "faltam_instrucoes";
  }

  /** Registra o aviso (webhook) com o token que o worker gerou; a Asaas o manda no cabeçalho asaas-access-token. */
  async registrarAviso(p: { url: string; token: string; email: string; autorizacoesPix?: boolean }): Promise<{ id: string } | { falha: string }> {
    const r = await this.pedir("POST", "/webhooks", {
      name: "Ora 5G: pagamentos do site", url: p.url, email: p.email, enabled: true, interrupted: false, apiVersion: 3,
      authToken: p.token, sendType: "SEQUENTIALLY", events: p.autorizacoesPix ? [...EVENTOS_DO_AVISO, ...EVENTOS_DE_AUTORIZACAO_PIX, ...EVENTOS_DE_INSTRUCAO_PIX] : EVENTOS_DO_AVISO,
    });
    if (r.tipo === "falha") return { falha: r.motivo };
    const c = corpoDe(r);
    if (r.status !== 200 || !c || typeof c.id !== "string" || !ID.test(c.id)) return { falha: r.status === 200 ? "resposta da Asaas fora da forma" : motivoHttp(r.status) };
    return { id: c.id };
  }
}
