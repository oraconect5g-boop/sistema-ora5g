// Os marketplaces pela API (lote MKTPL-b, 03/12/2026; ORA-MKTPL-001, 002, 005 e 007; ADR-028): o que cada canal precisa
// para ligar, lido num lugar só, pelo leitor que a integração recebe (hoje o process.env; depois da junção, o cofre da
// central). O site (as rotas da autorização e dos avisos) e o worker (o adaptador) leem daqui. Sem a variável, o canal
// fica desligado e diz "aguardando chave", sem chamar nada. Os nomes são os de docs/integracoes/VARIAVEIS_DE_AMBIENTE.md;
// valor nenhum aparece em mensagem ou log.
//
// A Shopee fica desligada mesmo com as variáveis: o contrato dela não foi conferido na documentação oficial
// (open.shopee.com não abre para a leitura automática nem aparece na busca, em 03/12/2026). Nada da Shopee é suposto.
import { createHash, createHmac, randomBytes } from "node:crypto";

export type Ler = (nome: string) => string;
/** O que a central mostra de cada integração (a junção faz o registro). */
export type DescricaoDaIntegracao = { id: string; nome: string; variaveis: string[]; documentacao: string };

export const CANAIS_DE_MARKETPLACE = ["mercado_livre", "shopee", "tiktok_shop"] as const;
export type CanalDeMarketplace = (typeof CANAIS_DE_MARKETPLACE)[number];
export const ehCanalDeMarketplace = (v: unknown): v is CanalDeMarketplace => CANAIS_DE_MARKETPLACE.includes(v as CanalDeMarketplace);

/** O nome do canal nos caminhos do site: o mesmo do .env, sem separador. */
export const NOME_NO_CAMINHO: Readonly<Record<CanalDeMarketplace, string>> = { mercado_livre: "mercadolivre", shopee: "shopee", tiktok_shop: "tiktokshop" };
export const canalDoCaminho = (nome: string): CanalDeMarketplace | null =>
  CANAIS_DE_MARKETPLACE.find((c) => NOME_NO_CAMINHO[c] === nome) ?? null;
/** Onde o canal devolve a pessoa depois da autorização (o endereço cadastrado no app do canal termina aqui). */
export const caminhoDoRetorno = (canal: CanalDeMarketplace) => `/api/marketplaces/${NOME_NO_CAMINHO[canal]}/retorno`;
/** Onde o canal manda os avisos (webhook). */
export const caminhoDoAviso = (canal: CanalDeMarketplace) => `/api/webhooks/${NOME_NO_CAMINHO[canal]}`;

export const DESCRICOES: Readonly<Record<CanalDeMarketplace, DescricaoDaIntegracao>> = {
  mercado_livre: {
    id: "mercado_livre", nome: "Mercado Livre",
    variaveis: ["MERCADOLIVRE_APP_ID", "MERCADOLIVRE_CLIENT_SECRET", "MERCADOLIVRE_REDIRECT_URI"],
    documentacao: "https://developers.mercadolivre.com.br/pt_br/autenticacao-e-autorizacao",
  },
  shopee: {
    id: "shopee", nome: "Shopee",
    variaveis: ["SHOPEE_ENVIRONMENT", "SHOPEE_PARTNER_ID", "SHOPEE_PARTNER_KEY", "SHOPEE_REDIRECT_URI"],
    documentacao: "https://open.shopee.com/developer-guide",
  },
  tiktok_shop: {
    id: "tiktok_shop", nome: "TikTok Shop",
    variaveis: ["TIKTOKSHOP_APP_KEY", "TIKTOKSHOP_APP_SECRET", "TIKTOKSHOP_SERVICE_ID", "TIKTOKSHOP_REDIRECT_URI"],
    documentacao: "https://partner.tiktokshop.com/docv2/page/tts-api-concepts-overview",
  },
};

/** O que falta à Shopee mesmo com as variáveis (o adaptador não é escrito sobre contrato suposto). */
export const SHOPEE_SEM_CONTRATO = "o contrato da Shopee conferido na documentação oficial (open.shopee.com)";

