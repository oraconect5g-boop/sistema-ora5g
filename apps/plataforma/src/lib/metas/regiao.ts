// Metas por região/equipe (lote PERF-009): agregação de metas e realizado por região.
// Reutiliza a mesma regra de contagem 1 do metas_lojas; só muda o agrupamento.

import type { Regiao } from "../lojas/regioes";
import type { MetasDasLojas } from "./painel";

/** Resultado: uma linha por região com metas e realizado agregados. */
export type MetasPorRegiao = {
  regioes: Regiao[];
  porRegiao: {
    regiaoId: string;
    regiaoNome: string;
    ativa: boolean;
    lojas: number;
    total: number;
    parcial: number;
    percentual: number;
    fase: string;
  }[];
};

export function montarMetasPorRegiao(metas: MetasDasLojas, regioes: Regiao[]): MetasPorRegiao {
  const regioesAtivas = regioes.filter((r) => r.ativa);
  const porRegiao = regioesAtivas.map((r) => {
    const metasDaRegiao = metas.lojas.filter((l: { unidadeId: string }) => l.unidadeId === r.id);
    const lojas = metasDaRegiao.length;
    const total = metasDaRegiao.reduce((s: number, m: { metas: Record<string, number | undefined> }) =>
      s + Object.values(m.metas).reduce((a: number, b: number | undefined) => a + (b || 0), 0), 0);
    const parcial = metasDaRegiao.reduce((s: number, m: { realizado: Record<string, number> }) =>
      s + Object.values(m.realizado).reduce((a: number, b: number) => a + b, 0), 0);
    const percentual = total > 0 ? parcial / total : 0;
    return {
      regiaoId: r.id,
      regiaoNome: r.nome,
      ativa: r.ativa,
      lojas,
      total,
      parcial,
      percentual,
      fase: metas.mes,
    };
  });

  return { regioes: regioesAtivas, porRegiao };
}
