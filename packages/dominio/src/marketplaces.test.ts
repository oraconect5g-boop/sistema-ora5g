// O que cada marketplace precisa para ligar (lote MKTPL-b): lido num lugar só, pelo leitor; sem a variável, desligado e
// só os nomes do que falta. Valores FICTÍCIOS (nenhuma chave de verdade).
import { createHash } from "node:crypto";

import { describe, expect, it } from "vitest";

import {
  CANAIS_DE_MARKETPLACE, caminhoDoAviso, caminhoDoRetorno, canalDoCaminho, canalLigado, configuracaoDoMercadoLivre, configuracaoDoTikTokShop,
  DESCRICOES, impressaoDoToken, linkDeAutorizacao, novoPedidoDeConexao, oQueFaltaAoCanal, segredoDoCanal, SHOPEE_SEM_CONTRATO, tokenDaFilaDeAvisos,
} from "./marketplaces";

const leitor = (valores: Record<string, string>) => (nome: string) => valores[nome] ?? "";
const ML = {
  MERCADOLIVRE_APP_ID: "1234567890123456", MERCADOLIVRE_CLIENT_SECRET: "segredo-ficticio-do-app-0001",
  MERCADOLIVRE_REDIRECT_URI: "https://ora5g.com.br/api/marketplaces/mercadolivre/retorno",
};
const TIKTOK = {
  TIKTOKSHOP_APP_KEY: "6abcdefghijk", TIKTOKSHOP_APP_SECRET: "segredo-ficticio-do-app-0002", TIKTOKSHOP_SERVICE_ID: "7001234567890",
  TIKTOKSHOP_REDIRECT_URI: "https://ora5g.com.br/api/marketplaces/tiktokshop/retorno",
};

