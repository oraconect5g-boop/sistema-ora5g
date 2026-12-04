// O adaptador do TikTok Shop (lote MKTPL-b, 03/12/2026; ORA-MKTPL-001, 002, 005 e 007; ADR-028). Só o que a
// documentação oficial mostra; o resto fica desligado, com o motivo.
//
// Documentação oficial lida em 03/12/2026 no Partner Center (as páginas são montadas no navegador; o conteúdo foi lido
// pela busca, que cita as próprias páginas):
//   * Autorização do vendedor: https://partner.tiktokshop.com/docv2/page/seller-authorization-guide e
//     https://partner.tiktokshop.com/docv2/page/partner-authorization-guide (o link https://services.tiktokshop.com/open/authorize
//     com o service_id do app e o state; a volta ao Redirect URL traz code, de uso único e curto, e o state; recusada,
//     code nulo e error=auth_denied);
//   * Os tokens: https://partner.tiktokshop.com/docv2/page/tts-api-concepts-overview (GET
//     https://auth.tiktok-shops.com/api/v2/token/get com app_key, app_secret, auth_code e grant_type=authorized_code —
//     a documentação avisa que "authorization_code" falha; a resposta, em data: access_token, access_token_expire_in
//     (instante Unix), refresh_token, refresh_token_expire_in, open_id, seller_name e granted_scopes; a renovação em
//     /api/v2/token/refresh com grant_type=refresh_token; o token vai no cabeçalho x-tts-access-token);
//   * A assinatura das chamadas: https://partner.tiktokshop.com/docv2/page/sign-your-api-request e
//     https://partner.tiktokshop.com/docv2/page/call-your-first-api-using-postman (os parâmetros da consulta sem sign e
//     access_token, em ordem alfabética, nome e valor colados; o caminho antes; o corpo cru depois; o App Secret no começo
//     e no fim; HMAC-SHA256 com o App Secret como chave; hexadecimal minúsculo; o timestamp em segundos, UTC, aceito de 5
//     minutos antes a 30 segundos depois);
//   * As lojas autorizadas: https://partner.tiktokshop.com/docv2/page/get-authorized-shops (GET
//     https://open-api.tiktokglobalshop.com/authorization/202309/shops; data.shops[].cipher é o shop_cipher das outras
//     chamadas da loja);
//   * Os avisos: https://partner.tiktokshop.com/docv2/page/tts-webhooks-overview (conferidos no site:
//     apps/plataforma/src/integracoes/tiktok-shop/aviso.ts).
//
// O que NÃO está ligado, e por quê (cada operação diz o motivo; nada é suposto):
//   * os pedidos: a lista (POST /order/202309/orders/search) e o detalhe (GET /order/202507/orders, ids de 1 a 50)
//     apareceram, e as situações também (UNPAID, ON_HOLD, AWAITING_SHIPMENT, PARTIALLY_SHIPPING, AWAITING_COLLECTION,
//     IN_TRANSIT, DELIVERED, COMPLETED, CANCELLED); os campos do valor de cada item (line_items) e do pagamento NÃO
//     apareceram. Sem eles não há bruto, tarifa nem líquido: os avisos esperam na fila, sem perder nada;
//   * o preço e o estoque do anúncio: as chamadas (Update Price e Update Inventory, versão 202309) apareceram sem o
//     caminho e o corpo conferidos;
//   * as tarifas e o repasse: GET /finance/202501/orders/{order_id}/statement_transactions apareceu sem os campos da
//     resposta conferidos;
//   * as devoluções: o aviso RETURN_STATUS_CHANGE (tipo 12) apareceu; a consulta da devolução, não;
//   * a loja de cada aviso: o aviso traz o shop_id (a documentação: "shop_id liga o evento à conexão da loja"); a conta
//     guardada aqui é a do vendedor (open_id), e o id de cada loja em Get Authorized Shops não foi conferido. Ligar o
//     shop_id à conta vem junto com os pedidos; até lá o aviso espera na fila.
import { createHmac } from "node:crypto";

import type { ConfiguracaoDoTikTokShop } from "@ora5g/dominio/marketplaces";

import { falhaDoStatus, type AdaptadorDeMarketplace, type ContaConectada, type Falha, type OperacoesDoAdaptador, type Tokens } from "../adaptadores.ts";
import type { RespostaDoCanal, TransporteDoCanal } from "../http.ts";

