// O que o WhatsApp oficial precisa para ligar (WHATS-a; WHATS-b): os nomes vêm do .env.example; sem alguma chave, ou com
// ela fora do formato, fica desligado ("aguardando chave") e nada é lido. A descrição para a central usa a mesma regra.
// Valores FICTÍCIOS.
import { describe, expect, it } from "vitest";

import { configuracaoDoWhatsApp, oQueFaltaNaChaveDaMeta, oQueFaltaParaOWhatsApp, VARIAVEIS_DO_WHATSAPP } from "./configuracao.ts";
import descricaoPadrao, { descricao, estaLigada } from "./descricao.ts";

const ambiente = (valores: Record<string, string>) => (nome: string) => valores[nome] ?? "";
const CHAVES = {
  WHATSAPP_GRAPH_API_VERSION: "v23.0", WHATSAPP_BUSINESS_ACCOUNT_ID: "100000000000001", WHATSAPP_PHONE_NUMBER_ID: "109876543210",
  WHATSAPP_ACCESS_TOKEN: "EAAficticio0000000000000000000000", WHATSAPP_APP_SECRET: "segredo-do-app-ficticio-0123456789",
  WHATSAPP_WEBHOOK_VERIFY_TOKEN: "verificacao-ficticia-0123456789",
};
const BANCO = { NEXT_PUBLIC_SUPABASE_URL: "https://exemplo.supabase.invalid", SUPABASE_SECRET_KEY: "x" };

describe("o que falta para o WhatsApp oficial ligar", () => {
  it("sem nada, lista o banco e as seis chaves da Meta, na ordem do .env.example", () => {
    expect(oQueFaltaParaOWhatsApp(ambiente({}))).toEqual(["NEXT_PUBLIC_SUPABASE_URL", "SUPABASE_SECRET_KEY", ...VARIAVEIS_DO_WHATSAPP]);
    expect(VARIAVEIS_DO_WHATSAPP).toEqual([
      "WHATSAPP_GRAPH_API_VERSION", "WHATSAPP_BUSINESS_ACCOUNT_ID", "WHATSAPP_PHONE_NUMBER_ID", "WHATSAPP_ACCESS_TOKEN", "WHATSAPP_APP_SECRET",
      "WHATSAPP_WEBHOOK_VERIFY_TOKEN",
    ]);
    expect(configuracaoDoWhatsApp(ambiente(BANCO))).toBeNull();
  });

  it("com tudo, nada falta e a configuração sai lida (sem espaços nas pontas)", () => {
    const tudo = ambiente({ ...BANCO, ...CHAVES, WHATSAPP_ACCESS_TOKEN: `  ${CHAVES.WHATSAPP_ACCESS_TOKEN}  ` });
    expect(oQueFaltaParaOWhatsApp(tudo)).toEqual([]);
    expect(configuracaoDoWhatsApp(tudo)).toEqual({
      versao: "v23.0", contaId: "100000000000001", numeroId: "109876543210", token: CHAVES.WHATSAPP_ACCESS_TOKEN,
      segredoDoApp: CHAVES.WHATSAPP_APP_SECRET, tokenDaVerificacao: CHAVES.WHATSAPP_WEBHOOK_VERIFY_TOKEN,
    });
  });

  it("chave fora do formato conta como faltando: a versão, os ids numéricos e os segredos sem espaço", () => {
    for (const [nome, ruim] of [
      ["WHATSAPP_GRAPH_API_VERSION", "23.0"], ["WHATSAPP_GRAPH_API_VERSION", "latest"], ["WHATSAPP_BUSINESS_ACCOUNT_ID", "conta-1"],
      ["WHATSAPP_PHONE_NUMBER_ID", "+55 41 3000-0000"], ["WHATSAPP_ACCESS_TOKEN", "curto"], ["WHATSAPP_APP_SECRET", "com espaço no meio 0123"],
      ["WHATSAPP_WEBHOOK_VERIFY_TOKEN", "curto"],
    ] as const) {
      expect(oQueFaltaNaChaveDaMeta(ambiente({ ...CHAVES, [nome]: ruim })), `${nome}=${ruim}`).toEqual([nome]);
    }
    expect(oQueFaltaParaOWhatsApp(ambiente({ ...CHAVES, ...BANCO, NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:54321" }))).toEqual(["NEXT_PUBLIC_SUPABASE_URL"]);
  });
});

describe("a descrição para a central de integrações", () => {
  it("o id, o nome, as variáveis e a documentação oficial; ligada só com as seis chaves (o banco é do worker)", () => {
    expect(descricao).toEqual({
      id: "whatsapp", nome: "WhatsApp Business Platform (Cloud API)", variaveis: [...VARIAVEIS_DO_WHATSAPP],
      documentacao: "https://developers.facebook.com/docs/whatsapp/cloud-api",
    });
    expect(descricaoPadrao).toBe(descricao);
    expect(estaLigada(ambiente({}))).toBe(false);
    expect(estaLigada(ambiente(CHAVES))).toBe(true);
    expect(estaLigada(ambiente({ ...CHAVES, WHATSAPP_APP_SECRET: "" }))).toBe(false);
  });
});
