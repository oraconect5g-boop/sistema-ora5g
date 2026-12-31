// A central de integrações do Dono no site (INTEG-CENTRAL; ADR-026): a lista, a leitura estrita da resposta do banco, a
// conferência da chave colada e as mensagens. Sem banco nem rede; valores FICTÍCIOS.
import { INTEGRACOES_DA_MATRIZ } from "@ora5g/dominio/integracoes";
import { describe, expect, it } from "vitest";

import { RespostaInesperada } from "../financeiro/painel";
import {
  CENTRAL, DESCRICOES_DA_JUNCAO, ERROS_DA_CENTRAL, NOMES_DA_CENTRAL, TAMANHO_MAXIMO, erroAoGravar, erroDoWorker, idDaCentral, lerCentral, momento,
  outrasQueUsam, situacaoDaNogle, ultimaLeituraDaNogle, validarChave,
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

  it("Nogle (15/12): o tipo da chave só marca, franquia ou pdv, exatos; o resto volta com o erro do tipo, sem ir ao banco", () => {
    for (const bom of ["marca", "franquia", "pdv", " marca "]) {
      expect(validarChave("NOGLE_AUTH_KEY_TYPE", bom), bom).toEqual({ ok: true, nome: "NOGLE_AUTH_KEY_TYPE", valor: bom.trim() });
    }
    for (const ruim of ["Marca", "MARCA", "marca/MVNO", "mvno", "PDV", `chave-colada-no-campo-errado-${"0".repeat(24)}`]) {
      expect(validarChave("NOGLE_AUTH_KEY_TYPE", ruim), ruim).toEqual({ ok: false, erro: "tipo", nome: "NOGLE_AUTH_KEY_TYPE" });
    }
    expect(ERROS_DA_CENTRAL.tipo).toBe("O tipo da chave da Nogle é marca, franquia ou pdv. Escolha na lista: o da Ora é marca.");
    // A chave de acesso e a secundária seguem livres (só as regras de sempre).
    expect(validarChave("NOGLE_SECONDARY_KEY", "Marca").ok).toBe(true);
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

describe("a Nogle funcionando (15/12): a última leitura do estoque, sem segredo", () => {
  // 22:47 em Brasília (01:47 UTC do dia 16): a hora do último "desligado" lido no log de 15/12.
  const NOITE = new Date("2026-12-16T01:47:00Z");

  it("a resposta da consulta: a linha mais nova, nenhuma ainda, ou nulo (erro ou forma inesperada não derrubam a central)", () => {
    expect(ultimaLeituraDaNogle({ data: [{ lida_em: "2026-12-15T20:00:00+00:00", falhas: 0 }], error: null })).toEqual({ lida_em: "2026-12-15T20:00:00+00:00", falhas: 0 });
    expect(ultimaLeituraDaNogle({ data: [], error: null })).toEqual({ lida_em: null, falhas: 0 });
    const ruins = [
      { data: null, error: { code: "57014" } }, { data: null, error: "falha" }, { data: {}, error: null }, { data: ["texto"], error: null },
      { data: [{ lida_em: "ontem", falhas: 0 }], error: null }, { data: [{ lida_em: "2026-12-15T20:00:00Z", falhas: "2" }], error: null },
      { data: [{ lida_em: "2026-12-15T20:00:00Z", falhas: -1 }], error: null }, { data: [{ lida_em: null, falhas: 0 }], error: null },
    ];
    for (const ruim of ruins) expect(ultimaLeituraDaNogle(ruim), JSON.stringify(ruim)).toBeNull();
  });

  it("em dia, atrasada (às 22:47, a das 17:00 já não conta), sem leitura e sem resposta do banco", () => {
    expect(situacaoDaNogle({ lida_em: "2026-12-16T01:00:00Z", falhas: 0 }, NOITE, []))
      .toEqual({ tom: "sucesso", titulo: "Nogle respondendo", texto: "Última leitura do estoque às 22:00." });
    expect(situacaoDaNogle({ lida_em: "2026-12-15T20:00:00Z", falhas: 0 }, NOITE, [])).toEqual({
      tom: "aviso", titulo: "Leitura do estoque atrasada",
      texto: "A última leitura do estoque da Nogle foi às 17:00; não há leitura posterior comprovada. A rotina pode estar pausada; confira antes de trocar a chave de acesso.",
    });
    expect(situacaoDaNogle({ lida_em: null, falhas: 0 }, NOITE, [])).toEqual({ tom: "aviso", titulo: "Sem leitura do estoque", texto: "O servidor ainda não fez a leitura do estoque da Nogle." });
    expect(situacaoDaNogle(null, NOITE, [])).toEqual({ tom: "neutro", titulo: "Situação da Nogle", texto: "Não deu para ler a situação da Nogle agora." });
  });

  it("a leitura de outro dia leva a data; as partes que não responderam entram no texto", () => {
    // 06:30 do dia 16: a das 22:00 do dia 15 ainda vale (a última da noite).
    const cedo = new Date("2026-12-16T09:30:00Z");
    expect(situacaoDaNogle({ lida_em: "2026-12-16T01:00:00Z", falhas: 2 }, cedo, []))
      .toEqual({ tom: "aviso", titulo: "Leitura do estoque com falhas", texto: "Última leitura do estoque em 15/12 às 22:00. Na última leitura, 2 partes não responderam. O estoque pode estar incompleto. Isso não prova chave errada; não troque a chave de acesso só por este aviso." });
    expect(situacaoDaNogle({ lida_em: "2026-12-14T20:00:00Z", falhas: 1 }, cedo, []).texto)
      .toBe("A última leitura do estoque da Nogle foi em 14/12 às 17:00; não há leitura posterior comprovada. A rotina pode estar pausada; confira antes de trocar a chave de acesso. Na última leitura, 1 parte não respondeu.");
  });

  it("revisão (15/12): a chave gravada depois da última leitura espera a leitura seguinte, sem \"respondendo\" nem \"confira o tipo\"", () => {
    const gravada = (nome: string, gravadaEm: string) => ({ nome, final: null, gravada_em: gravadaEm, gravada_por: "Dono de teste" });
    // A colagem errada: a última leitura às 22:01 e a chave de acesso colada às 23:00. Às 23:05, a leitura das 22:01 ainda
    // estaria em dia pela regra da noite, mas foi feita com a chave de antes.
    const dasDez = { lida_em: "2026-12-16T01:01:00Z", falhas: 0 };
    const acesso = [gravada("NOGLE_ACCESS_KEY", "2026-12-16T02:00:00Z")];
    expect(situacaoDaNogle(dasDez, new Date("2026-12-16T02:05:00Z"), [])).toMatchObject({ titulo: "Nogle respondendo" });
    expect(situacaoDaNogle(dasDez, new Date("2026-12-16T02:05:00Z"), acesso)).toEqual({
      tom: "info", titulo: "Esperando a próxima leitura",
      texto: "A chave NOGLE_ACCESS_KEY foi gravada às 23:00, depois da última leitura do estoque (às 22:01). Uma nova leitura autorizada poderá confirmar se a Nogle responde; a fila pode estar pausada.",
    });
    // Às 7:14 a das 7:00 ainda pode chegar (a folga de 15 minutos); às 7:16 sem leitura nova, a chave nova também não leu.
    expect(situacaoDaNogle(dasDez, new Date("2026-12-16T10:14:00Z"), acesso)).toMatchObject({ titulo: "Esperando a próxima leitura" });
    expect(situacaoDaNogle(dasDez, new Date("2026-12-16T10:16:00Z"), acesso)).toMatchObject({ titulo: "Leitura do estoque atrasada" });

    // O conserto: a última leitura às 17:00 e o tipo gravado às 22:30; às 22:31 o cartão espera a das 7:00, sem mandar
    // conferir o tipo (a chave de acesso, gravada antes, não conta; as partes da leitura antiga também não).
    const dasCinco = { lida_em: "2026-12-15T20:00:00Z", falhas: 1 };
    const tipo = [gravada("NOGLE_ACCESS_KEY", "2026-12-03T20:33:49Z"), gravada("NOGLE_AUTH_KEY_TYPE", "2026-12-16T01:30:00Z")];
    expect(situacaoDaNogle(dasCinco, new Date("2026-12-16T01:31:00Z"), tipo)).toEqual({
      tom: "info", titulo: "Esperando a próxima leitura",
      texto: "O tipo da chave foi gravado às 22:30, depois da última leitura do estoque (às 17:00). Uma nova leitura autorizada poderá confirmar se a Nogle responde; a fila pode estar pausada.",
    });
    // De dia: o tipo gravado às 10:05, com a última leitura na véspera; espera a das 10:30 até as 10:45.
    const deDia = [gravada("NOGLE_AUTH_KEY_TYPE", "2026-12-16T13:05:00Z")];
    expect(situacaoDaNogle(dasCinco, new Date("2026-12-16T13:06:00Z"), deDia).texto)
      .toBe("O tipo da chave foi gravado às 10:05, depois da última leitura do estoque (em 15/12 às 17:00). Uma nova leitura autorizada poderá confirmar se a Nogle responde; a fila pode estar pausada.");
    expect(situacaoDaNogle(dasCinco, new Date("2026-12-16T13:45:00Z"), deDia)).toMatchObject({ titulo: "Esperando a próxima leitura" });
    expect(situacaoDaNogle(dasCinco, new Date("2026-12-16T13:46:00Z"), deDia)).toMatchObject({ titulo: "Leitura do estoque atrasada" });
    // A leitura feita depois da chave volta às regras de sempre; a chave de outra integração não conta.
    expect(situacaoDaNogle({ lida_em: "2026-12-16T13:30:00Z", falhas: 0 }, new Date("2026-12-16T13:46:00Z"), deDia)).toMatchObject({ titulo: "Nogle respondendo" });
    expect(situacaoDaNogle(dasCinco, new Date("2026-12-16T01:31:00Z"), [gravada("ASAAS_API_KEY", "2026-12-16T01:30:00Z")]))
      .toMatchObject({ titulo: "Leitura do estoque atrasada" });
  });
});
