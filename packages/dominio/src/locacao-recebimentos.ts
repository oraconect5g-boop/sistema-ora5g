// LOC-b: regra pura de alocação; não confirma pagamento, não grava caixa nem transfere propriedade.
// O servidor deve obter o valor confirmado e as obrigações sob trava, sem confiar no formulário.
// Nesta primeira etapa preservamos LOC-a (baixa integral de uma obrigação, não baixa parcial).
import { exigirCentavos, somarCentavos, type Centavos } from "./dinheiro";

export type ObrigacaoLocacao = {
  id: string;
  organizacaoId: string;
  contratoId: string;
  tipo: "caucao" | "mensalidade";
  situacao: "aberta" | "paga" | "cancelada";
  valorDevido: Centavos;
};

export type AlocacaoLocacao = { parcelaId: string; valor: Centavos };
export type RecusaAlocacaoLocacao =
  | "dados_invalidos" | "sem_alocacoes" | "parcela_duplicada" | "parcela_inexistente"
  | "fora_do_contrato" | "parcela_nao_aberta" | "valor_divergente" | "saldo_insuficiente";

type Resultado =
  | { ok: false; recusa: RecusaAlocacaoLocacao }
  | { ok: true; caucao: Centavos; mensalidades: Centavos; alocado: Centavos; naoAlocado: Centavos; integralmenteAlocado: boolean };

export function conferirAlocacoesLocacao(
  recebimento: { organizacaoId: string; contratoId: string; valorConfirmado: Centavos; valorJaAlocado: Centavos },
  obrigacoes: readonly ObrigacaoLocacao[],
  alocacoes: readonly AlocacaoLocacao[],
): Resultado {
  const recusar = (recusa: RecusaAlocacaoLocacao): Resultado => ({ ok: false, recusa });
  const { organizacaoId, contratoId } = recebimento;
  if (!organizacaoId.trim() || !contratoId.trim()) return recusar("dados_invalidos");
  if (!alocacoes.length) return recusar("sem_alocacoes");
  try {
    const confirmado = exigirCentavos(recebimento.valorConfirmado);
    const anterior = exigirCentavos(recebimento.valorJaAlocado);
    if (!confirmado || anterior > confirmado) return recusar("dados_invalidos");
    const mapa = new Map<string, ObrigacaoLocacao>();
    for (const o of obrigacoes) {
      if (!o.id || mapa.has(o.id)) return recusar("dados_invalidos");
      mapa.set(o.id, o);
    }
    const usadas = new Set<string>();
    let caucao = 0, mensalidades = 0;
    for (const a of alocacoes) {
      if (!a.parcelaId || !exigirCentavos(a.valor)) return recusar("dados_invalidos");
      if (usadas.has(a.parcelaId)) return recusar("parcela_duplicada");
      usadas.add(a.parcelaId);
      const o = mapa.get(a.parcelaId);
      if (!o) return recusar("parcela_inexistente");
      if (o.organizacaoId !== organizacaoId || o.contratoId !== contratoId) return recusar("fora_do_contrato");
      if (o.situacao !== "aberta") return recusar("parcela_nao_aberta");
      if (a.valor !== exigirCentavos(o.valorDevido)) return recusar("valor_divergente");
      if (o.tipo === "caucao") caucao = somarCentavos(caucao, a.valor);
      else if (o.tipo === "mensalidade") mensalidades = somarCentavos(mensalidades, a.valor);
      else return recusar("dados_invalidos");
    }
    const alocado = somarCentavos(caucao, mensalidades);
    if (alocado > confirmado - anterior) return recusar("saldo_insuficiente");
    const naoAlocado = confirmado - anterior - alocado;
    return { ok: true, caucao, mensalidades, alocado, naoAlocado, integralmenteAlocado: naoAlocado === 0 };
  } catch (e) {
    if (e instanceof RangeError) return recusar("dados_invalidos");
    throw e;
  }
}
