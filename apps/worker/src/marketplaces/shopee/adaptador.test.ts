// A Shopee sem contrato conferido (lote MKTPL-b): a mesma interface dos outros canais, tudo desligado com o motivo, nada
// chamado; e a configuração segue desligada mesmo com todas as variáveis.
import { describe, expect, it } from "vitest";

import { canalLigado, SHOPEE_SEM_CONTRATO } from "@ora5g/dominio/marketplaces";

import { OPERACOES } from "../adaptadores.ts";
import { criarAdaptadorDaShopee, OPERACOES_DA_SHOPEE } from "./adaptador.ts";
import { descricao, estaLigada } from "./descricao.ts";

describe("o adaptador da Shopee (MKTPL-b)", () => {
  it("toda operação diz o que falta e nada é chamado", async () => {
    for (const operacao of OPERACOES) expect(OPERACOES_DA_SHOPEE[operacao], operacao).toBe(SHOPEE_SEM_CONTRATO);
    const shopee = criarAdaptadorDaShopee();
    expect(await shopee.trocarCodigo({ codigo: "x", verificador: null, contaInformada: null })).toMatchObject({ tipo: "falha", motivo: "shopee_contrato_a_conferir" });
    expect(await shopee.renovar({ contaExterna: "x", renovacao: "y" })).toMatchObject({ tipo: "falha" });
    expect(shopee.pedidoDoAviso({ topico: "3", recurso: "x" })).toBeNull();
    expect(await shopee.sincronizarAnuncio({ contaExterna: "x", cifraDaLoja: null, acesso: "y" }, { idExterno: "1", variacaoExterna: null, precoCentavos: 1, quantidade: 1 }))
      .toMatchObject({ tipo: "recusado" });
  });

  it("com todas as variáveis, segue desligada (falta o contrato), e a descrição aponta a documentação oficial", () => {
    const tudo = (nome: string) => ({ SHOPEE_ENVIRONMENT: "sandbox", SHOPEE_PARTNER_ID: "100001", SHOPEE_PARTNER_KEY: "chave-ficticia-0003",
      SHOPEE_REDIRECT_URI: "https://ora5g.com.br/api/marketplaces/shopee/retorno" } as Record<string, string>)[nome] ?? "";
    expect(estaLigada(tudo)).toBe(false);
    expect(canalLigado("shopee", tudo)).toBe(false);
    expect(descricao).toEqual({ id: "shopee", nome: "Shopee", variaveis: ["SHOPEE_ENVIRONMENT", "SHOPEE_PARTNER_ID", "SHOPEE_PARTNER_KEY", "SHOPEE_REDIRECT_URI"],
      documentacao: "https://open.shopee.com/developer-guide" });
  });
});
