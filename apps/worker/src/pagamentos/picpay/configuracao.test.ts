// A PicPay, cobrança online (03/12/2026): as credenciais num lugar só, o "aguardando chave" e a descrição para a central.
// Valores FICTÍCIOS; os nomes são os de docs/integracoes/VARIAVEIS_DE_AMBIENTE.md.
import { describe, expect, it } from "vitest";

import { lerConfiguracaoDaPicPay, oQueFaltaParaAPicPay, VARIAVEIS_DA_PICPAY } from "./configuracao.ts";
import { descricao, estaLigada } from "./descricao.ts";

const ambiente = (valores: Record<string, string>) => (nome: string) => valores[nome] ?? "";
const COMPLETO = {
  PICPAY_AMBIENTE: "sandbox", PICPAY_CLIENT_ID: "client-id-ficticio-0001", PICPAY_CLIENT_SECRET: "SegredoFicticioDoTeste0001",
  PICPAY_WEBHOOK_SECRET: "a45c2dee-0000-4000-8000-00000000ffff",
};

describe("a configuração da PicPay", () => {
  it("sem nada: aguardando chave, com os quatro nomes (nunca os valores)", () => {
    expect(lerConfiguracaoDaPicPay(ambiente({}))).toEqual({ estado: "aguardando chave", faltam: [...VARIAVEIS_DA_PICPAY] });
    expect(estaLigada(ambiente({}))).toBe(false);
  });

  it("fora do formato conta como faltando: o ambiente que não é sandbox nem producao, o client_id com espaço, o segredo curto, o token do aviso curto", () => {
    const fora = { PICPAY_AMBIENTE: "homologacao", PICPAY_CLIENT_ID: "com espaço", PICPAY_CLIENT_SECRET: "curto", PICPAY_WEBHOOK_SECRET: "curto-demais" };
    expect(oQueFaltaParaAPicPay(ambiente(fora))).toEqual([...VARIAVEIS_DA_PICPAY]);
    expect(oQueFaltaParaAPicPay(ambiente({ ...COMPLETO, PICPAY_WEBHOOK_SECRET: "token com espaço que não vale de jeito nenhum 0000" }))).toEqual(["PICPAY_WEBHOOK_SECRET"]);
    expect(oQueFaltaParaAPicPay(ambiente({ ...COMPLETO, PICPAY_CLIENT_SECRET: "segredo-com-hifen-0000000" }))).toEqual(["PICPAY_CLIENT_SECRET"]);
  });

  it("completa: pronta, com o ambiente e as credenciais lidos pelo leitor (o process.env hoje; o cofre da central depois)", () => {
    const lidos: string[] = [];
    const ler = (nome: string) => { lidos.push(nome); return ambiente({ ...COMPLETO, PICPAY_AMBIENTE: " producao " })(nome); };
    expect(lerConfiguracaoDaPicPay(ler)).toEqual({ estado: "pronta", configuracao: {
      ambiente: "producao", clientId: COMPLETO.PICPAY_CLIENT_ID, clientSecret: COMPLETO.PICPAY_CLIENT_SECRET, tokenDoAviso: COMPLETO.PICPAY_WEBHOOK_SECRET } });
    expect([...new Set(lidos)].sort()).toEqual([...VARIAVEIS_DA_PICPAY].sort());
    expect(estaLigada(ambiente(COMPLETO))).toBe(true);
  });
});

describe("a descrição para a central de integrações", () => {
  it("o id, o nome, as variáveis e a documentação oficial; o registro central fica para a junção", () => {
    expect(descricao).toEqual({ id: "picpay", nome: expect.stringContaining("PicPay"), variaveis: [...VARIAVEIS_DA_PICPAY],
      documentacao: "https://developers-business.picpay.com/pix/docs/introduction" });
    expect(Object.keys(descricao).sort()).toEqual(["documentacao", "id", "nome", "variaveis"]);
  });
});
