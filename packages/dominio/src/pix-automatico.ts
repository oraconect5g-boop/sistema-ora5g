export const EVENTOS_DE_AUTORIZACAO_PIX = [
  "PIX_AUTOMATIC_RECURRING_AUTHORIZATION_CREATED",
  "PIX_AUTOMATIC_RECURRING_AUTHORIZATION_ACTIVATED",
  "PIX_AUTOMATIC_RECURRING_AUTHORIZATION_REFUSED",
  "PIX_AUTOMATIC_RECURRING_AUTHORIZATION_CANCELLED",
  "PIX_AUTOMATIC_RECURRING_AUTHORIZATION_EXPIRED",
] as const;
export const ehEventoDeAutorizacaoPix = (evento: string) => EVENTOS_DE_AUTORIZACAO_PIX.some(nome => nome === evento);

export const EVENTOS_DE_INSTRUCAO_PIX = [
  "PIX_AUTOMATIC_RECURRING_PAYMENT_INSTRUCTION_CREATED",
  "PIX_AUTOMATIC_RECURRING_PAYMENT_INSTRUCTION_SCHEDULED",
  "PIX_AUTOMATIC_RECURRING_PAYMENT_INSTRUCTION_REFUSED",
  "PIX_AUTOMATIC_RECURRING_PAYMENT_INSTRUCTION_CANCELLED",
] as const;
export const ehEventoDeInstrucaoPix = (evento: string) => EVENTOS_DE_INSTRUCAO_PIX.some(nome => nome === evento);

export type ParcelaPix = {
  id: string;
  numero: number;
  vencimento: string | null;
  centavos: number;
  situacao: string;
  tipo: string;
};

export type CarteiraPix = "locacao" | "credito";
const frequencias = { 1: "MONTHLY", 3: "QUARTERLY", 6: "SEMIANNUALLY", 12: "ANNUALLY" } as const;

function dataValida(d: string | null): d is string {
  return !!d && /^\d{4}-\d{2}-\d{2}$/.test(d) && Number.isFinite(Date.parse(d))
    && new Date(d).toISOString().slice(0, 10) === d;
}

function mesmaData(inicio: string, dia: string, indice: number, meses: number) {
  const data = new Date(inicio);
  if (meses === 0) data.setUTCDate(data.getUTCDate() + 7 * indice);
  else data.setUTCMonth(data.getUTCMonth() + meses * indice);
  return data.toISOString().slice(0, 10) === dia;
}

// O QR da jornada com pagamento imediato nunca deve antecipar uma parcela.
export function avaliarPix(carteira: CarteiraPix, parcelas: readonly ParcelaPix[], hoje: string) {
  const negar = (motivo: string) => ({ apto: false, motivo } as const);
  if (!dataValida(hoje) || !["locacao", "credito"].includes(carteira)) return negar("Confira a carteira e a data.");
  const lista = parcelas.filter(p => carteira !== "locacao" || p.tipo !== "caucao").sort((a,b) => a.numero - b.numero);
  if (new Set(lista.map(p => p.id)).size !== lista.length || lista.some((p,i) =>
    !p.id || p.tipo !== (carteira === "locacao" ? "mensalidade" : "credito") ||
    p.numero !== i + 1 || !dataValida(p.vencimento) || !Number.isSafeInteger(p.centavos) || p.centavos <= 0 ||
    !["aberta","paga"].includes(p.situacao))) return negar("Confira a sequência e a situação das parcelas.");
  const abertas = lista.filter(p => p.situacao === "aberta");
  const primeira = abertas[0];
  const ultima = abertas.at(-1);
  if (!primeira?.vencimento || !ultima?.vencimento || abertas.length < 2) return negar("São necessárias pelo menos duas parcelas em aberto.");
  if (abertas.length !== lista.length - primeira.numero + 1) return negar("Há pagamento adiantado entre parcelas em aberto.");
  if (lista.some(p => p.centavos !== primeira.centavos)) return negar("O contrato tem parcelas de valores diferentes.");
  if (primeira.vencimento < hoje) return negar("Regularize as parcelas vencidas antes de avaliar a recorrência.");
  const inicio = primeira.vencimento;
  const intervalo = ([1,3,6,12,0] as const).find(m => abertas.every((p,i) =>
    p.vencimento && mesmaData(inicio,p.vencimento,i,m)));
  if (intervalo === undefined || (carteira === "locacao" && intervalo !== 1)) return negar("Os vencimentos não seguem um ciclo regular compatível.");
  return {
    apto: true, hoje: inicio === hoje, inicio, fim: ultima.vencimento,
    frequencia: intervalo === 0 ? "WEEKLY" : frequencias[intervalo],
    centavos: primeira.centavos, abertas
  } as const;
}
