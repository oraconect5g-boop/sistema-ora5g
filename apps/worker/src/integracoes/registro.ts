// As integrações que o worker confere para a central do Dono (INTEG-CENTRAL, 03/12/2026; ADR-026): as da matriz das APIs,
// com a regra de cada uma que já tem worker (a Nogle e a Asaas: as mesmas conferências dos executáveis delas, sem a
// infraestrutura), e, na junção, os descricao.ts das integrações escritas à parte. Nada aqui chama o provedor.
import { juntarCentral, type IntegracaoDescrita, type ItemDaCentral, type Leitor } from "@ora5g/dominio/integracoes";

import { ehTipoDeChave } from "../connect/cliente-nogle.ts";
import { oQueFaltaParaOsPagamentos } from "../pagamentos/configuracao.ts";

/**
 * Os descricao.ts das integrações escritas em paralelo (marketplaces, WhatsApp, Meta e Google, PicPay), cada um com a
 * descrição e a regra estaLigada(ler). Entram aqui na junção; o mesmo id da matriz substitui o item dela.
 */
export const INTEGRACOES_DA_JUNCAO: readonly IntegracaoDescrita[] = [];

/** A regra das integrações da matriz que já têm worker (executar-connect.ts e executar-pagamentos.ts). */
const REGRAS_DA_MATRIZ: Readonly<Record<string, (ler: Leitor) => boolean>> = {
  nogle: (ler) => {
    const tipo = ler("NOGLE_AUTH_KEY_TYPE");
    return ehTipoDeChave(tipo) && ler("NOGLE_API_BASE_URL") !== "" && ler("NOGLE_ACCESS_KEY") !== "" && (tipo === "marca" || ler("NOGLE_SECONDARY_KEY") !== "");
  },
  pagamento_online: (ler) => oQueFaltaParaOsPagamentos(ler).every((nome) => !nome.startsWith("ASAAS_")),
};

export type IntegracaoDoWorker = { item: ItemDaCentral; estaLigada?: (ler: Leitor) => boolean };

/** A lista que o worker confere: a central inteira, cada item com a regra dele (a do descricao.ts vale mais que a da matriz). */
export function integracoesDoWorker(juncao: readonly IntegracaoDescrita[] = INTEGRACOES_DA_JUNCAO): IntegracaoDoWorker[] {
  const regras = new Map<string, ((ler: Leitor) => boolean) | undefined>(Object.entries(REGRAS_DA_MATRIZ));
  for (const j of juncao) regras.set(j.descricao.id, j.estaLigada);
  return juntarCentral(juncao.map((j) => j.descricao)).map((item) => ({ item, estaLigada: regras.get(item.id) }));
}
