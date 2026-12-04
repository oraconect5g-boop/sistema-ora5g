// A devolução pelo site (ORA-ONLINE-005; ADR-032): o que a central de integrações precisa saber do estorno pela Asaas. O
// registro central não fica aqui: a junção faz. Ligada = as chaves da Asaas no formato (credenciais.ts); sem elas,
// "aguardando chave".
import { oQueFaltaParaADevolucao, VARIAVEIS_DA_DEVOLUCAO } from "./credenciais.ts";

export const descricao: { id: string; nome: string; variaveis: string[]; documentacao: string } = {
  id: "devolucao_do_site",
  nome: "Devolução pelo site (direito de arrependimento): o estorno pela Asaas",
  variaveis: [...VARIAVEIS_DA_DEVOLUCAO],
  documentacao: "https://docs.asaas.com/reference/estornar-cobranca",
};

/** Ligada: as chaves presentes e no formato. Só lê os nomes; não chama a Asaas. */
export function estaLigada(ler: (nome: string) => string): boolean {
  return oQueFaltaParaADevolucao(ler).length === 0;
}
