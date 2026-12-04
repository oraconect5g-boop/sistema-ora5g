// O cliente da API da Claude (IA pela API da Claude, 04/12/2026; ADR-031), com o SDK oficial em TypeScript
// (@anthropic-ai/sdk 1.17.0, o indicado pela skill claude-api): POST /v1/messages pela API estável (messages.create).
//   * nenhum pedido leva ferramenta (tools): a IA só escreve texto e não muda nada (ORA-AI-005);
//   * o pensamento adaptativo (o dos modelos 5.5; o texto do pensamento não volta) e o esforço da função
//     (output_config.effort, escolhido pelo Dono);
//   * o formato JSON da resposta (output_config.format, json_schema): a forma vem pedida e o worker confere de novo;
//   * sem nova tentativa automática (maxRetries 0): a chamada sem resposta pode ter sido cobrada; a reserva do orçamento
//     conta por ela, e a pessoa pede de novo;
//   * as opções que o SDK leria do ambiente (ANTHROPIC_BASE_URL, ANTHROPIC_AUTH_TOKEN, ANTHROPIC_LOG, a telemetria) vão
//     explícitas: o worker só fala com https://api.anthropic.com, com a chave do cofre, e o SDK não escreve log (o de
//     depuração mostraria o texto do pedido).
// O fallback no servidor (o parâmetro beta fallbacks) fica de fora de propósito: a recusa é registrada e a pessoa decide.
import Anthropic, { APIConnectionError, APIError } from "@anthropic-ai/sdk";
import type { Message, MessageCreateParamsNonStreaming } from "@anthropic-ai/sdk/resources/messages";

import { MAX_TOKENS, type Requisicao } from "@ora5g/dominio/integracoes/ia/funcoes";
import type { Esforco, UsoDaApi } from "@ora5g/dominio/integracoes/ia/precos";

export const ENDERECO_DA_API = "https://api.anthropic.com";
/** O tempo de uma chamada, com o pensamento: 2 minutos. */
export const TEMPO_DA_CHAMADA_MS = 120_000;

/** O corpo do POST /v1/messages. Puro: o teste confere o contrato (sem tools, sem temperature, sem streaming). */
export function montarCorpo(modelo: string, esforco: Esforco, requisicao: Requisicao, maxTokens = MAX_TOKENS): MessageCreateParamsNonStreaming {
  return {
    model: modelo,
    max_tokens: maxTokens,
    system: requisicao.sistema,
    messages: [{ role: "user", content: requisicao.conteudo }],
    thinking: { type: "adaptive" },
    output_config: { effort: esforco, format: { type: "json_schema", schema: requisicao.formato } },
  };
}

/** O que a chamada deu, já separado do jeito que o orçamento e a tela precisam. */
export type RespostaDaIa =
  /** A API respondeu com o JSON pedido (ainda a conferir pela regra da função). */
  | { tipo: "ok"; modelo: string; uso: UsoDaApi; json: unknown }
  /** A API respondeu e cobrou, mas a resposta não serve (cortada no limite de tokens ou fora do JSON). */
  | { tipo: "fora_da_forma"; modelo: string; uso: UsoDaApi; motivo: string }
  /** O modelo recusou (stop_reason "refusal"); a recusa pode ser cobrada: conta pelo uso devolvido. */
  | { tipo: "recusa"; modelo: string; uso: UsoDaApi; categoria: string | null }
  /** A API devolveu erro (HTTP 4xx ou 5xx) ou nada saiu do servidor: nada cobrado. */
  | { tipo: "erro"; status: number | null; codigo: string }
  /** Enviado e sem resposta (tempo esgotado, conexão caída): pode ter sido cobrado; conta a reserva. */
  | { tipo: "incerto"; motivo: string };

/** O que o processamento usa da API (o teste troca por uma simulada). */
export interface ApiDaIa {
  chamar(modelo: string, esforco: Esforco, requisicao: Requisicao): Promise<RespostaDaIa>;
}

const usoDa = (m: Message): UsoDaApi => ({
  input_tokens: m.usage?.input_tokens ?? 0,
  output_tokens: m.usage?.output_tokens ?? 0,
  cache_creation_input_tokens: m.usage?.cache_creation_input_tokens ?? null,
  cache_read_input_tokens: m.usage?.cache_read_input_tokens ?? null,
  cache_creation: m.usage?.cache_creation ?? null,
  inference_geo: m.usage?.inference_geo ?? null,
});

