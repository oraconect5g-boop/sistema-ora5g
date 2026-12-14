// A central de integrações do Dono no site (INTEG-CENTRAL; ADR-026): a lista, a leitura estrita da resposta do banco, a
// conferência da chave colada e as mensagens. Sem banco nem rede; valores FICTÍCIOS.
import { INTEGRACOES_DA_MATRIZ } from "@ora5g/dominio/integracoes";
import { describe, expect, it } from "vitest";

import { RespostaInesperada } from "../financeiro/painel";
import {
  CENTRAL, DESCRICOES_DA_JUNCAO, ERROS_DA_CENTRAL, NOMES_DA_CENTRAL, TAMANHO_MAXIMO, erroAoGravar, erroDoWorker, idDaCentral, lerCentral, momento,
  outrasQueUsam, validarChave,
} from "./central";

const CHAVE = { nome: "NOGLE_ACCESS_KEY", final: "9876", gravada_em: "2026-12-03T20:33:49.123+00:00", gravada_por: "Dono de teste" };
const RELATO = {
  relatado_em: "2026-12-03T20:40:00+00:00",
  integracoes: [{ id: "nogle", ligada: true, presentes: ["NOGLE_API_BASE_URL", "NOGLE_AUTH_KEY_TYPE", "NOGLE_ACCESS_KEY"], erro: null }],
};

describe("a lista da central", () => {
  it("antes da junção, é a matriz das APIs, na mesma ordem; a junção entra por DESCRICOES_DA_JUNCAO", () => {
    expect(DESCRICOES_DA_JUNCAO).toEqual([]);
    expect(CENTRAL.map((i) => i.id)).toEqual(INTEGRACOES_DA_MATRIZ.map((i) => i.id));
  });

  it("aceita colar só os nomes das integrações: nunca a infraestrutura nem os controles da Nogle", () => {
    for (const nome of ["NOGLE_ACCESS_KEY", "ASAAS_API_KEY", "WHATSAPP_ACCESS_TOKEN", "META_APP_SECRET", "FISCAL_API_TOKEN"]) expect(NOMES_DA_CENTRAL.has(nome), nome).toBe(true);
    for (const nome of ["SUPABASE_SECRET_KEY", "NEXT_PUBLIC_SUPABASE_URL", "ORA_ORGANIZACAO_ID", "DATABASE_URL", "WEB_PUSH_PRIVATE_KEY", "NOGLE_OPERACOES_HABILITADAS"]) {
      expect(NOMES_DA_CENTRAL.has(nome), nome).toBe(false);
    }
  });

  it("o cartão de volta é um da central; o token da Meta serve aos anúncios e à conversão (lote 3: o catálogo só tem a senha do feed)", () => {
    expect([idDaCentral("nogle"), idDaCentral("supabase"), idDaCentral(""), idDaCentral(null)]).toEqual(["nogle", null, null, null]);
    expect(outrasQueUsam("META_SYSTEM_USER_TOKEN", "meta_ads")).toEqual(["Meta: eventos de conversão (Conversions API)"]);
    expect(outrasQueUsam("META_APP_ID", "meta_ads")).toEqual([]);
    expect(outrasQueUsam("NOGLE_ACCESS_KEY", "nogle")).toEqual([]);
  });
});