// O link de autorização é o mesmo no site, que manda o vendedor ao canal: mora no domínio.
export { AUTORIZACAO_DO_TIKTOK_SHOP, linkDeAutorizacaoDoTikTokShop } from "@ora5g/dominio/marketplaces";

export const TOKENS_DO_TIKTOK_SHOP = "https://auth.tiktok-shops.com";
export const API_DO_TIKTOK_SHOP = "https://open-api.tiktokglobalshop.com";
export const ENDERECOS_DO_TIKTOK_SHOP = [TOKENS_DO_TIKTOK_SHOP, API_DO_TIKTOK_SHOP] as const;

const SEM_PEDIDOS = "os campos do valor dos itens e do pagamento do pedido (Get Order Detail) não conferidos na documentação oficial";
export const OPERACOES_DO_TIKTOK_SHOP: OperacoesDoAdaptador = {
  autorizar: true,
  // O site confere e põe na fila; o worker só lê quando os pedidos estiverem ligados.
  avisos: true,
  pedidos: SEM_PEDIDOS,
  anuncios: "o caminho e o corpo de Update Price e Update Inventory (202309) não conferidos na documentação oficial",
  devolucoes: "a consulta da devolução não conferida (só o aviso RETURN_STATUS_CHANGE)",
  repasses: "os campos de statement_transactions (finance 202501) não conferidos na documentação oficial",
};

const PREFIXO = "tiktok_shop";
const TOKEN = /^[!-~]{8,2000}$/;
const CONTA = /^[A-Za-z0-9_.:-]{1,80}$/;

/**
 * A assinatura de uma chamada à API do TikTok Shop, pelos passos da documentação: os parâmetros da consulta menos sign e
 * access_token, em ordem alfabética, nome e valor colados; o caminho antes, o corpo cru depois, o App Secret no começo e
 * no fim; HMAC-SHA256 com o App Secret; hexadecimal minúsculo.
 */
export function assinaturaDoTikTokShop(p: { segredo: string; caminho: string; consulta: Readonly<Record<string, string>>; corpo?: string }): string {
  const nomes = Object.keys(p.consulta).filter((n) => n !== "sign" && n !== "access_token").sort();
  const base = `${p.segredo}${p.caminho}${nomes.map((n) => `${n}${p.consulta[n]}`).join("")}${p.corpo ?? ""}${p.segredo}`;
  return createHmac("sha256", p.segredo).update(base, "utf8").digest("hex");
}

type DadosDoToken = {
  access_token: string; access_token_expire_in: number; refresh_token: string; refresh_token_expire_in: number; open_id: string; seller_name?: string;
};

function lerToken(corpo: unknown, agora: Date): { dados: DadosDoToken; tokens: Tokens } | null {
  const d = (corpo as { data?: Partial<DadosDoToken> } | null)?.data;
  if (!d || typeof d !== "object") return null;
  if (typeof d.access_token !== "string" || !TOKEN.test(d.access_token) || typeof d.refresh_token !== "string" || !TOKEN.test(d.refresh_token)) return null;
  if (typeof d.open_id !== "string" || !CONTA.test(d.open_id)) return null;
  const instante = (v: unknown) => (typeof v === "number" && Number.isInteger(v) && v > agora.getTime() / 1000 - 60 && v < 4_102_444_800 ? new Date(v * 1000).toISOString() : null);
  const acessoVenceEm = instante(d.access_token_expire_in);
  if (!acessoVenceEm) return null;
  return {
    dados: d as DadosDoToken,
    tokens: { acesso: d.access_token, renovacao: d.refresh_token, acessoVenceEm, renovacaoVenceEm: instante(d.refresh_token_expire_in) },
  };
}

function falhaDoToken(r: RespostaDoCanal, etapa: "codigo" | "renovacao"): Falha {
  if (r.tipo === "falha") return { tipo: "falha", motivo: r.motivo, repetir: !r.enviada };
  if (r.status === 400 || r.status === 401) {
    return { tipo: "falha", motivo: etapa === "codigo" ? `${PREFIXO}_codigo_recusado` : `${PREFIXO}_renovacao_recusada`, repetir: false, reautorizar: etapa === "renovacao" };
  }
  return falhaDoStatus(r.status, PREFIXO);
}

