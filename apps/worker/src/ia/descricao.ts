// A IA pela API da Claude (04/12/2026; ADR-031): o que a central de integrações precisa saber dela (ADR-026). O id é o da
// matriz das APIs ("ia"). Ligada = a chave presente e no formato (credenciais.ts); sem ela, "aguardando chave".
import type { Leitor } from "@ora5g/dominio/integracoes";

import { credenciaisDaIa, VARIAVEIS_DA_IA } from "./credenciais.ts";

export const descricao: { id: string; nome: string; variaveis: string[]; documentacao: string } = {
  id: "ia",
  nome: "IA: API da Claude (Anthropic)",
  variaveis: [...VARIAVEIS_DA_IA],
  documentacao: "https://platform.claude.com/docs/en/api/messages/create",
};

/** Ligada: a chave presente e no formato. Só lê o nome; não chama a Anthropic. */
export function estaLigada(ler: Leitor): boolean {
  return credenciaisDaIa(ler).estado === "pronta";
}
