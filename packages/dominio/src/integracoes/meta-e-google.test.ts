// As quatro integrações da Meta e do Google (lote INTEG-MG; ADR-026): cada uma com a descrição que a central lista e o
// único leitor das credenciais. Sem a variável (ou fora do formato), desligada e "aguardando chave", com os nomes do que
// falta e nunca os valores. Valores FICTÍCIOS.
import { describe, expect, it } from "vitest";

import * as ga4 from "./google-ga4/descricao";
import * as merchant from "./google-merchant/descricao";
import * as catalogo from "./meta-catalogo/descricao";
import * as conversoes from "./meta-conversoes/descricao";

const leitor = (valores: Record<string, string>) => (nome: string) => valores[nome];
const SENHA = "senha-de-mentira-com-mais-de-24-letras";

describe("a descrição de cada integração (a central lista; a junção registra)", () => {
  it("tem o id, o nome, as variáveis e a documentação oficial, e diz se está ligada", () => {
    for (const m of [conversoes, ga4, merchant, catalogo]) {
      expect(Object.keys(m.descricao).sort()).toEqual(["documentacao", "id", "nome", "variaveis"]);
      expect(m.descricao.id).toMatch(/^[a-z0-9-]+$/);
      expect(m.descricao.documentacao).toMatch(/^https:\/\/(developers\.facebook\.com|developers\.google\.com|support\.google\.com)\//);
      expect(m.descricao.variaveis.length).toBeGreaterThan(0);
      expect(m.estaLigada(leitor({}))).toBe(false);
    }
    expect(new Set([conversoes, ga4, merchant, catalogo].map((m) => m.descricao.id)).size).toBe(4);
  });
});

describe("Meta: API de conversões", () => {
  it("sem as variáveis, aguardando chave, com os nomes do que falta", () => {
    expect(conversoes.configuracao(leitor({}))).toEqual({ ligada: false, situacao: "aguardando chave", faltando: ["META_PIXEL_ID", "META_SYSTEM_USER_TOKEN"] });
    // O pixel fora do formato (só números) conta como faltando; o token sozinho não liga.
    expect(conversoes.configuracao(leitor({ META_PIXEL_ID: "pixel", META_SYSTEM_USER_TOKEN: "t".repeat(40) }))).toMatchObject({ ligada: false, faltando: ["META_PIXEL_ID"] });
  });

  it("com o pixel e o token, ligada; o código de teste é opcional", () => {
    const ler = leitor({ META_PIXEL_ID: " 123456789012345 ", META_SYSTEM_USER_TOKEN: "t".repeat(40) });
    expect(conversoes.configuracao(ler)).toEqual({ ligada: true, pixel: "123456789012345", token: "t".repeat(40), codigoDeTeste: null });
    expect(conversoes.estaLigada(ler)).toBe(true);
    expect(conversoes.configuracao(leitor({ META_PIXEL_ID: "123456789012345", META_SYSTEM_USER_TOKEN: "t".repeat(40), META_TEST_EVENT_CODE: "TEST4321" })))
      .toMatchObject({ codigoDeTeste: "TEST4321" });
  });

  it("o site só sabe se o pixel está configurado (o token fica no worker)", () => {
    expect(conversoes.medicaoNoSite(leitor({ META_PIXEL_ID: "123456789012345" }))).toBe(true);
    expect(conversoes.medicaoNoSite(leitor({ META_SYSTEM_USER_TOKEN: "t".repeat(40) }))).toBe(false);
  });
});

describe("Google Analytics 4", () => {
  it("o ID da métrica (G-...) e o segredo da API; sem eles, aguardando chave", () => {
    expect(ga4.configuracao(leitor({}))).toEqual({ ligada: false, situacao: "aguardando chave", faltando: ["GA4_MEASUREMENT_ID", "GA4_API_SECRET"] });
    expect(ga4.configuracao(leitor({ GA4_MEASUREMENT_ID: "UA-1234-1", GA4_API_SECRET: "segredo-ficticio" }))).toMatchObject({ ligada: false, faltando: ["GA4_MEASUREMENT_ID"] });
    expect(ga4.configuracao(leitor({ GA4_MEASUREMENT_ID: "G-ABC123XYZ", GA4_API_SECRET: "segredo-ficticio" }))).toEqual({ ligada: true, medicao: "G-ABC123XYZ", segredo: "segredo-ficticio" });
    expect(ga4.medicaoNoSite(leitor({ GA4_MEASUREMENT_ID: "G-ABC123XYZ" }))).toBe(true);
  });
});

describe("os feeds (Merchant Center e catálogo da Meta)", () => {
  it("a senha do feed liga; curta, com espaço ou com dois-pontos, não", () => {
    for (const [m, nome] of [[merchant, "GOOGLE_MERCHANT_SENHA_DO_FEED"], [catalogo, "META_CATALOGO_SENHA_DO_FEED"]] as const) {
      expect(m.configuracao(leitor({}))).toEqual({ ligada: false, situacao: "aguardando chave", faltando: [nome] });
      expect(m.configuracao(leitor({ [nome]: SENHA }))).toEqual({ ligada: true, senha: SENHA });
      for (const ruim of ["curta", "com espaço no meio de uma senha longa", "com:dois-pontos-numa-senha-bem-longa"]) {
        expect(m.estaLigada(leitor({ [nome]: ruim }))).toBe(false);
      }
    }
  });
});
