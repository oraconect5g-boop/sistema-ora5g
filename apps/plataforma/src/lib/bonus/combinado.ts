// S5 / A31 (AD-METAS-COMBINADAS): a regra combinada de bonificação aprovada na simulação. SÓ SIMULAÇÃO PURA, por decisão
// do proprietário (24/12): sem SQL, sem regra vigente, sem folha nem fechamento. O motor de bônus do banco
// (public.bonus_do_mes) continua somando prêmios independentes e não é tocado aqui.
// Regras aprovadas (plano de 23/12, J14):
//   * Linhas: ativações + portabilidades CONFIRMADAS no mês (BRT: a virada é às 03:00 UTC), atribuídas ao vendedor e à
//     loja originais da operação. Cada operação conta uma vez (operacaoId, como connect_producao.operacao_id é único):
//     o reenvio idêntico não soma; o mesmo operacaoId com outro conteúdo vira pendência e não conta.
//   * Prêmio: com 10 linhas ou mais, R$ 500 a partir de R$ 13.000 vendidos em PRODUTOS no mês, ou R$ 800 a partir de
//     R$ 18.000, em substituição (nunca 500 + 800). Com 9 linhas, zero.
//   * Recarga: não entra nas 10. Benefício separado de R$ 5 uma vez por linha ativa no mês com recarga confirmada, ao
//     vendedor original da linha (não a quem fez a recarga).
// O que a regra NÃO provou vira pendência, nunca número: operação ou recarga marcada como estornada (não há regra
// aprovada de estorno para a combinada), linha sem vendedor original ou com originais diferentes, operacaoId repetido
// com conteúdo diferente. O vendedor com pendência sai com conclusivo = false.
// O operacaoId é único na fonte (connect_producao): o mesmo id em uma linha E em uma recarga é conflito, fica pendente
// e não conta em nenhum dos dois lados.
// Limitações: o vendido em produtos chega pronto (líquido, sem serviços): esta conta não o deriva das vendas. O vendedor e
// a loja originais da recarga também chegam como DADO já validado; a simulação não decide a atribuição entre dois
// vendedores (A ou B), não aplica vigência e não lê o banco.
import { mesDeHoje } from "../metas/painel";

export const REGRA_COMBINADA = {
  linhasMinimas: 10,
  /** Da maior para a menor: vale a primeira alcançada, sem somar. */
  faixas: [
    { vendidoMinimo: 1_800_000, premio: 80_000 },
    { vendidoMinimo: 1_300_000, premio: 50_000 },
  ],
  porLinhaRecarregada: 500,
} as const;

export type FatoDeLinha = {
  operacaoId: string; tipo: "ativacao" | "portabilidade"; vendedorId: string; unidadeId: string; confirmadoEm: Date; estornado: boolean;
};
export type Recarga = {
  operacaoId: string; msisdn: string; linhaAtiva: boolean; vendedorOriginalId: string | null; unidadeOriginalId: string | null;
  confirmadoEm: Date; estornado: boolean;
};
export type EntradaCombinada = {
  /** "2026-12-01". */
  mes: string;
  /** Centavos vendidos em produtos no mês, por vendedor, já líquidos. */
  vendidoProdutos: Readonly<Record<string, number>>;
  linhas: readonly FatoDeLinha[];
  recargas: readonly Recarga[];
};
export type Pendencia = { vendedorId: string | null; motivo: string };
export type ResultadoDoVendedor = {
  vendedorId: string;
  /** As lojas originais das linhas e recargas contadas (para conferir a atribuição). */
  unidades: string[];
  linhas: number;
  vendidoProdutos: number;
  premio: number;
  linhasRecarregadas: number;
  beneficioRecargas: number;
  total: number;
  conclusivo: boolean;
};
export type SimulacaoCombinada = { simulacao: true; mes: string; vendedores: ResultadoDoVendedor[]; pendencias: Pendencia[] };

const MES = /^\d{4}-(0[1-9]|1[0-2])-01$/;
const final = (msisdn: string) => msisdn.slice(-4);

export function premioCombinado(linhas: number, vendidoProdutos: number): number {
  if (linhas < REGRA_COMBINADA.linhasMinimas) return 0;
  return REGRA_COMBINADA.faixas.find((f) => vendidoProdutos >= f.vendidoMinimo)?.premio ?? 0;
}

/** Uma vez por operacaoId; o mesmo id com conteúdo diferente sai inteiro (nenhuma versão conta) e vira pendência. */
function semRepetir<T extends { operacaoId: string }>(fatos: readonly T[], pendencias: Pendencia[], dono: (f: T) => string | null): T[] {
  const porId = new Map<string, T[]>();
  for (const f of fatos) porId.set(f.operacaoId, [...(porId.get(f.operacaoId) ?? []), f]);
  const unicos: T[] = [];
  for (const [id, versoes] of porId) {
    const [primeira] = versoes;
    if (primeira === undefined) continue;
    const igual = (f: T) => JSON.stringify(f) === JSON.stringify(primeira);
    if (versoes.every(igual)) unicos.push(primeira);
    else for (const vendedorId of new Set(versoes.map(dono))) pendencias.push({ vendedorId, motivo: `Operação ${id} chegou com conteúdos diferentes; não conta até ser conferida.` });
  }
  return unicos;
}