describe("a configuração dos marketplaces (MKTPL-b)", () => {
  it("sem variável nenhuma, cada canal diz os nomes do que falta e fica desligado; a Shopee pede também o contrato", () => {
    const vazio = leitor({});
    expect(oQueFaltaAoCanal("mercado_livre", vazio)).toEqual(["MERCADOLIVRE_APP_ID", "MERCADOLIVRE_CLIENT_SECRET", "MERCADOLIVRE_REDIRECT_URI"]);
    expect(oQueFaltaAoCanal("tiktok_shop", vazio)).toEqual(["TIKTOKSHOP_APP_KEY", "TIKTOKSHOP_APP_SECRET", "TIKTOKSHOP_SERVICE_ID", "TIKTOKSHOP_REDIRECT_URI"]);
    expect(oQueFaltaAoCanal("shopee", vazio)).toEqual(["SHOPEE_ENVIRONMENT", "SHOPEE_PARTNER_ID", "SHOPEE_PARTNER_KEY", "SHOPEE_REDIRECT_URI", SHOPEE_SEM_CONTRATO]);
    for (const canal of CANAIS_DE_MARKETPLACE) expect(canalLigado(canal, vazio), canal).toBe(false);
    expect(configuracaoDoMercadoLivre(vazio)).toBeNull();
    expect(configuracaoDoTikTokShop(vazio)).toBeNull();
  });

  it("com as variáveis no formato, liga; o retorno tem de terminar no caminho da rota do site", () => {
    expect(configuracaoDoMercadoLivre(leitor(ML))).toEqual({ appId: ML.MERCADOLIVRE_APP_ID, segredo: ML.MERCADOLIVRE_CLIENT_SECRET, retorno: ML.MERCADOLIVRE_REDIRECT_URI });
    expect(configuracaoDoTikTokShop(leitor(TIKTOK))?.serviceId).toBe(TIKTOK.TIKTOKSHOP_SERVICE_ID);
    for (const ruim of ["http://ora5g.com.br/api/marketplaces/mercadolivre/retorno", "https://ora5g.com.br/retorno",
      "https://ora5g.com.br/api/marketplaces/tiktokshop/retorno", "https://ora5g.com.br/api/marketplaces/mercadolivre/retorno?x=1"]) {
      expect(oQueFaltaAoCanal("mercado_livre", leitor({ ...ML, MERCADOLIVRE_REDIRECT_URI: ruim })), ruim).toEqual(["MERCADOLIVRE_REDIRECT_URI"]);
    }
    expect(oQueFaltaAoCanal("mercado_livre", leitor({ ...ML, MERCADOLIVRE_CLIENT_SECRET: "tem espaco no meio" }))).toEqual(["MERCADOLIVRE_CLIENT_SECRET"]);
    // A Shopee, mesmo completa, segue desligada: falta o contrato conferido.
    const shopee = { SHOPEE_ENVIRONMENT: "sandbox", SHOPEE_PARTNER_ID: "100001", SHOPEE_PARTNER_KEY: "chave-ficticia-0003",
      SHOPEE_REDIRECT_URI: "https://ora5g.com.br/api/marketplaces/shopee/retorno" };
    expect(oQueFaltaAoCanal("shopee", leitor(shopee))).toEqual([SHOPEE_SEM_CONTRATO]);
    expect(segredoDoCanal("shopee", leitor(shopee))).toBeNull();
  });

  it("os caminhos e as descrições de cada canal", () => {
    expect(caminhoDoRetorno("tiktok_shop")).toBe("/api/marketplaces/tiktokshop/retorno");
    expect(caminhoDoAviso("mercado_livre")).toBe("/api/webhooks/mercadolivre");
    expect(canalDoCaminho("tiktokshop")).toBe("tiktok_shop");
    expect(canalDoCaminho("tiktok_shop")).toBeNull();
    for (const canal of CANAIS_DE_MARKETPLACE) {
      expect(DESCRICOES[canal].id).toBe(canal);
      expect(DESCRICOES[canal].documentacao).toMatch(/^https:\/\//);
      expect(DESCRICOES[canal].variaveis).toEqual(oQueFaltaAoCanal(canal, leitor({})).filter((n) => n !== SHOPEE_SEM_CONTRATO));
    }
  });

  it("o token da fila dos avisos sai do segredo do canal, muda com ele e com o canal, e o banco guarda só a impressão", () => {
    const token = tokenDaFilaDeAvisos("mercado_livre", ML.MERCADOLIVRE_CLIENT_SECRET);
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(tokenDaFilaDeAvisos("mercado_livre", ML.MERCADOLIVRE_CLIENT_SECRET)).toBe(token);
    expect(tokenDaFilaDeAvisos("mercado_livre", "outro-segredo-ficticio")).not.toBe(token);
    expect(tokenDaFilaDeAvisos("tiktok_shop", ML.MERCADOLIVRE_CLIENT_SECRET)).not.toBe(token);
    expect(token).not.toContain(ML.MERCADOLIVRE_CLIENT_SECRET);
    expect(impressaoDoToken(token)).toMatch(/^[0-9a-f]{64}$/);
    expect(segredoDoCanal("tiktok_shop", leitor(TIKTOK))).toBe(TIKTOK.TIKTOKSHOP_APP_SECRET);
  });

  it("o pedido de conexão: state e verificador aleatórios, o banco guarda a impressão do state; o desafio é o S256 do verificador", () => {
    const a = novoPedidoDeConexao();
    const b = novoPedidoDeConexao();
    expect(a.estado).not.toBe(b.estado);
    expect(a.estado).toMatch(/^[A-Za-z0-9_-]{43}$/);
    // O verificador do PKCE: 43 a 128 letras sem reserva (RFC 7636), o mesmo formato que o banco aceita.
    expect(a.verificador).toMatch(/^[A-Za-z0-9._~-]{43,128}$/);
    expect(a.impressaoDoEstado).toBe(createHash("sha256").update(a.estado).digest("hex"));
    expect(a.desafio).toBe(createHash("sha256").update(a.verificador).digest("base64url"));
  });

  it("o link de autorização: o Mercado Livre com o PKCE (o verificador fica no banco); o TikTok Shop com o service_id; o desligado, nulo", () => {
    const pedido = { estado: "estado-1", verificador: "v".repeat(64), desafio: "desafio-1" };
    const ml = linkDeAutorizacao("mercado_livre", leitor(ML), pedido);
    expect(ml?.verificador).toBe(pedido.verificador);
    const url = new URL(ml?.link ?? "");
    expect(url.origin + url.pathname).toBe("https://auth.mercadolivre.com.br/authorization");
    expect(Object.fromEntries(url.searchParams)).toEqual({ response_type: "code", client_id: ML.MERCADOLIVRE_APP_ID, redirect_uri: ML.MERCADOLIVRE_REDIRECT_URI,
      state: "estado-1", code_challenge: "desafio-1", code_challenge_method: "S256" });
    const tiktok = linkDeAutorizacao("tiktok_shop", leitor(TIKTOK), pedido);
    expect(tiktok?.verificador).toBeNull();
    expect(Object.fromEntries(new URL(tiktok?.link ?? "").searchParams)).toEqual({ service_id: TIKTOK.TIKTOKSHOP_SERVICE_ID, state: "estado-1" });
    expect(linkDeAutorizacao("mercado_livre", leitor({}), pedido)).toBeNull();
    expect(linkDeAutorizacao("shopee", leitor({ SHOPEE_ENVIRONMENT: "sandbox", SHOPEE_PARTNER_ID: "1", SHOPEE_PARTNER_KEY: "chave-ficticia-0003",
      SHOPEE_REDIRECT_URI: "https://ora5g.com.br/api/marketplaces/shopee/retorno" }), pedido)).toBeNull();
  });
});
