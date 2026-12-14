// As regras das integrações que já têm worker, na conferência da central (INTEG-CENTRAL; ADR-026), e a entrada dos
// descricao.ts na junção. Valores FICTÍCIOS; nenhum provedor é chamado.
import { conferirIntegracao, INTEGRACOES_DA_MATRIZ } from "@ora5g/dominio/integracoes";
import { describe, expect, it } from "vitest";

import { descricao as ga4 } from "@ora5g/dominio/integracoes/google-ga4/descricao";
import { descricao as metaConversoes } from "@ora5g/dominio/integracoes/meta-conversoes/descricao";
import { descricao as devolucao, estaLigada as devolucaoLigada } from "../devolucao/descricao.ts";
import { descricao as ia } from "../ia/descricao.ts";
import { descricao as mercadoLivre } from "../marketplaces/mercado-livre/descricao.ts";
import { descricao as shopee } from "../marketplaces/shopee/descricao.ts";
import { descricao as tiktokShop } from "../marketplaces/tiktok-shop/descricao.ts";
import { descricao as picpay } from "../pagamentos/picpay/descricao.ts";
import { descricao as whatsapp } from "../whatsapp/descricao.ts";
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

  it("Asaas: a chave (o ambiente sai do começo dela, 14/12) e o e-mail dos avisos; a infraestrutura não entra na conta", () => {
    const asaas = { ASAAS_API_KEY: CHAVE_DE_TESTE, ASAAS_EMAIL_DOS_AVISOS: "avisos@exemplo.invalid" };
    expect(conferir("pagamento_online", asaas)).toMatchObject({ ligada: true, erro: null });
    expect(conferir("pagamento_online", { ...asaas, ASAAS_API_KEY: `$aact_prod_${"0".repeat(24)}` })).toMatchObject({ ligada: true, erro: null });
    expect(conferir("pagamento_online", { ...asaas, ASAAS_API_KEY: `chave-sem-o-comeco-${"0".repeat(24)}` })).toMatchObject({ ligada: false, erro: "formato" });
    // Um ASAAS_AMBIENTE antigo no servidor não conta mais (nem entra nos presentes): a chave decide.
    expect(conferir("pagamento_online", { ...asaas, ASAAS_AMBIENTE: "producao" })).toMatchObject({ ligada: true, erro: null, presentes: ["ASAAS_API_KEY", "ASAAS_EMAIL_DOS_AVISOS"] });
    expect(conferir("pagamento_online", { ...asaas, ASAAS_EMAIL_DOS_AVISOS: "sem-arroba" })).toMatchObject({ ligada: false, erro: "formato" });
  });

  it("as outras da matriz ligam com tudo presente; as do lote 3 seguem a regra do descricao.ts delas (o formato)", () => {
    const tudo = (id: string) => Object.fromEntries((INTEGRACOES_DA_MATRIZ.find((i) => i.id === id)?.variaveis ?? []).map((n) => [n, "x"]));
    expect(conferir("meta_ads", tudo("meta_ads"))).toMatchObject({ ligada: true, erro: null });
    expect(conferir("meta_ads", {})).toMatchObject({ ligada: false, erro: null, presentes: [] });
    for (const id of ["google_ga4", "meta_conversoes", "picpay_online", "whatsapp", "mercadolivre", "shopee", "tiktokshop", "ia"]) {
      expect(conferir(id, tudo(id)), id).toMatchObject({ ligada: false, erro: "formato" });
      expect(conferir(id, {}), id).toMatchObject({ ligada: false, erro: null, presentes: [] });
    }
    // A IA (ADR-031): a chave da Anthropic no formato liga; com aspas ou curta demais, erro de formato.
    expect(conferir("ia", { ANTHROPIC_API_KEY: `chave-ficticia-do-teste-${"0".repeat(24)}` })).toMatchObject({ ligada: true, erro: null });
    expect(conferir("ia", { ANTHROPIC_API_KEY: `chave"ficticia-${"0".repeat(24)}` })).toMatchObject({ ligada: false, erro: "formato" });
  });
});

describe("os descricao.ts entram na junção", () => {
  it("cada integração do lote 3 (e a IA) pede na central só o que o descricao.ts dela lê (o resto, opcional)", () => {
    const pares = { google_ga4: ga4, meta_conversoes: metaConversoes, picpay_online: picpay, whatsapp, mercadolivre: mercadoLivre, shopee, tiktokshop: tiktokShop, ia };
    for (const [id, d] of Object.entries(pares)) {
      const item = INTEGRACOES_DA_MATRIZ.find((i) => i.id === id);
      expect(item?.variaveis.filter((n) => !item.opcionais.includes(n)).sort(), id).toEqual([...d.variaveis].sort());
    }
  });

  it("a devolução pelo site (lote 4) não tem cartão: lê as chaves do cartão da Asaas e liga junto com ele", () => {
    const asaas = INTEGRACOES_DA_MATRIZ.find((i) => i.id === "pagamento_online");
    expect(devolucao.variaveis.filter((n) => !asaas?.variaveis.includes(n))).toEqual([]);
    const chaves = { ASAAS_API_KEY: CHAVE_DE_TESTE, ASAAS_EMAIL_DOS_AVISOS: "avisos@exemplo.invalid" };
    expect(conferir("pagamento_online", chaves)).toMatchObject({ ligada: true, erro: null });
    expect(devolucaoLigada(leitor(chaves))).toBe(true);
    expect(devolucaoLigada(leitor({ ...chaves, ASAAS_API_KEY: `chave-sem-o-comeco-${"0".repeat(24)}` }))).toBe(false);
    expect(integracoesDoWorker().map((i) => i.item.id)).not.toContain(devolucao.id);
  });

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