const naoLigada = (motivo: string): Falha => ({ tipo: "falha", motivo, repetir: false });

export function criarAdaptadorDoTikTokShop(config: ConfiguracaoDoTikTokShop, transporte: TransporteDoCanal, agora: () => Date = () => new Date()): AdaptadorDeMarketplace {
  const doToken = (caminho: string, campos: Record<string, string>) =>
    transporte({ metodo: "GET", url: `${TOKENS_DO_TIKTOK_SHOP}${caminho}?${new URLSearchParams(campos).toString()}` });

  /** GET assinado na API (sem corpo), com o token no cabeçalho. */
  const getAssinado = (caminho: string, acesso: string, extra: Record<string, string> = {}) => {
    const consulta = { app_key: config.appKey, timestamp: String(Math.floor(agora().getTime() / 1000)), ...extra };
    const sign = assinaturaDoTikTokShop({ segredo: config.appSecret, caminho, consulta });
    return transporte({
      metodo: "GET", url: `${API_DO_TIKTOK_SHOP}${caminho}?${new URLSearchParams({ ...consulta, sign }).toString()}`,
      cabecalhos: { "x-tts-access-token": acesso },
    });
  };

  return {
    canal: "tiktok_shop",
    operacoes: OPERACOES_DO_TIKTOK_SHOP,

    async trocarCodigo(autorizacao) {
      const r = await doToken("/api/v2/token/get", { app_key: config.appKey, app_secret: config.appSecret, auth_code: autorizacao.codigo, grant_type: "authorized_code" });
      if (r.tipo === "falha" || r.status !== 200) return falhaDoToken(r, "codigo");
      const lido = lerToken(r.corpo, agora());
      if (!lido) return { tipo: "falha", motivo: `${PREFIXO}_resposta_fora_do_formato`, repetir: false };
      // A cifra da loja (o shop_cipher das chamadas da loja): guardada quando a autorização traz uma loja só. Com mais de
      // uma, fica nula até a identidade de cada loja estar conferida na documentação.
      let cifra: string | null = null;
      const lojas = await getAssinado("/authorization/202309/shops", lido.tokens.acesso);
      if (lojas.tipo === "resposta" && lojas.status === 200) {
        const lista = (lojas.corpo as { data?: { shops?: { cipher?: unknown }[] } } | null)?.data?.shops;
        const cifras = Array.isArray(lista) ? lista.map((s) => s?.cipher).filter((c): c is string => typeof c === "string" && /^[!-~]{1,400}$/.test(c)) : [];
        if (Array.isArray(lista) && lista.length === 1 && cifras.length === 1) cifra = cifras[0] as string;
      }
      const conta: ContaConectada = {
        contaExterna: lido.dados.open_id, nome: typeof lido.dados.seller_name === "string" ? lido.dados.seller_name.trim().slice(0, 120) || null : null,
        cifraDaLoja: cifra, tokens: lido.tokens,
      };
      return { tipo: "conectada", contas: [conta] };
    },

    async renovar(conta) {
      const r = await doToken("/api/v2/token/refresh", { app_key: config.appKey, app_secret: config.appSecret, refresh_token: conta.renovacao, grant_type: "refresh_token" });
      if (r.tipo === "falha" || r.status !== 200) return falhaDoToken(r, "renovacao");
      const lido = lerToken(r.corpo, agora());
      if (!lido || lido.dados.open_id !== conta.contaExterna) return { tipo: "falha", motivo: `${PREFIXO}_resposta_fora_do_formato`, repetir: false };
      return { tipo: "renovada", tokens: lido.tokens };
    },

    // O aviso ORDER_STATUS_CHANGE traz data.order_id (o site guarda como recurso); a leitura do pedido espera o contrato.
    pedidoDoAviso: (aviso) => (aviso.recurso && /^[0-9]{1,40}$/.test(aviso.recurso) ? aviso.recurso : null),
    pedido: async () => naoLigada(`${PREFIXO}_pedidos_a_conferir`),
    pedidosMudados: async () => naoLigada(`${PREFIXO}_pedidos_a_conferir`),
    sincronizarAnuncio: async () => ({ tipo: "recusado", motivo: `${PREFIXO}_anuncios_a_conferir` }),
  };
}
