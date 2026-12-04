// A rodada da medição dos anúncios (lote INTEG-MG; ADR-027): pede ao banco os eventos pendentes de um destino (a Meta ou o
// Google), confere o formato e o consentimento de novo, manda pelo adaptador do destino e devolve ao banco o resultado de
// cada um. Sem consentimento, o evento não sai (fica "recusado" com o motivo); o banco já o tinha deixado de fora.
import { eventosQuePodemSair, lerEventoDaFila, type DestinoDaMedicao, type EventoDaFila, type ResultadoDaMedicao } from "./fila.ts";

export interface BancoDaMedicao {
  aEnviar(destino: DestinoDaMedicao, limite: number): Promise<unknown[]>;
  resultado(destino: DestinoDaMedicao, resultados: ResultadoDaMedicao[]): Promise<number>;
}

/** O adaptador de um destino: manda os eventos já conferidos e diz o resultado de cada um. */
export type EnvioDoDestino = (eventos: readonly EventoDaFila[]) => Promise<ResultadoDaMedicao[]>;

export type ResumoDaMedicao = { lidos: number; enviados: number; recusados: number; falhas: number; semConsentimento: number; foraDoFormato: number };
export const RESUMO_DA_MEDICAO_VAZIO: ResumoDaMedicao = { lidos: 0, enviados: 0, recusados: 0, falhas: 0, semConsentimento: 0, foraDoFormato: 0 };

export async function rodadaDaMedicao(banco: BancoDaMedicao, destino: DestinoDaMedicao, enviar: EnvioDoDestino, limite = 100): Promise<ResumoDaMedicao> {
  const brutos = await banco.aEnviar(destino, limite);
  const resumo: ResumoDaMedicao = { ...RESUMO_DA_MEDICAO_VAZIO, lidos: brutos.length };
  if (brutos.length === 0) return resumo;
  const resultados: ResultadoDaMedicao[] = [];
  const lidos: EventoDaFila[] = [];
  for (const bruto of brutos) {
    const e = lerEventoDaFila(bruto);
    if (e) { lidos.push(e); continue; }
    const id = typeof (bruto as { id?: unknown } | null)?.id === "string" ? (bruto as { id: string }).id : null;
    resumo.foraDoFormato += 1;
    if (id && /^[0-9a-f-]{36}$/.test(id)) resultados.push({ id, situacao: "recusado", motivo: "o evento veio fora do formato e não saiu" });
  }
  const { sair, semConsentimento } = eventosQuePodemSair(lidos);
  resumo.semConsentimento = semConsentimento.length;
  for (const e of semConsentimento) resultados.push({ id: e.id, situacao: "recusado", motivo: "sem o consentimento do visitante: não saiu" });
  if (sair.length > 0) resultados.push(...await enviar(sair));
  for (const r of resultados) {
    if (r.situacao === "enviado") resumo.enviados += 1;
    else if (r.situacao === "recusado") resumo.recusados += 1;
    else resumo.falhas += 1;
  }
  await banco.resultado(destino, resultados);
  return resumo;
}
