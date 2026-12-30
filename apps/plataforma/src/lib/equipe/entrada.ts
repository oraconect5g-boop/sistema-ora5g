export type EntradaOperacional = { estado: "sem_entrada" | "outra_loja" } | { estado: "registrada"; registrada_em: string };
export function lerEntrada(valor: unknown): EntradaOperacional | null {
  if (!valor || typeof valor !== "object" || Array.isArray(valor)) return null;
  const linha = valor as Record<string, unknown>;
  if (linha.estado === "sem_entrada" || linha.estado === "outra_loja") return { estado: linha.estado };
  if (linha.estado === "registrada" && typeof linha.registrada_em === "string" && Number.isFinite(Date.parse(linha.registrada_em))) return { estado: "registrada", registrada_em: linha.registrada_em };
  return null;
}