const ID = /^[A-Za-z0-9_-]{1,64}$/;
const SEGREDO = /^[!-~]{8,256}$/;
const retornoCerto = (valor: string, canal: CanalDeMarketplace) => {
  const m = /^https:\/\/[A-Za-z0-9.-]{1,253}(:\d{1,5})?(\/[^\s?#]*)$/.exec(valor);
  return m !== null && m[2] === caminhoDoRetorno(canal);
};
const AMBIENTE_DA_SHOPEE = /^(sandbox|producao)$/;

/** Os nomes do que falta ao canal (ou está fora do formato), na ordem em que se resolve; vazio = ligado. */
export function oQueFaltaAoCanal(canal: CanalDeMarketplace, ler: Ler): string[] {
  const v = (nome: string) => ler(nome).trim();
  if (canal === "mercado_livre") {
    return [
      !ID.test(v("MERCADOLIVRE_APP_ID")) && "MERCADOLIVRE_APP_ID",
      !SEGREDO.test(v("MERCADOLIVRE_CLIENT_SECRET")) && "MERCADOLIVRE_CLIENT_SECRET",
      !retornoCerto(v("MERCADOLIVRE_REDIRECT_URI"), canal) && "MERCADOLIVRE_REDIRECT_URI",
    ].filter((x): x is string => typeof x === "string");
  }
  if (canal === "tiktok_shop") {
    return [
      !ID.test(v("TIKTOKSHOP_APP_KEY")) && "TIKTOKSHOP_APP_KEY",
      !SEGREDO.test(v("TIKTOKSHOP_APP_SECRET")) && "TIKTOKSHOP_APP_SECRET",
      !ID.test(v("TIKTOKSHOP_SERVICE_ID")) && "TIKTOKSHOP_SERVICE_ID",
      !retornoCerto(v("TIKTOKSHOP_REDIRECT_URI"), canal) && "TIKTOKSHOP_REDIRECT_URI",
    ].filter((x): x is string => typeof x === "string");
  }
  return [
    !AMBIENTE_DA_SHOPEE.test(v("SHOPEE_ENVIRONMENT")) && "SHOPEE_ENVIRONMENT",
    !ID.test(v("SHOPEE_PARTNER_ID")) && "SHOPEE_PARTNER_ID",
    !SEGREDO.test(v("SHOPEE_PARTNER_KEY")) && "SHOPEE_PARTNER_KEY",
    !retornoCerto(v("SHOPEE_REDIRECT_URI"), canal) && "SHOPEE_REDIRECT_URI",
    SHOPEE_SEM_CONTRATO,
  ].filter((x): x is string => typeof x === "string");
}

/** O canal está ligado: todas as variáveis no formato e o contrato conferido. */
export const canalLigado = (canal: CanalDeMarketplace, ler: Ler) => oQueFaltaAoCanal(canal, ler).length === 0;

export type ConfiguracaoDoMercadoLivre = { appId: string; segredo: string; retorno: string };
export type ConfiguracaoDoTikTokShop = { appKey: string; appSecret: string; serviceId: string; retorno: string };

/** A configuração do Mercado Livre, só quando está ligado (senão nulo: nada é chamado). */
export function configuracaoDoMercadoLivre(ler: Ler): ConfiguracaoDoMercadoLivre | null {
  if (!canalLigado("mercado_livre", ler)) return null;
  return { appId: ler("MERCADOLIVRE_APP_ID").trim(), segredo: ler("MERCADOLIVRE_CLIENT_SECRET").trim(), retorno: ler("MERCADOLIVRE_REDIRECT_URI").trim() };
}
/** A configuração do TikTok Shop, só quando está ligado. */
export function configuracaoDoTikTokShop(ler: Ler): ConfiguracaoDoTikTokShop | null {
  if (!canalLigado("tiktok_shop", ler)) return null;
  return {
    appKey: ler("TIKTOKSHOP_APP_KEY").trim(), appSecret: ler("TIKTOKSHOP_APP_SECRET").trim(),
    serviceId: ler("TIKTOKSHOP_SERVICE_ID").trim(), retorno: ler("TIKTOKSHOP_REDIRECT_URI").trim(),
  };
}

/** O segredo do canal de onde sai o token da fila dos avisos (o que só o site e o worker têm). */
export function segredoDoCanal(canal: CanalDeMarketplace, ler: Ler): string | null {
  if (canal === "mercado_livre") return configuracaoDoMercadoLivre(ler)?.segredo ?? null;
  if (canal === "tiktok_shop") return configuracaoDoTikTokShop(ler)?.appSecret ?? null;
  return null;
}

/**
 * O token da fila dos avisos de um canal: o site prova ao banco que conferiu o aviso com o segredo do canal, sem mandar
 * o segredo. É derivado dele (HMAC-SHA256 com um rótulo fixo, em base64url, 43 letras); o worker grava no banco só a
 * impressão digital (SHA-256) dele. Trocar o segredo no canal troca o token na próxima rodada do worker.
 */
export function tokenDaFilaDeAvisos(canal: CanalDeMarketplace, segredo: string): string {
  return createHmac("sha256", segredo).update(`ora5g:marketplaces:fila-dos-avisos:${canal}`, "utf8").digest("base64url");
}
/** A impressão digital (SHA-256, hexadecimal) do token da fila: o que o banco guarda. */
export const impressaoDoToken = (token: string) => createHash("sha256").update(token, "utf8").digest("hex");

// --- A conexão da conta (o OAuth), igual no site e no worker ---
/**
 * Mercado Livre (https://developers.mercadolivre.com.br/pt_br/autenticacao-e-autorizacao, lida em 03/12/2026): o link
 * com response_type=code, client_id, redirect_uri, state e o PKCE S256 (code_challenge e code_challenge_method); a volta
 * traz code e state.
 */
export const AUTORIZACAO_DO_MERCADO_LIVRE = "https://auth.mercadolivre.com.br/authorization";
/**
 * TikTok Shop (https://partner.tiktokshop.com/docv2/page/seller-authorization-guide, lida em 03/12/2026): o link com o
 * service_id do app e o state; a volta traz code e state (recusada: code nulo e error=auth_denied).
 */
export const AUTORIZACAO_DO_TIKTOK_SHOP = "https://services.tiktokshop.com/open/authorize";

/** O link para o dono autorizar o app na conta dele no Mercado Livre (o state e o desafio do PKCE S256). */
export function linkDeAutorizacaoDoMercadoLivre(config: Pick<ConfiguracaoDoMercadoLivre, "appId" | "retorno">, estado: string, desafio: string): string {
  const url = new URL(AUTORIZACAO_DO_MERCADO_LIVRE);
  url.search = new URLSearchParams({
    response_type: "code", client_id: config.appId, redirect_uri: config.retorno, state: estado, code_challenge: desafio, code_challenge_method: "S256",
  }).toString();
  return url.toString();
}

/** O link para o vendedor autorizar o app no TikTok Shop (o service_id e o state). */
export function linkDeAutorizacaoDoTikTokShop(config: Pick<ConfiguracaoDoTikTokShop, "serviceId">, estado: string): string {
  const url = new URL(AUTORIZACAO_DO_TIKTOK_SHOP);
  url.search = new URLSearchParams({ service_id: config.serviceId, state: estado }).toString();
  return url.toString();
}

/**
 * Um pedido de conexão novo: o state (vai ao canal e volta; o banco guarda só a impressão digital dele) e o par do PKCE
 * (o verificador fica no banco até o worker trocar o código; o desafio vai no link). Aleatórios de 32 e 48 bytes.
 */
export function novoPedidoDeConexao(): { estado: string; impressaoDoEstado: string; verificador: string; desafio: string } {
  const estado = randomBytes(32).toString("base64url");
  const verificador = randomBytes(48).toString("base64url");
  return {
    estado, impressaoDoEstado: createHash("sha256").update(estado, "utf8").digest("hex"),
    verificador, desafio: createHash("sha256").update(verificador, "ascii").digest("base64url"),
  };
}

/** O link de autorização do canal ligado, com o verificador que o banco guarda (nulo no canal sem PKCE); nulo: canal desligado. */
export function linkDeAutorizacao(canal: CanalDeMarketplace, ler: Ler, pedido: { estado: string; verificador: string; desafio: string }):
  { link: string; verificador: string | null } | null {
  if (canal === "mercado_livre") {
    const config = configuracaoDoMercadoLivre(ler);
    return config ? { link: linkDeAutorizacaoDoMercadoLivre(config, pedido.estado, pedido.desafio), verificador: pedido.verificador } : null;
  }
  if (canal === "tiktok_shop") {
    const config = configuracaoDoTikTokShop(ler);
    return config ? { link: linkDeAutorizacaoDoTikTokShop(config, pedido.estado), verificador: null } : null;
  }
  return null;
}
