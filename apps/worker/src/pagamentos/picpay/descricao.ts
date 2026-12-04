// A PicPay, cobrança online (03/12/2026): o que a central de integrações precisa saber dela. O registro central não fica
// aqui: a junção faz. Ligada = as quatro variáveis no formato (configuracao.ts); sem elas, "aguardando chave".
import { oQueFaltaParaAPicPay, VARIAVEIS_DA_PICPAY } from "./configuracao.ts";

export const descricao: { id: string; nome: string; variaveis: string[]; documentacao: string } = {
  id: "picpay",
  nome: "PicPay: Pix online do pedido do site (a maquininha da loja segue manual)",
  variaveis: [...VARIAVEIS_DA_PICPAY],
  documentacao: "https://developers-business.picpay.com/pix/docs/introduction",
};

/** Ligada: todas as variáveis presentes e no formato. Só lê os nomes; não chama a PicPay. */
export function estaLigada(ler: (nome: string) => string): boolean {
  return oQueFaltaParaAPicPay(ler).length === 0;
}
