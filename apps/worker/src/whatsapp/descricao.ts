// O que a central de integrações mostra do WhatsApp oficial (lote WHATS-b, 03/12/2026): o id, o nome, as variáveis e a
// documentação oficial, e se a integração está ligada pelo leitor que recebe (hoje o process.env; depois da junção, o
// cofre da central). A regra é a de configuracao.ts, o lugar único que lê as credenciais; o registro central fica com
// a junção.
import { oQueFaltaNaChaveDaMeta, VARIAVEIS_DO_WHATSAPP, type Ler } from "./configuracao.ts";

export const descricao: { id: string; nome: string; variaveis: string[]; documentacao: string } = {
  id: "whatsapp",
  nome: "WhatsApp Business Platform (Cloud API)",
  variaveis: [...VARIAVEIS_DO_WHATSAPP],
  documentacao: "https://developers.facebook.com/docs/whatsapp/cloud-api",
};

/** Ligada = as seis chaves da Meta presentes e no formato. O banco (a infraestrutura) é conferido pelo worker. */
export const estaLigada = (ler: Ler): boolean => oQueFaltaNaChaveDaMeta(ler).length === 0;

export default descricao;
