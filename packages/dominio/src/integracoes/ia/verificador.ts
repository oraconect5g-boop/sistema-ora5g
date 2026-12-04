// O verificador do resumo (ORA-AI-004; ADR-031): cada número que a IA escreveu tem de estar nos dados que o banco calculou
// (a entrada do pedido), e a tela mostra de onde veio cada um. Um número que não está na entrada bloqueia o resumo: a
// pessoa vê o motivo e nada do texto. Também vale para a justificativa das recomendações (ORA-PERF-010).

/** Um número do texto, com a fonte na entrada (o caminho, como "vendas.total_reais"); fonte nula = desconhecido. */
export type NumeroConferido = { trecho: string; valor: number; fonte: string | null };
export type Verificacao = { ok: boolean; numeros: NumeroConferido[]; desconhecidos: string[] };

// Português do Brasil: 1.234.567,89 | 1.234 | 12,5 | 3. O "1.5" à inglesa vira 1 e 5 (e o 5, se não estiver nos dados, bloqueia).
const NUMERO = /\d{1,3}(?:\.\d{3})+(?:,\d+)?|\d+(?:,\d+)?/g;

/** Os números de um texto em português, com as casas decimais escritas. */
export function numerosDoTexto(texto: string): { trecho: string; valor: number; casas: number }[] {
  return [...texto.matchAll(NUMERO)].map((m) => {
    const trecho = m[0];
    const [inteiro = "", fracao = ""] = trecho.split(",");
    return { trecho, valor: Number(`${inteiro.replaceAll(".", "")}${fracao ? `.${fracao}` : ""}`), casas: fracao.length };
  });
}

/** Os números da entrada: os valores numéricos e os números escritos dentro dos textos, cada um com o caminho. */
export function numerosDaEntrada(entrada: unknown, caminho = ""): { valor: number; caminho: string }[] {
  if (typeof entrada === "number" && Number.isFinite(entrada)) return [{ valor: entrada, caminho: caminho || "(raiz)" }];
  if (typeof entrada === "string") return numerosDoTexto(entrada).map((n) => ({ valor: n.valor, caminho: caminho || "(raiz)" }));
  if (Array.isArray(entrada)) return entrada.flatMap((v, i) => numerosDaEntrada(v, `${caminho}[${i}]`));
  if (entrada !== null && typeof entrada === "object") {
    return Object.entries(entrada).flatMap(([k, v]) => numerosDaEntrada(v, caminho ? `${caminho}.${k}` : k));
  }
  return [];
}

/** O número escrito com `casas` casas confere com o valor da entrada arredondado nas mesmas casas (o sinal não conta). */
const confere = (escrito: number, casas: number, valor: number) => Math.abs(Number(Math.abs(valor).toFixed(casas)) - escrito) < 1e-9;

/** Confere cada número dos textos contra a entrada. */
export function verificarNumeros(textos: readonly string[], entrada: unknown): Verificacao {
  const fontes = numerosDaEntrada(entrada);
  const numeros = textos.flatMap((t) => numerosDoTexto(t)).map(({ trecho, valor, casas }) => ({
    trecho, valor, fonte: fontes.find((f) => confere(valor, casas, f.valor))?.caminho ?? null,
  }));
  const desconhecidos = [...new Set(numeros.filter((n) => n.fonte === null).map((n) => n.trecho))];
  return { ok: desconhecidos.length === 0, numeros, desconhecidos };
}
