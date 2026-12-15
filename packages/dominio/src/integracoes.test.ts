// A central de integrações do Dono (INTEG-CENTRAL; ADR-026): a lista vem da matriz das APIs e as regras da situação.
import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import {
  ambienteDaChaveDaAsaas, conferirIntegracao, CONTROLES_FORA_DA_CENTRAL, ehEmailDosAvisosDaAsaas, ehNomeDaCentral, ehTipoDaChaveDaNogle, FORA_DA_CENTRAL,
  INTEGRACOES_DA_MATRIZ, juntarCentral, montarCentral, nomesDaCentral, TIPOS_DA_CHAVE_DA_NOGLE, type ChaveGravada, type ItemDaCentral, type RelatoDaIntegracao,
  type RelatoDoWorker,
} from "./integracoes";

type Api = { id: string; variaveis: string[]; quem_fornece: string };
const matriz = JSON.parse(readFileSync(new URL("../../../docs/integracoes/MATRIZ_DAS_APIS.json", import.meta.url), "utf8")) as { apis: Api[] };
const exemplo = readFileSync(new URL("../../../.env.example", import.meta.url), "utf8");

describe("a lista da central vem da matriz das APIs", () => {
  it("toda integração da matriz com variáveis está na central ou fora dela com o motivo; nenhuma sobra", () => {
    const comVariaveis = matriz.apis.filter((a) => a.variaveis.length > 0);
    for (const api of comVariaveis) {
      const item = INTEGRACOES_DA_MATRIZ.find((i) => i.id === api.id);
      if (api.id in FORA_DA_CENTRAL) {
        expect(item, api.id).toBeUndefined();
        continue;
      }
      expect(item, `${api.id}: na matriz com variáveis, fora da central e sem motivo`).toBeDefined();
      const controles = CONTROLES_FORA_DA_CENTRAL[api.id] ?? [];
      expect(item?.variaveis, api.id).toEqual(api.variaveis.filter((n) => !controles.includes(n)));
      expect(item?.quemFornece, api.id).toBe(api.quem_fornece);
    }
    const ids = new Set(comVariaveis.map((a) => a.id));
    expect(INTEGRACOES_DA_MATRIZ.map((i) => i.id).filter((id) => !ids.has(id))).toEqual([]);
    expect(Object.keys(FORA_DA_CENTRAL).filter((id) => !ids.has(id))).toEqual([]);
    for (const [id, controles] of Object.entries(CONTROLES_FORA_DA_CENTRAL)) {
      expect(controles.filter((n) => !matriz.apis.find((a) => a.id === id)?.variaveis.includes(n)), id).toEqual([]);
    }
  });

  it("os nomes são do .env.example, no formato da central e sem infraestrutura; a documentação é https (ou ainda não existe)", () => {
    for (const item of INTEGRACOES_DA_MATRIZ) {
      for (const nome of item.variaveis) {
        expect(ehNomeDaCentral(nome), nome).toBe(true);
        expect(exemplo, nome).toMatch(new RegExp(`^${nome}=`, "m"));
      }
      expect(item.opcionais.filter((n) => !item.variaveis.includes(n)), item.id).toEqual([]);
      expect(item.documentacao === "" || item.documentacao.startsWith("https://"), item.id).toBe(true);
    }
    expect(INTEGRACOES_DA_MATRIZ.filter((i) => i.documentacao === "").map((i) => i.id)).toEqual(["fiscal"]);
    expect(nomesDaCentral(INTEGRACOES_DA_MATRIZ)).toHaveLength(new Set(INTEGRACOES_DA_MATRIZ.flatMap((i) => i.variaveis)).size);
  });

  it("a infraestrutura nunca entra: o worker precisa dela antes de abrir o cofre", () => {
    for (const nome of ["SUPABASE_SECRET_KEY", "NEXT_PUBLIC_SUPABASE_URL", "ORA_ORGANIZACAO_ID", "DATABASE_URL", "APP_ENCRYPTION_KEY", "WEB_PUSH_PRIVATE_KEY", "CRON_SECRET", "PGPASSWORD"]) {
      expect(ehNomeDaCentral(nome), nome).toBe(false);
    }
    for (const nome of ["ab", "nogle_access_key", "1ABC", "COM ESPACO", 42, null]) expect(ehNomeDaCentral(nome)).toBe(false);
  });
});

