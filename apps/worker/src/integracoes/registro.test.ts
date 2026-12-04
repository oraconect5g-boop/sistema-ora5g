// As regras das integrações que já têm worker, na conferência da central (INTEG-CENTRAL; ADR-026), e a entrada dos
// descricao.ts na junção. Valores FICTÍCIOS; nenhum provedor é chamado.
import { conferirIntegracao, INTEGRACOES_DA_MATRIZ } from "@ora5g/dominio/integracoes";
import { describe, expect, it } from "vitest";

import { integracoesDoWorker } from "./registro.ts";

const leitor = (valores: Record<string, string>) => (nome: string) => valores[nome] ?? "";
const conferir = (id: string, valores: Record<string, string>, lista = integracoesDoWorker()) => {
  const i = lista.find((x) => x.item.id === id);
  if (!i) throw new Error(`sem ${id}`);
  return conferirIntegracao(i.item, leitor(valores), i.estaLigada);
};
const CHAVE_DE_TESTE = `$aact_hmlg_${"0".repeat(24)}`;

describe("as regras da Nogle e da Asaas (as mesmas dos executáveis delas)", () => {
  const nogle = { NOGLE_API_BASE_URL: "https://nogle.exemplo.invalid", NOGLE_ACCESS_KEY: "k" };
  it("Nogle: com a chave do tipo marca, sem a secundária, liga; franquia ou PDV pedem a secundária; tipo desconhecido é erro de formato", () => {
    expect(conferir("nogle", { ...nogle, NOGLE_AUTH_KEY_TYPE: "marca" })).toMatchObject({ ligada: true, erro: null });
    expect(conferir("nogle", { ...nogle, NOGLE_AUTH_KEY_TYPE: "franquia" })).toMatchObject({ ligada: false, erro: "formato" });
    expect(conferir("nogle", { ...nogle, NOGLE_AUTH_KEY_TYPE: "pdv", NOGLE_SECONDARY_KEY: "s" })).toMatchObject({ ligada: true, erro: null });
    expect(conferir("nogle", { ...nogle, NOGLE_AUTH_KEY_TYPE: "outro" })).toMatchObject({ ligada: false, erro: "formato" });
    expect(conferir("nogle", { NOGLE_AUTH_KEY_TYPE: "marca" })).toMatchObject({ ligada: false, erro: null });
  });

  it("Asaas: o ambiente, a chave do mesmo ambiente e o e-mail dos avisos; a infraestrutura não entra na conta", () => {
    const asaas = { ASAAS_AMBIENTE: "sandbox", ASAAS_API_KEY: CHAVE_DE_TESTE, ASAAS_EMAIL_DOS_AVISOS: "avisos@exemplo.invalid" };
    expect(conferir("pagamento_online", asaas)).toMatchObject({ ligada: true, erro: null });
    expect(conferir("pagamento_online", { ...asaas, ASAAS_AMBIENTE: "producao" })).toMatchObject({ ligada: false, erro: "formato" });
    expect(conferir("pagamento_online", { ...asaas, ASAAS_EMAIL_DOS_AVISOS: "sem-arroba" })).toMatchObject({ ligada: false, erro: "formato" });
  });

  it("as outras da matriz ligam com tudo presente; as do lote 3 seguem a regra do descricao.ts delas (o formato)", () => {
    const tudo = (id: string) => Object.fromEntries((INTEGRACOES_DA_MATRIZ.find((i) => i.id === id)?.variaveis ?? []).map((n) => [n, "x"]));
    expect(conferir("meta_ads", tudo("meta_ads"))).toMatchObject({ ligada: true, erro: null });
    expect(conferir("meta_ads", {})).toMatchObject({ ligada: false, erro: null, presentes: [] });
    for (const id of ["google_ga4", "meta_conversoes", "picpay_online", "whatsapp", "mercadolivre", "shopee", "tiktokshop"]) {
      expect(conferir(id, tudo(id)), id).toMatchObject({ ligada: false, erro: "formato" });
      expect(conferir(id, {}), id).toMatchObject({ ligada: false, erro: null, presentes: [] });
    }
  });
});

describe("os descricao.ts entram na junção", () => {
  it("o de mesmo id substitui o item e a regra da matriz; o novo entra com a regra dele", () => {
    const lista = integracoesDoWorker([
      { descricao: { id: "pagamento_online", nome: "Asaas (descrição)", variaveis: ["ASAAS_API_KEY"], documentacao: "https://exemplo.invalid" } },
      { descricao: { id: "picpay", nome: "PicPay", variaveis: ["PICPAY_CLIENT_ID"], documentacao: "https://exemplo.invalid" }, estaLigada: () => false },
    ]);
    expect(lista.map((i) => i.item.id)).toEqual([...INTEGRACOES_DA_MATRIZ.map((i) => i.id), "picpay"]);
    expect(conferir("pagamento_online", { ASAAS_API_KEY: "qualquer" }, lista)).toMatchObject({ ligada: true, erro: null });
    expect(conferir("picpay", { PICPAY_CLIENT_ID: "x" }, lista)).toMatchObject({ ligada: false, erro: "formato" });
  });
});
