// Painel de metas por região/equipe (lote PERF-009): agregação de metas e realizado por região.

import { Cartao, Celula, Tabela } from "../../componentes/ui";

import { MEDIDAS, ORDEM_DAS_MEDIDAS, formatarMedida, nomeDoMes } from "../../lib/metas/painel";
import { type MetasPorRegiao } from "../../lib/metas/regiao";

type Item = MetasPorRegiao["porRegiao"][number];

export function PainelDasMetasPorRegiao({ dados, medido }: { dados: MetasPorRegiao; medido: string }) {
  const colunas = [
    "Região",
    "Lojas",
    ...ORDEM_DAS_MEDIDAS.map((m) => MEDIDAS[m].nome),
    "Realizado total",
    "% da meta",
  ];

  return (
    <Cartao className="mt-4" titulo={`Metas por região em ${nomeDoMes(medido)}`} subtitulo="Soma de cada medida por região. Traço: o total da região.">
      <Tabela colunas={colunas} legenda={`Metas por região em ${nomeDoMes(medido)}`} minimo="min-w-[46rem]">
        {dados.porRegiao.map((r) => (
          <tr key={r.regiaoId}>
            <Celula>
              <span className="flex items-center gap-2">
                {r.regiaoNome}
              </span>
            </Celula>
            <Celula>{r.lojas}</Celula>
            {ORDEM_DAS_MEDIDAS.map((m) => (
              <Celula key={m} className="numeros">
                <span className="block whitespace-nowrap">{formatarMedida(m, r.total)}</span>
              </Celula>
            ))}
            <Celula className="numeros">{formatarMedida("vendido_liquido", r.parcial)}</Celula>
            <Celula className="numeros">{r.percentual > 0 ? `${(r.percentual * 100).toFixed(1)}%` : "—"}</Celula>
          </tr>
        ))}
        {dados.porRegiao.length === 0 && (
          <tr>
            <Celula className="p-4 text-center text-cinza-escuro">
              Nenhuma região ativa encontrada.
            </Celula>
          </tr>
        )}
      </Tabela>
    </Cartao>
  );
}