/** Lê a mensagem da API: confere o stop_reason antes do conteúdo (a recusa pode vir sem conteúdo). */
export function lerMensagem(m: Message): RespostaDaIa {
  const modelo = typeof m.model === "string" ? m.model : "";
  const uso = usoDa(m);
  if (m.stop_reason === "refusal") return { tipo: "recusa", modelo, uso, categoria: m.stop_details?.category ?? null };
  if (m.stop_reason === "max_tokens" || m.stop_reason === "model_context_window_exceeded") {
    return { tipo: "fora_da_forma", modelo, uso, motivo: "a resposta passou do limite de tokens" };
  }
  if (m.stop_reason !== "end_turn" && m.stop_reason !== "stop_sequence") {
    return { tipo: "fora_da_forma", modelo, uso, motivo: `a resposta parou de um jeito inesperado (${String(m.stop_reason)})` };
  }
  const texto = (m.content ?? []).flatMap((b) => (b.type === "text" ? [b.text] : [])).join("");
  try {
    return { tipo: "ok", modelo, uso, json: JSON.parse(texto) as unknown };
  } catch {
    return { tipo: "fora_da_forma", modelo, uso, motivo: "a resposta não veio em JSON" };
  }
}

// As falhas de conexão em que nada saiu (o endereço não resolveu, a conexão foi recusada ou nem abriu): sem custo.
const NADA_SAIU = new Set(["ENOTFOUND", "EAI_AGAIN", "ECONNREFUSED", "UND_ERR_CONNECT_TIMEOUT"]);
function codigoDaCausa(erro: unknown): string | null {
  let atual: unknown = erro;
  for (let i = 0; i < 6 && typeof atual === "object" && atual !== null; i += 1) {
    const codigo = (atual as { code?: unknown }).code;
    if (typeof codigo === "string") return codigo;
    atual = (atual as { cause?: unknown }).cause;
  }
  return null;
}

/** Separa o erro do SDK: a resposta de erro da API (nada cobrado), o que não saiu (nada cobrado) e o incerto. */
export function lerErro(erro: unknown): RespostaDaIa {
  if (erro instanceof APIConnectionError) {
    const causa = codigoDaCausa(erro.cause);
    if (causa !== null && NADA_SAIU.has(causa)) return { tipo: "erro", status: null, codigo: causa };
    return { tipo: "incerto", motivo: erro.name === "APIConnectionTimeoutError" ? "tempo esgotado" : "a conexão caiu sem resposta" };
  }
  // O código estável da causa (error.details.error_code) vale mais que o tipo (error.type); a mensagem não é lida.
  if (erro instanceof APIError && typeof erro.status === "number") return { tipo: "erro", status: erro.status, codigo: erro.errorCode ?? erro.type ?? "erro" };
  return { tipo: "incerto", motivo: "falha sem resposta da API" };
}

type Fetch = (entrada: string | URL | Request, opcoes?: RequestInit) => Promise<Response>;

/** O cliente de verdade. `endereco` e `fetch` só mudam no teste (um servidor local no papel da Anthropic). */
export class ClienteDaIa implements ApiDaIa {
  readonly #sdk: Anthropic;

  constructor(chave: string, opcoes: { endereco?: string; fetch?: Fetch; tempoMs?: number } = {}) {
    this.#sdk = new Anthropic({
      apiKey: chave,
      baseURL: opcoes.endereco ?? ENDERECO_DA_API,
      webhookKey: null,
      maxRetries: 0,
      timeout: opcoes.tempoMs ?? TEMPO_DA_CHAMADA_MS,
      logLevel: "off",
      openTelemetry: false,
      ...(opcoes.fetch ? { fetch: opcoes.fetch } : {}),
    });
  }

  async chamar(modelo: string, esforco: Esforco, requisicao: Requisicao): Promise<RespostaDaIa> {
    try {
      return lerMensagem(await this.#sdk.messages.create(montarCorpo(modelo, esforco, requisicao)));
    } catch (erro) {
      return lerErro(erro);
    }
  }
}