describe("a chave colada, antes de ir ao banco", () => {
  it("tira os espaços das pontas e aceita até 8.192 caracteres", () => {
    expect(validarChave("NOGLE_ACCESS_KEY", "  chave-ficticia  ")).toEqual({ ok: true, nome: "NOGLE_ACCESS_KEY", valor: "chave-ficticia" });
    expect(validarChave("NOGLE_ACCESS_KEY", "x".repeat(TAMANHO_MAXIMO)).ok).toBe(true);
  });

  it("recusa o nome fora da central, a chave vazia, a longa demais e a com quebra de linha", () => {
    for (const nome of ["SUPABASE_SECRET_KEY", "NOGLE_OPERACOES_HABILITADAS", "nogle_access_key", "", null, 7]) {
      expect(validarChave(nome, "valor-ficticio")).toEqual({ ok: false, erro: "nome", nome: null });
    }
    expect(validarChave("ASAAS_API_KEY", "   ")).toEqual({ ok: false, erro: "vazia", nome: "ASAAS_API_KEY" });
    expect(validarChave("ASAAS_API_KEY", null)).toEqual({ ok: false, erro: "vazia", nome: "ASAAS_API_KEY" });
    expect(validarChave("ASAAS_API_KEY", "x".repeat(TAMANHO_MAXIMO + 1))).toEqual({ ok: false, erro: "longa", nome: "ASAAS_API_KEY" });
    for (const ruim of ["linha\num", "com\ttab", "com\u0000nulo", "com\u0085"]) expect(validarChave("ASAAS_API_KEY", ruim).ok, JSON.stringify(ruim)).toBe(false);
  });

  it("Asaas (14/12): a chave só com $aact_prod_ ou $aact_hmlg_ no começo; o e-mail dos avisos no formato do worker", () => {
    for (const boa of [`$aact_prod_${"0".repeat(24)}`, ` $aact_hmlg_${"0".repeat(24)} `]) {
      expect(validarChave("ASAAS_API_KEY", boa)).toEqual({ ok: true, nome: "ASAAS_API_KEY", valor: boa.trim() });
    }
    for (const ruim of [`aact_prod_${"0".repeat(24)}`, `$aact_teste_${"0".repeat(24)}`, "$aact_prod_curta", `$aact_hmlg_${"0".repeat(12)} ${"0".repeat(12)}`]) {
      expect(validarChave("ASAAS_API_KEY", ruim), ruim).toEqual({ ok: false, erro: "prefixo", nome: "ASAAS_API_KEY" });
    }
    expect(validarChave("ASAAS_EMAIL_DOS_AVISOS", " avisos@exemplo.com.br ")).toEqual({ ok: true, nome: "ASAAS_EMAIL_DOS_AVISOS", valor: "avisos@exemplo.com.br" });
    for (const ruim of ["avisos@exemplocom", "sem-arroba", "a@b.c", "dois@@exemplo.com"]) {
      expect(validarChave("ASAAS_EMAIL_DOS_AVISOS", ruim), ruim).toEqual({ ok: false, erro: "email", nome: "ASAAS_EMAIL_DOS_AVISOS" });
    }
    // As outras integrações não passam por essas regras.
    expect(validarChave("NOGLE_ACCESS_KEY", "chave-sem-o-comeco-da-asaas").ok).toBe(true);
  });

  it("o erro do banco vira a mensagem: sem permissão, valor recusado ou falha", () => {
    expect([erroAoGravar({ code: "42501" }), erroAoGravar({ code: "22023" }), erroAoGravar({ code: "57014" }), erroAoGravar(null)]).toEqual(["permissao", "valor", "falha", "falha"]);
    expect(ERROS_DA_CENTRAL.permissao).toBe("Só o Dono cola e troca as chaves das integrações.");
  });
});

describe("a leitura da resposta de public.integracoes_central", () => {
  it("lê as chaves (nome, final, quando, quem) e o relato do worker", () => {
    expect(lerCentral({ chaves: [CHAVE], relato: RELATO })).toEqual({ chaves: [CHAVE], relato: RELATO });
    expect(lerCentral({ chaves: [{ ...CHAVE, final: null, gravada_por: null }], relato: null })).toEqual({ chaves: [{ ...CHAVE, final: null, gravada_por: null }], relato: null });
  });

  it("forma inesperada é erro, nunca \"sem chave\"", () => {
    const ruins: unknown[] = [
      null, [], "{}", { relato: null }, { chaves: null, relato: null }, { chaves: [CHAVE] },
      { chaves: [{ ...CHAVE, nome: "SUPABASE_SECRET_KEY" }], relato: null },
      { chaves: [{ ...CHAVE, final: "abc" }], relato: null },
      { chaves: [{ ...CHAVE, gravada_em: "ontem" }], relato: null },
      { chaves: [], relato: "texto" },
      { chaves: [], relato: { ...RELATO, relatado_em: null } },
      { chaves: [], relato: { ...RELATO, integracoes: null } },
      { chaves: [], relato: { ...RELATO, integracoes: [{ ...RELATO.integracoes[0], ligada: "true" }] } },
      { chaves: [], relato: { ...RELATO, integracoes: [{ ...RELATO.integracoes[0], presentes: ["valor da chave"] }] } },
      { chaves: [], relato: { ...RELATO, integracoes: [{ ...RELATO.integracoes[0], erro: "Bearer abc123" }] } },
    ];
    for (const ruim of ruins) expect(() => lerCentral(ruim), JSON.stringify(ruim)).toThrow(RespostaInesperada);
  });
});

describe("as mensagens", () => {
  it("o código do worker vira o texto; código desconhecido, o genérico", () => {
    expect(erroDoWorker("formato")).toMatch(/fora do formato/);
    expect(erroDoWorker("outro")).toBe(erroDoWorker("nao_liga"));
    expect(erroDoWorker(null)).toBe(erroDoWorker("nao_liga"));
  });

  it("a data no fuso de São Paulo", () => {
    expect(momento("2026-12-03T20:33:49Z")).toBe("03/12/2026 17:33");
  });
});
