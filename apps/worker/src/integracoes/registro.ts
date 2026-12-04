// As integrações que o worker confere para a central do Dono (INTEG-CENTRAL, 03/12/2026; ADR-026): as da matriz das APIs,
// com a regra de cada uma que já tem worker (a Nogle e a Asaas: as mesmas conferências dos executáveis delas, sem a
// infraestrutura), e, na junção, os descricao.ts das integrações escritas à parte. Nada aqui chama o provedor.
import { juntarCentral, type IntegracaoDescrita, type ItemDaCentral, type Leitor } from "@ora5g/dominio/integracoes";

import { estaLigada as ga4Ligada } from "@ora5g/dominio/integracoes/google-ga4/descricao";
import { estaLigada as metaConversoesLigada } from "@ora5g/dominio/integracoes/meta-conversoes/descricao";

import { ehTipoDeChave } from "../connect/cliente-nogle.ts";
import { estaLigada as iaLigada } from "../ia/descricao.ts";
import { estaLigada as picpayLigada } from "../pagamentos/picpay/descricao.ts";
import { estaLigada as mercadoLivreLigado } from "../marketplaces/mercado-livre/descricao.ts";
import { estaLigada as shopeeLigada } from "../marketplaces/shopee/descricao.ts";
import { estaLigada as tiktokShopLigada } from "../marketplaces/tiktok-shop/descricao.ts";
import { estaLigada as whatsappLigada } from "../whatsapp/descricao.ts";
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
  // Lote 4: a devolução pelo site (ADR-032) lê as mesmas chaves da Asaas e não tem cartão próprio (registro.test.ts).
  pagamento_online: (ler) => oQueFaltaParaOsPagamentos(ler).every((nome) => !nome.startsWith("ASAAS_")),
  // Lote 3 (04/12): as integrações escritas à parte já estão na matriz, com o id dela (o id do descricao.ts de cada uma
  // é outro); aqui entra só a regra estaLigada de cada descricao.ts, e a lista da central fica igual no site e no worker.
  google_ga4: ga4Ligada,
  meta_conversoes: metaConversoesLigada,
  picpay_online: picpayLigada,
  whatsapp: whatsappLigada,
  mercadolivre: mercadoLivreLigado,
  shopee: shopeeLigada,
  tiktokshop: tiktokShopLigada,
  // A IA pela API da Claude (04/12; ADR-031): a chave no formato (sem ela, "aguardando chave").
  ia: iaLigada,
};

export type IntegracaoDoWorker = { item: ItemDaCentral; estaLigada?: (ler: Leitor) => boolean };

/** A lista que o worker confere: a central inteira, cada item com a regra dele (a do descricao.ts vale mais que a da matriz). */
export function integracoesDoWorker(juncao: readonly IntegracaoDescrita[] = INTEGRACOES_DA_JUNCAO): IntegracaoDoWorker[] {
  const regras = new Map<string, ((ler: Leitor) => boolean) | undefined>(Object.entries(REGRAS_DA_MATRIZ));
  for (const j of juncao) regras.set(j.descricao.id, j.estaLigada);
  return juntarCentral(juncao.map((j) => j.descricao)).map((item) => ({ item, estaLigada: regras.get(item.id) }));
}
