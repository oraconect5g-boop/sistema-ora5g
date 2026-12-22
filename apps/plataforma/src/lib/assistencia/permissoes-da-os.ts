import type { ServicoDaOs } from "./regras";

/** A gerência da loja atua na assistência atual da OS. Para estornar em outra, precisa também geri-la. */
export async function unidadesParaEstorno(
  pecas: ReadonlyArray<{ unidade_id: string; devolvida_em: string | null }>,
  assistenciaAtual: string | null,
  pela: { tecnico: boolean; gerencia: boolean },
  podeGerir: (unidade: string) => Promise<boolean | null>,
) {
  const permitidas = new Set<string>();
  const indisponiveis = new Set<string>();
  if (!pela.tecnico && !pela.gerencia) return { permitidas, indisponiveis };
  const unidades = new Set(pecas.filter((p) => !p.devolvida_em).map((p) => p.unidade_id));
  if (assistenciaAtual && unidades.delete(assistenciaAtual)) permitidas.add(assistenciaAtual);
  if (pela.gerencia) {
    await Promise.all([...unidades].map(async (unidade) => {
      try {
        const autorizada = await podeGerir(unidade);
        if (autorizada === true) permitidas.add(unidade);
        if (autorizada === null) indisponiveis.add(unidade);
      } catch {
        indisponiveis.add(unidade);
      }
    }));
  }
  return { permitidas, indisponiveis };
}

export function acoesDoOrcamento(
  servico: ServicoDaOs | null, doResponsavel: boolean | null, comOTecnico: boolean,
  pela: { tecnico: boolean; gerencia: boolean },
) {
  const podeAtuar = comOTecnico && (pela.tecnico || pela.gerencia);
  const aguardaGerencia = servico === "aguardando_cliente" && pela.tecnico && doResponsavel !== true;
  return {
    podeOrcar: podeAtuar && servico !== null && servico !== "concluido" && !aguardaGerencia,
    podeConcluir: podeAtuar && servico === "aprovado" && doResponsavel === true,
    podeUsarPeca: podeAtuar && (servico === "aprovado" || servico === "concluido") && doResponsavel === true,
  };
}

export function avisoDaAtribuicao(servico: ServicoDaOs | null, doResponsavel: boolean | null, aberta = true): string | null {
  if (!servico || servico === "aguardando_orcamento" || doResponsavel === true) return null;
  if (!aberta) return doResponsavel === null ? null : "O histórico não confirma o vínculo do último orçamento com o técnico responsável.";
  if (doResponsavel === null) return "Não foi possível confirmar a qual atribuição pertence o orçamento vigente. Peça à gerência que confira a OS.";
  switch (servico) {
    case "aguardando_cliente": return "Há um orçamento da atribuição anterior aguardando o cliente. A loja pode registrar a resposta ou a gerência pode substituí-lo em nome do técnico atual.";
    case "aprovado": return "A aprovação é de um orçamento da atribuição anterior. Registre a proposta do técnico atual e aguarde nova aprovação do cliente antes de usar peças ou concluir o conserto.";
    case "recusado": return "O cliente recusou o orçamento da atribuição anterior. O técnico atual pode preparar uma nova proposta.";
    case "concluido": return "O conserto foi concluído com orçamento de outra atribuição. O uso de novas peças está bloqueado.";
  }
}