describe("o descricao.ts de cada integração entra na central", () => {
  const picpay = { id: "picpay", nome: "PicPay", variaveis: ["PICPAY_CLIENT_ID", "PICPAY_CLIENT_SECRET"], documentacao: "https://exemplo.invalid/docs" };
  it("o de mesmo id substitui o da matriz; o novo entra no fim", () => {
    const whatsapp = { id: "whatsapp", nome: "WhatsApp (descrição)", variaveis: ["WHATSAPP_ACCESS_TOKEN"], documentacao: "https://exemplo.invalid/w" };
    const central = juntarCentral([whatsapp, picpay]);
    expect(central.map((i) => i.id)).toEqual([...INTEGRACOES_DA_MATRIZ.map((i) => i.id), "picpay"]);
    expect(central.find((i) => i.id === "whatsapp")).toEqual({ ...whatsapp, opcionais: [], quemFornece: "O proprietário, no Meta for Developers", origem: "descricao" });
    expect(central.at(-1)).toMatchObject({ id: "picpay", origem: "descricao", quemFornece: "" });
  });

  it("descrição com id fora do formato ou com nome de infraestrutura é erro de programação", () => {
    expect(() => juntarCentral([{ ...picpay, id: "PicPay" }])).toThrow(/fora do formato/);
    expect(() => juntarCentral([{ ...picpay, variaveis: ["SUPABASE_SECRET_KEY"] }])).toThrow(/fora do formato/);
  });
});

const NOGLE = INTEGRACOES_DA_MATRIZ.find((i) => i.id === "nogle") as ItemDaCentral;
const ASAAS = INTEGRACOES_DA_MATRIZ.find((i) => i.id === "pagamento_online") as ItemDaCentral;
const leitor = (valores: Record<string, string>) => (nome: string) => valores[nome] ?? "";

describe("a conferência do worker (sem chamar o provedor)", () => {
  it("falta obrigatória: não liga e não é erro; a opcional não conta", () => {
    expect(conferirIntegracao(NOGLE, leitor({ NOGLE_API_BASE_URL: "https://x.invalid" }))).toEqual({ id: "nogle", ligada: false, presentes: ["NOGLE_API_BASE_URL"], erro: null });
    const tudo = { NOGLE_API_BASE_URL: "https://x.invalid", NOGLE_AUTH_KEY_TYPE: "marca", NOGLE_ACCESS_KEY: "k" };
    expect(conferirIntegracao(NOGLE, leitor(tudo))).toEqual({ id: "nogle", ligada: true, presentes: Object.keys(tudo), erro: null });
  });

  it("tudo presente e a regra da integração recusa: erro de formato; valor só com espaços conta como vazio", () => {
    const tudo = { ASAAS_API_KEY: "k", ASAAS_EMAIL_DOS_AVISOS: "   " };
    expect(conferirIntegracao(ASAAS, leitor(tudo), () => false)).toMatchObject({ ligada: false, erro: null, presentes: ["ASAAS_API_KEY"] });
    expect(conferirIntegracao(ASAAS, leitor({ ...tudo, ASAAS_EMAIL_DOS_AVISOS: "a@b.invalid" }), () => false)).toMatchObject({ ligada: false, erro: "formato" });
    expect(conferirIntegracao(ASAAS, leitor({ ...tudo, ASAAS_EMAIL_DOS_AVISOS: "a@b.invalid" }), () => true)).toMatchObject({ ligada: true, erro: null });
  });
});

