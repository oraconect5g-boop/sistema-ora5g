// Os modelos e os preços da API da Claude (IA pela API da Claude, 04/12/2026; ADR-031; ORA-AI-006). Fonte oficial, lida em
// 03/12/2026: https://platform.claude.com/docs/en/about-claude/pricing (a tabela "Model pricing", o preço do Haiku 5.5
// pelo tamanho do prompt e o multiplicador de 1,1 do inference_geo "us") e
// https://platform.claude.com/docs/en/about-claude/models/overview (os IDs). São os mesmos da skill claude-api.
//
// Os preços oficiais são em dólar por milhão de tokens (MTok); aqui, em nanodólares por token: US$ 1/MTok = 1.000 n$ por
// token, e US$ 1 = 1.000.000.000 n$. Inteiros, sem arredondamento. O orçamento do Dono é em centavos de dólar (1 centavo =
// 10.000.000 n$), a moeda da cobrança da Anthropic: nada de câmbio inventado.

/** Os modelos que o Dono escolhe por função (o padrão é o Opus 5.5, o padrão da skill). */
export const MODELOS_DA_IA = ["claude-opus-5-5", "claude-sonnet-5-5", "claude-haiku-5-5"] as const;
export type ModeloDaIa = (typeof MODELOS_DA_IA)[number];
export const ehModeloDaIa = (v: unknown): v is ModeloDaIa => typeof v === "string" && (MODELOS_DA_IA as readonly string[]).includes(v);

export const NOMES_DOS_MODELOS: Readonly<Record<ModeloDaIa, string>> = {
  "claude-opus-5-5": "Claude Opus 5.5",
  "claude-sonnet-5-5": "Claude Sonnet 5.5",
  "claude-haiku-5-5": "Claude Haiku 5.5",
};

/** Os níveis de esforço que a tela oferece (o parâmetro output_config.effort aceita também xhigh e max: ficam de fora, pelo custo). */
export const ESFORCOS = ["low", "medium", "high"] as const;
export type Esforco = (typeof ESFORCOS)[number];
export const ehEsforco = (v: unknown): v is Esforco => typeof v === "string" && (ESFORCOS as readonly string[]).includes(v);

/** O preço de cada tipo de token, em nanodólares por token. */
export type TabelaDePreco = { entrada: number; saida: number; escrita5m: number; escrita1h: number; leitura: number };

// "Model pricing" (dólares por MTok): entrada | escrita no cache de 5 min | de 1 h | leitura do cache | saída.
export const PRECOS: Readonly<Record<ModeloDaIa, TabelaDePreco>> = {
  "claude-opus-5-5": { entrada: 4_000, escrita5m: 5_000, escrita1h: 8_000, leitura: 200, saida: 20_000 }, // $4, $5, $8, $0,20, $20
  "claude-sonnet-5-5": { entrada: 2_000, escrita5m: 2_500, escrita1h: 4_000, leitura: 100, saida: 10_000 }, // $2, $2,50, $4, $0,10, $10
  "claude-haiku-5-5": { entrada: 100, escrita5m: 125, escrita1h: 200, leitura: 10, saida: 500 }, // até 100.000 tokens no prompt
};
/** O Haiku 5.5 com o prompt acima de 100.000 tokens (a conta inclui as leituras e as escritas do cache). */
export const HAIKU_ACIMA_DE_100K: TabelaDePreco = { entrada: 500, escrita5m: 625, escrita1h: 1_000, leitura: 50, saida: 2_500 };
const LIMITE_DO_HAIKU = 100_000;

export const NANO_POR_CENTAVO = 10_000_000;
export const NANO_POR_DOLAR = 1_000_000_000;

/** O uso que a API devolve (usage da resposta do POST /v1/messages). */
export type UsoDaApi = {
  input_tokens: number;
  output_tokens: number;
  cache_creation_input_tokens?: number | null;
  cache_read_input_tokens?: number | null;
  cache_creation?: { ephemeral_5m_input_tokens?: number | null; ephemeral_1h_input_tokens?: number | null } | null;
  inference_geo?: string | null;
};

const inteiro = (n: number | null | undefined) => (typeof n === "number" && Number.isFinite(n) && n > 0 ? Math.floor(n) : 0);

/**
 * A tabela de um modelo. O que a resposta disser que não está na lista (um ID com data, por exemplo) paga como o de nome
 * igual no começo; o desconhecido paga como o mais caro dos três: o custo estimado nunca fica abaixo do cobrado.
 */
export function tabelaDoModelo(modelo: string, tokensDoPrompt = 0): TabelaDePreco {
  const conhecido = MODELOS_DA_IA.find((m) => modelo === m || modelo.startsWith(`${m}-`));
  if (conhecido === "claude-haiku-5-5" && tokensDoPrompt > LIMITE_DO_HAIKU) return HAIKU_ACIMA_DE_100K;
  return PRECOS[conhecido ?? "claude-opus-5-5"];
}

/** O custo de uma chamada pelo uso que a API devolveu, em nanodólares (o inference_geo "us" custa 1,1 vez). */
export function custoDaChamada(modelo: string, uso: UsoDaApi): number {
  const entrada = inteiro(uso.input_tokens);
  const leitura = inteiro(uso.cache_read_input_tokens);
  const escrita = inteiro(uso.cache_creation_input_tokens);
  const escrita1h = Math.min(escrita, inteiro(uso.cache_creation?.ephemeral_1h_input_tokens));
  const escrita5m = escrita - escrita1h;
  const t = tabelaDoModelo(modelo, entrada + leitura + escrita);
  const custo = entrada * t.entrada + leitura * t.leitura + escrita5m * t.escrita5m + escrita1h * t.escrita1h + inteiro(uso.output_tokens) * t.saida;
  return uso.inference_geo === "us" ? Math.ceil(custo * 1.1) : custo;
}

/**
 * O teto de tokens de entrada de um texto, sem chamar a contagem da API: cada token tem pelo menos um byte, então os bytes
 * em UTF-8 nunca ficam abaixo dos tokens. Mais uma folga fixa para a moldura da mensagem e o formato da resposta.
 */
export const FOLGA_DE_ENTRADA = 1_500;
export function tetoDeTokens(...textos: string[]): number {
  return textos.reduce((soma, t) => soma + new TextEncoder().encode(t).length, FOLGA_DE_ENTRADA);
}

/** O custo máximo de uma chamada (o que o worker reserva no orçamento antes de chamar): toda a entrada e todo o max_tokens. */
export function custoMaximo(modelo: string, tokensDeEntrada: number, maxTokens: number): number {
  const t = tabelaDoModelo(modelo, tokensDeEntrada);
  const custo = inteiro(tokensDeEntrada) * t.entrada + inteiro(maxTokens) * t.saida;
  return Math.ceil(custo * 1.1); // o pior caso inclui o inference_geo "us"
}

/** Nanodólares em texto de dólar (US$ 0,0123), para a tela. */
export function emDolares(nano: number, casas = 2): string {
  return `US$ ${(nano / NANO_POR_DOLAR).toLocaleString("pt-BR", { minimumFractionDigits: casas, maximumFractionDigits: Math.max(casas, 4) })}`;
}
