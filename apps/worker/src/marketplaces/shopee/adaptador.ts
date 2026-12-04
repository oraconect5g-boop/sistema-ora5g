// O adaptador da Shopee (lote MKTPL-b, 03/12/2026; ORA-MKTPL-001; ADR-028): BLOQUEADO até o contrato conferido.
//
// A documentação oficial é https://open.shopee.com/developer-guide (a Open Platform, API v2). Em 03/12/2026 ela não abriu
// para a leitura automática nem apareceu na busca, e o PDF oficial encontrado no CDN da Shopee (autorização da API v1 e
// v2, de 2020) não tem texto legível. Guias de terceiros não contam como contrato. Por isso nada da Shopee está escrito:
// nem a assinatura, nem os tokens, nem os avisos, nem os pedidos. O adaptador existe com a mesma interface dos outros e
// diz, em cada operação, o que falta; com o contrato conferido (a URL e a data no cabeçalho), cada operação liga sozinha.
import { SHOPEE_SEM_CONTRATO } from "@ora5g/dominio/marketplaces";

import type { AdaptadorDeMarketplace, Falha, OperacoesDoAdaptador } from "../adaptadores.ts";

export const OPERACOES_DA_SHOPEE: OperacoesDoAdaptador = {
  autorizar: SHOPEE_SEM_CONTRATO,
  avisos: SHOPEE_SEM_CONTRATO,
  pedidos: SHOPEE_SEM_CONTRATO,
  anuncios: SHOPEE_SEM_CONTRATO,
  devolucoes: SHOPEE_SEM_CONTRATO,
  repasses: SHOPEE_SEM_CONTRATO,
};

const bloqueada: Falha = { tipo: "falha", motivo: "shopee_contrato_a_conferir", repetir: false };

/** A Shopee sem contrato: nenhuma operação chama nada. */
export function criarAdaptadorDaShopee(): AdaptadorDeMarketplace {
  return {
    canal: "shopee",
    operacoes: OPERACOES_DA_SHOPEE,
    trocarCodigo: async () => bloqueada,
    renovar: async () => bloqueada,
    pedidoDoAviso: () => null,
    pedido: async () => bloqueada,
    pedidosMudados: async () => bloqueada,
    sincronizarAnuncio: async () => ({ tipo: "recusado", motivo: bloqueada.motivo }),
  };
}