describe("a situação de cada cartão", () => {
  const chave = (nome: string, gravada_em = "2026-12-03T12:00:00.000Z"): ChaveGravada => ({ nome, final: "abcd", gravada_em, gravada_por: "Dono" });
  const umCartao = (chaves: ChaveGravada[], relato: RelatoDoWorker | null = null) => montarCentral([ASAAS], chaves, relato)[0];

  it("sem chave e sem relato: aguardando chave, com os nomes que faltam", () => {
    expect(umCartao([])).toMatchObject({ situacao: "aguardando_chave", faltando: ["ASAAS_API_KEY", "ASAAS_EMAIL_DOS_AVISOS"], erro: null, conferidaEm: null, aConferir: false });
  });

  it("tudo no cofre: ligada, a conferir pelo worker; o cartão mostra o final e a data, nunca valor", () => {
    const c = umCartao([chave("ASAAS_API_KEY"), chave("ASAAS_EMAIL_DOS_AVISOS")]);
    expect(c).toMatchObject({ situacao: "ligada", faltando: [], aConferir: true });
    expect(c?.variaveis[0]).toEqual({ nome: "ASAAS_API_KEY", opcional: false, noCofre: chave("ASAAS_API_KEY"), noServidor: false });
  });

  it("o que só está no servidor conta pelo relato do worker", () => {
    const relato = { relatado_em: "2026-12-03T13:00:00.000Z", integracoes: [{ id: "pagamento_online", ligada: true, presentes: ["ASAAS_EMAIL_DOS_AVISOS"], erro: null }] };
    expect(umCartao([chave("ASAAS_API_KEY")], relato)).toMatchObject({ situacao: "ligada", faltando: [], conferidaEm: "2026-12-03T13:00:00.000Z", aConferir: false });
    expect(umCartao([], relato)).toMatchObject({ situacao: "aguardando_chave", faltando: ["ASAAS_API_KEY"] });
  });

  it("o worker conferiu depois da última chave e recusou: com erro; colou de novo depois: ligada, a conferir", () => {
    const recusa: RelatoDaIntegracao = { id: "pagamento_online", ligada: false, presentes: ["ASAAS_API_KEY", "ASAAS_EMAIL_DOS_AVISOS"], erro: "formato" };
    const relato: RelatoDoWorker = { relatado_em: "2026-12-03T13:00:00.000Z", integracoes: [recusa] };
    expect(umCartao([chave("ASAAS_API_KEY")], relato)).toMatchObject({ situacao: "com_erro", erro: "formato", aConferir: false });
    expect(umCartao([chave("ASAAS_API_KEY", "2026-12-03T14:00:00.000Z")], relato)).toMatchObject({ situacao: "ligada", erro: null, aConferir: true });
    const semCodigo: RelatoDoWorker = { ...relato, integracoes: [{ ...recusa, erro: null }] };
    expect(umCartao([chave("ASAAS_API_KEY")], semCodigo)).toMatchObject({ situacao: "com_erro", erro: "nao_liga" });
  });

  it("a chave secundária da Nogle é opcional (com a chave do tipo marca ela não é usada)", () => {
    const [c] = montarCentral([NOGLE], [chave("NOGLE_API_BASE_URL"), chave("NOGLE_AUTH_KEY_TYPE"), chave("NOGLE_ACCESS_KEY")], null);
    expect(c).toMatchObject({ situacao: "ligada", faltando: [] });
    expect(c?.variaveis.find((v) => v.nome === "NOGLE_SECONDARY_KEY")).toMatchObject({ opcional: true, noCofre: null });
  });

  it("o tipo da chave da Nogle (15/12/2026): só marca, franquia ou pdv, exatos e em minúsculas; a escolha começa pelo da Ora", () => {
    expect(TIPOS_DA_CHAVE_DA_NOGLE).toEqual(["marca", "franquia", "pdv"]);
    for (const bom of TIPOS_DA_CHAVE_DA_NOGLE) expect(ehTipoDaChaveDaNogle(bom), bom).toBe(true);
    const ruins: unknown[] = ["Marca", "MARCA", " marca", "marca ", "marca/MVNO", "mvno", "PDV", "", `chave-colada-no-campo-errado-${"0".repeat(24)}`, null, undefined, 1];
    for (const ruim of ruins) expect(ehTipoDaChaveDaNogle(ruim), JSON.stringify(ruim)).toBe(false);
  });
});

describe("a Asaas: o ambiente sai do começo da chave (14/12/2026)", () => {
  const resto = "0".repeat(24);

  it("$aact_prod_ é a produção e $aact_hmlg_ o sandbox; outro começo, curta ou com espaço fica sem ambiente (nunca produção)", () => {
    expect(ambienteDaChaveDaAsaas(`$aact_prod_${resto}`)).toBe("producao");
    expect(ambienteDaChaveDaAsaas(`$aact_hmlg_${resto}`)).toBe("sandbox");
    const ruins = [`aact_prod_${resto}`, `$aact_${resto}`, `$aact_teste_${resto}`, `$AACT_PROD_${resto}`, "$aact_prod_curta",
      `$aact_prod_${resto.slice(12)} ${resto.slice(12)}`, `"$aact_prod_${resto}"`, ""];
    for (const ruim of ruins) expect(ambienteDaChaveDaAsaas(ruim), ruim).toBeNull();
  });

  it("o e-mail dos avisos: com @, o domínio e o final de 2 a 20 caracteres, sem espaço", () => {
    for (const bom of ["avisos@exemplo.com.br", "a@b.co"]) expect(ehEmailDosAvisosDaAsaas(bom), bom).toBe(true);
    for (const ruim of ["avisos@exemplocom", "sem-arroba", "a@b.c", "a b@exemplo.com", "dois@@exemplo.com", ""]) expect(ehEmailDosAvisosDaAsaas(ruim), ruim).toBe(false);
  });

  it("o cartão pede só a chave e o e-mail; um ASAAS_AMBIENTE antigo, no cofre ou no relato, não conta", () => {
    expect(ASAAS.variaveis).toEqual(["ASAAS_API_KEY", "ASAAS_EMAIL_DOS_AVISOS"]);
    expect(nomesDaCentral(INTEGRACOES_DA_MATRIZ)).not.toContain("ASAAS_AMBIENTE");
    const antigo: ChaveGravada = { nome: "ASAAS_AMBIENTE", final: "abcd", gravada_em: "2026-12-03T12:00:00.000Z", gravada_por: "Dono" };
    const relato: RelatoDoWorker = { relatado_em: "2026-12-03T13:00:00.000Z", integracoes: [{ id: "pagamento_online", ligada: false, presentes: ["ASAAS_AMBIENTE"], erro: null }] };
    const [c] = montarCentral([ASAAS], [antigo], relato);
    expect(c?.variaveis.map((v) => v.nome)).toEqual(["ASAAS_API_KEY", "ASAAS_EMAIL_DOS_AVISOS"]);
    expect(c).toMatchObject({ situacao: "aguardando_chave", faltando: ["ASAAS_API_KEY", "ASAAS_EMAIL_DOS_AVISOS"] });
  });
});