export function simularCombinado(entrada: EntradaCombinada): SimulacaoCombinada {
  const { mes } = entrada;
  if (!MES.test(mes)) throw new RangeError("mês inválido");
  for (const v of Object.values(entrada.vendidoProdutos)) if (!Number.isSafeInteger(v)) throw new RangeError("vendido inválido");
  const noMes = (d: Date) => !Number.isNaN(d.getTime()) && mesDeHoje(d) === mes;
  const pendencias: Pendencia[] = [];
  const unidades = new Map<string, Set<string>>();
  const anotarUnidade = (vendedorId: string, unidade: string | null) => {
    if (unidade !== null) unidades.set(vendedorId, (unidades.get(vendedorId) ?? new Set()).add(unidade));
  };

  const idsDeRecarga = new Set(entrada.recargas.map((r) => r.operacaoId));
  const emAmbas = new Set(entrada.linhas.map((f) => f.operacaoId).filter((id) => idsDeRecarga.has(id)));
  for (const id of emAmbas) {
    const donos = new Set([
      ...entrada.linhas.filter((f) => f.operacaoId === id).map((f) => f.vendedorId),
      ...entrada.recargas.filter((r) => r.operacaoId === id).map((r) => r.vendedorOriginalId),
    ]);
    for (const vendedorId of donos) pendencias.push({ vendedorId, motivo: `Operação ${id} aparece como linha e como recarga; não conta até ser conferida.` });
  }

  const linhas = new Map<string, number>();
  for (const f of semRepetir(entrada.linhas.filter((x) => !emAmbas.has(x.operacaoId)), pendencias, (x) => x.vendedorId)) {
    if (!noMes(f.confirmadoEm)) continue;
    if (f.estornado) {
      pendencias.push({ vendedorId: f.vendedorId, motivo: `Operação ${f.operacaoId} estornada: a regra combinada não tem estorno aprovado; não conta até decisão.` });
      continue;
    }
    linhas.set(f.vendedorId, (linhas.get(f.vendedorId) ?? 0) + 1);
    anotarUnidade(f.vendedorId, f.unidadeId);
  }

  const porLinha = new Map<string, Recarga[]>();
  for (const r of semRepetir(entrada.recargas.filter((x) => !emAmbas.has(x.operacaoId)), pendencias, (x) => x.vendedorOriginalId)) {
    if (!r.linhaAtiva || !noMes(r.confirmadoEm)) continue;
    if (r.estornado) {
      pendencias.push({ vendedorId: r.vendedorOriginalId, motivo: `Recarga ${r.operacaoId} (linha final ${final(r.msisdn)}) estornada: sem regra aprovada; não conta até decisão.` });
      continue;
    }
    porLinha.set(r.msisdn, [...(porLinha.get(r.msisdn) ?? []), r]);
  }
  const recarregadas = new Map<string, number>();
  for (const [msisdn, recargas] of porLinha) {
    const originais = new Set(recargas.map((r) => `${r.vendedorOriginalId ?? ""}|${r.unidadeOriginalId ?? ""}`));
    const [primeira] = recargas;
    if (primeira === undefined) continue;
    if (originais.size > 1) {
      for (const vendedorId of new Set(recargas.map((r) => r.vendedorOriginalId))) {
        pendencias.push({ vendedorId, motivo: `Linha final ${final(msisdn)}: recargas com vendedor ou loja originais diferentes; a atribuição precisa de decisão.` });
      }
    } else if (primeira.vendedorOriginalId === null || primeira.unidadeOriginalId === null) {
      pendencias.push({ vendedorId: primeira.vendedorOriginalId, motivo: `Linha final ${final(msisdn)}: recarga sem vendedor ou loja originais; não paga até ser atribuída.` });
    } else {
      recarregadas.set(primeira.vendedorOriginalId, (recarregadas.get(primeira.vendedorOriginalId) ?? 0) + 1);
      anotarUnidade(primeira.vendedorOriginalId, primeira.unidadeOriginalId);
    }
  }

  const pendentes = new Set(pendencias.map((p) => p.vendedorId));
  const ids = new Set([...Object.keys(entrada.vendidoProdutos), ...linhas.keys(), ...recarregadas.keys(), ...[...pendentes].filter((v) => v !== null)]);
  const vendedores = [...ids].sort().map((vendedorId) => {
    const nLinhas = linhas.get(vendedorId) ?? 0;
    const vendido = entrada.vendidoProdutos[vendedorId] ?? 0;
    const premio = premioCombinado(nLinhas, vendido);
    const linhasRecarregadas = recarregadas.get(vendedorId) ?? 0;
    const beneficioRecargas = linhasRecarregadas * REGRA_COMBINADA.porLinhaRecarregada;
    return {
      vendedorId, unidades: [...(unidades.get(vendedorId) ?? [])].sort(), linhas: nLinhas, vendidoProdutos: vendido, premio,
      linhasRecarregadas, beneficioRecargas, total: premio + beneficioRecargas, conclusivo: !pendentes.has(vendedorId),
    };
  });
  return { simulacao: true, mes, vendedores, pendencias };
}
