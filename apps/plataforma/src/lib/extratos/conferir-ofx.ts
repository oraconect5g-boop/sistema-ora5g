// Conferência local, propositalmente mais restrita que a ingestão OFX. Não grava nem concilia.
export type AberturaOfx = { saldo: number; data: string; agencia: string | null; conta: string | null };
type Motivo = "referencia" | "arquivo" | "identidade" | "saldo" | "corte" | "movimentos";
export const motivoOfx: Record<Motivo, string> = {
  referencia: "Confirme a origem independente da abertura e que o arquivo cobre todos os movimentos entre os fechamentos diários.",
  arquivo: "Use um único demonstrativo de conta corrente, no formato de conferência suportado.",
  identidade: "Banco, agência, conta ou moeda não correspondem ao cadastro, ou não estão no arquivo.",
  saldo: "O arquivo não traz um único saldo contábil final válido.",
  corte: "O período ou o corte não coincide com a abertura e o fechamento diário. Horários intradiários não são conferidos.",
  movimentos: "Há um movimento inválido, fora do período ou repetido, ou o valor excede o limite da conferência.",
};
export type ConferenciaOfx = { estado: "indisponivel"; motivo: Motivo } |
  { estado: "confere" | "diferenca"; abertura: number; inicio: string; fim: string; movimentos: number; calculado: number; informado: number; diferenca: number };

const quantidade = (texto: string, tag: string) => [...texto.matchAll(new RegExp(`<${tag}>`, "gi"))].length;
function blocos(texto: string, tag: string): string[] {
  const r = [...texto.matchAll(new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`, "gi"))].map((m) => m[1] ?? "");
  if (r.length !== quantidade(texto, tag) || r.length !== [...texto.matchAll(new RegExp(`</${tag}>`, "gi"))].length) return [];
  return r;
}
function campo(texto: string, tag: string): string | null {
  if (quantidade(texto, tag) !== 1) return null;
  return new RegExp(`<${tag}>([^<]+)`, "i").exec(texto)?.[1]?.trim() || null;
}
function data(s: string | null): string | null {
  if (!s || !/^20\d{6}$/.test(s)) return null;
  const iso = `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6)}`;
  const t = new Date(iso);
  return Number.isFinite(t.valueOf()) && t.toISOString().slice(0, 10) === iso ? iso : null;
}
function centavos(s: string | null): number | null {
  const m = /^(-?)(\d{1,12})(?:\.(\d{1,2}))?$/.exec(s ?? "");
  if (!m) return null;
  return (m[1] === "-" ? -1 : 1) * (Number(m[2]) * 100 + Number((m[3] ?? "").padEnd(2, "0")));
}
export const MAXIMO_OFX = 2 * 1024 * 1024;

export function conferirOfx(texto: string, abertura: AberturaOfx, confirmacao: {
  origemIndependente: boolean; fechamentoCompleto: boolean; banco: string;
}): ConferenciaOfx {
  const falta = (motivo: Motivo): ConferenciaOfx => ({ estado: "indisponivel", motivo });
  if (!confirmacao.origemIndependente || !confirmacao.fechamentoCompleto || !Number.isSafeInteger(abertura.saldo)) return falta("referencia");
  if (texto.length > MAXIMO_OFX || /<!--|<!|<\w+\s+[^>]*>|\u0000/.test(texto)) return falta("arquivo");
  const [ofx] = blocos(texto, "OFX");
  const [banco] = ofx ? blocos(ofx, "BANKMSGSRSV1") : [];
  const [resposta] = banco ? blocos(banco, "STMTTRNRS") : [];
  const [extrato] = resposta ? blocos(resposta, "STMTRS") : [];
  if (!ofx || !banco || !resposta || !extrato || ["OFX", "BANKMSGSRSV1", "STMTTRNRS", "STMTRS", "BANKACCTFROM", "BANKTRANLIST"].some((tag) => quantidade(texto, tag) !== 1) ||
      /<(?:CCSTMTRS|CCACCTFROM|INVSTMTRS|BANKTRANLISTP|STMTTRNP|CORRECTFITID|CORRECTACTION)>/i.test(texto)) return falta("arquivo");
  const [identidade] = blocos(extrato, "BANKACCTFROM");
  if (!identidade || !abertura.agencia || !abertura.conta || !/^\d{3,9}$/.test(confirmacao.banco) ||
      campo(identidade, "BANKID") !== confirmacao.banco || campo(identidade, "BRANCHID") !== abertura.agencia ||
      campo(identidade, "ACCTID") !== abertura.conta || campo(identidade, "ACCTTYPE") !== "CHECKING" || campo(extrato, "CURDEF") !== "BRL" || /<(?:CURRENCY|ORIGCURRENCY)>/i.test(extrato)) return falta("identidade");
  const [saldo] = blocos(extrato, "LEDGERBAL");
  const informado = saldo ? centavos(campo(saldo, "BALAMT")) : null;
  if (quantidade(texto, "LEDGERBAL") !== 1 || informado === null || !saldo) return falta("saldo");
  const movimentosDoArquivo = blocos(extrato, "BANKTRANLIST")[0];
  if (movimentosDoArquivo === undefined) return falta("arquivo");
  const inicio = data(campo(movimentosDoArquivo, "DTSTART"));
  const fim = data(campo(saldo, "DTASOF"));
  const fimDaJanela = data(campo(movimentosDoArquivo, "DTEND"));
  const inicial = data(abertura.data.replaceAll("-", ""));
  if (!inicio || !fim || !inicial || fim !== fimDaJanela || fim <= inicial ||
      !(inicio === inicial || Date.parse(inicio) - Date.parse(inicial) === 86_400_000)) return falta("corte");
  const transacoes = blocos(movimentosDoArquivo, "STMTTRN");
  if (transacoes.length !== quantidade(texto, "STMTTRN") || transacoes.length > 5_000) return falta("movimentos");
  const identificadores = new Set<string>();
  let movimentos = 0;
  for (const t of transacoes) {
    const dia = data(campo(t, "DTPOSTED"));
    const valor = centavos(campo(t, "TRNAMT"));
    const id = campo(t, "FITID");
    if (!dia || valor === null || !id || identificadores.has(id) || dia < inicio) return falta("movimentos");
    if (dia > fim) return falta("corte");
    identificadores.add(id);
    if (dia > inicial) movimentos += valor;
    if (!Number.isSafeInteger(movimentos)) return falta("movimentos");
  }
  const calculado = abertura.saldo + movimentos;
  const diferenca = informado - calculado;
  if (!Number.isSafeInteger(calculado) || !Number.isSafeInteger(diferenca)) return falta("movimentos");
  return { estado: diferenca === 0 ? "confere" : "diferenca", abertura: abertura.saldo, inicio, fim, movimentos, calculado, informado, diferenca };
}
