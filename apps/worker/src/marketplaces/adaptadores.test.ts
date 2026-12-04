// Os adaptadores dos marketplaces (lote MKTPL-a; refeito no MKTPL-b, 03/12/2026; ORA-MKTPL-001): um por canal, cada um
// diz o que faz e o que espera; sem as variáveis, o que falta (só os nomes); o formato comum conferido antes do banco.
// Os pedidos abaixo são FICTÍCIOS: provam o formato comum, não o contrato de canal nenhum.
import { describe, expect, it } from "vitest";

import { DESCRICOES, SHOPEE_SEM_CONTRATO } from "@ora5g/dominio/marketplaces";

import { CANAIS, centavosDe, conferirPedido, diaEmBrasilia, falhaDoStatus, OPERACOES, oQueFaltaParaOCanal, type PedidoComum } from "./adaptadores.ts";
import { OPERACOES_DO_MERCADO_LIVRE } from "./mercado-livre/adaptador.ts";
import * as descricaoDoMercadoLivre from "./mercado-livre/descricao.ts";
import { OPERACOES_DA_SHOPEE } from "./shopee/adaptador.ts";
import * as descricaoDaShopee from "./shopee/descricao.ts";
import { OPERACOES_DO_TIKTOK_SHOP } from "./tiktok-shop/adaptador.ts";
import * as descricaoDoTikTokShop from "./tiktok-shop/descricao.ts";

const ambiente = (valores: Record<string, string>) => (nome: string) => valores[nome] ?? "";
const WORKER = { NEXT_PUBLIC_SUPABASE_URL: "https://exemplo.supabase.co", SUPABASE_SECRET_KEY: "chave-ficticia", APP_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString("base64") };
const ML = {
  MERCADOLIVRE_APP_ID: "1234567890123456", MERCADOLIVRE_CLIENT_SECRET: "segredo-ficticio-do-app-0001",
  MERCADOLIVRE_REDIRECT_URI: "https://ora5g.com.br/api/marketplaces/mercadolivre/retorno",
};
const PEDIDOS: PedidoComum[] = [
  { id_externo: "FIXTURE-1", data: "2026-11-17", situacao: "pago", bruto: 7_900, tarifas: 1_000, itens: [{ numero: 1, codigo: "ANUNCIO-1", quantidade: 1, valor: 7_900 }] },
  { id_externo: "FIXTURE 2", data: "17/11/2026", bruto: 100, itens: [{ numero: 1, quantidade: 0, valor: 50 }] },
];

describe("os adaptadores dos marketplaces", () => {
  it("um por canal, e cada operação diz se está ligada (contrato conferido) ou o que falta", () => {
    expect(CANAIS).toEqual(["mercado_livre", "shopee", "tiktok_shop"]);
    for (const [canal, operacoes] of Object.entries({ mercado_livre: OPERACOES_DO_MERCADO_LIVRE, shopee: OPERACOES_DA_SHOPEE, tiktok_shop: OPERACOES_DO_TIKTOK_SHOP })) {
      expect(Object.keys(operacoes).sort(), canal).toEqual([...OPERACOES].sort());
      for (const [operacao, estado] of Object.entries(operacoes)) expect(estado === true || (typeof estado === "string" && estado.length > 10), `${canal}.${operacao}`).toBe(true);
    }
  });

  it("sem as variáveis, o que falta (os nomes, na ordem em que se resolve); a Shopee espera o contrato mesmo com todas", () => {
    expect(oQueFaltaParaOCanal("shopee", ambiente({}))).toEqual([
      "NEXT_PUBLIC_SUPABASE_URL", "SUPABASE_SECRET_KEY", "APP_ENCRYPTION_KEY", "SHOPEE_ENVIRONMENT", "SHOPEE_PARTNER_ID", "SHOPEE_PARTNER_KEY", "SHOPEE_REDIRECT_URI",
      SHOPEE_SEM_CONTRATO,
    ]);
    expect(oQueFaltaParaOCanal("mercado_livre", ambiente({ ...WORKER, ...ML }))).toEqual([]);
    expect(oQueFaltaParaOCanal("mercado_livre", ambiente({ ...WORKER, ...ML, APP_ENCRYPTION_KEY: "curta" }))).toEqual(["APP_ENCRYPTION_KEY"]);
    expect(oQueFaltaParaOCanal("mercado_livre", ambiente({ ...WORKER, ...ML, NEXT_PUBLIC_SUPABASE_URL: "http://exemplo" }))).toEqual(["NEXT_PUBLIC_SUPABASE_URL"]);
    // A variável antiga do caminho dos avisos não é mais lida: o caminho é fixo (/api/webhooks/mercadolivre).
    expect(oQueFaltaParaOCanal("mercado_livre", ambiente({ ...WORKER, ...ML, MERCADOLIVRE_WEBHOOK_PATH: "/outro" }))).toEqual([]);
  });

  it("cada canal exporta a descrição (id, nome, variáveis, documentação) e se está ligado, pelo leitor que recebe", () => {
    for (const [canal, modulo] of [["mercado_livre", descricaoDoMercadoLivre], ["shopee", descricaoDaShopee], ["tiktok_shop", descricaoDoTikTokShop]] as const) {
      expect(modulo.descricao, canal).toEqual(DESCRICOES[canal]);
      expect(modulo.default).toBe(modulo.descricao);
      expect(modulo.descricao.documentacao).toMatch(/^https:\/\//);
      expect(modulo.estaLigada(ambiente({})), canal).toBe(false);
    }
    expect(descricaoDoMercadoLivre.estaLigada(ambiente(ML))).toBe(true);
  });

  it("o pedido do adaptador é conferido antes do banco, com as regras da importação por arquivo", () => {
    const [certo, errado] = PEDIDOS as [PedidoComum, PedidoComum];
    expect(conferirPedido(certo)).toEqual([]);
    expect(conferirPedido(errado)).toEqual(["id_externo", "data", "itens[0]"]);
    expect(conferirPedido({ ...certo, bruto: 8_000 })).toEqual(["bruto"]);
    expect(conferirPedido({ ...certo, liquido: -500, data_repasse: "2026-12-20" })).toEqual([]);
    expect(conferirPedido({ ...certo, tarifas: -1, data_repasse: "20/12/2026" })).toEqual(["tarifas", "data_repasse"]);
  });

  it("os centavos, o dia em Brasília e a falha pela situação HTTP", () => {
    expect([centavosDe(125.92), centavosDe(0.1 + 0.2), centavosDe(3), centavosDe(1.005), centavosDe(-1), centavosDe("1")]).toEqual([12_592, 30, 300, null, null, null]);
    expect(diaEmBrasilia("2026-12-04T02:30:00.000Z")).toBe("2026-12-03");
    expect(diaEmBrasilia("2026-12-03T10:15:30.000-04:00")).toBe("2026-12-03");
    expect(diaEmBrasilia("ontem")).toBeNull();
    expect(falhaDoStatus(401, "canal")).toEqual({ tipo: "falha", motivo: "canal_sem_autorizacao", repetir: false, reautorizar: true });
    expect(falhaDoStatus(429, "canal")).toMatchObject({ repetir: true });
    expect(falhaDoStatus(503, "canal")).toMatchObject({ motivo: "canal_indisponivel", repetir: true });
    expect(falhaDoStatus(404, "canal")).toEqual({ tipo: "falha", motivo: "canal_recusou", repetir: false });
  });
});
