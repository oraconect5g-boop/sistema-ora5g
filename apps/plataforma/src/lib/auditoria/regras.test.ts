import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { acaoDeAlerta, nomeDaAcao, nomeDaOrigem, nomeDoAlvo, ORDEM_DOS_PERIODOS_DA_AUDITORIA, PERIODOS_DA_AUDITORIA } from "./regras";

// O que o banco grava, lido nas migrations: as tabelas com o gatilho de auditoria e as ações, os assuntos e as origens que as
// funções gravam à mão (aceite de 09/12: a tela mostrava "inventarios.criado", "cliente.ficha" e "aplicacao").
const RAIZ = join(new URL("../../../../..", import.meta.url).pathname);
const PASTA = join(RAIZ, "packages/banco/supabase/migrations");
const sql = readdirSync(PASTA).filter((n) => n.endsWith(".sql")).map((n) => readFileSync(join(PASTA, n), "utf8")).join("\n");
// Cada linha de valores de um insert na auditoria ("values (..), (..)" ou "select .. from"), coluna a coluna, com os textos entre
// aspas; os nomes de configuração (current_setting('...')) e de campo (->> '...') não contam.
function linhasGravadas(insert: string): Array<Record<string, string[]>> {
  const textos: string[] = [];
  const s = insert.replace(/(current_setting\(\s*|->>\s*)?'((?:[^']|'')*)'/g, (_m, antes: string | undefined, texto: string) =>
    antes ? `${antes}?` : `\u0001${textos.push(texto) - 1}\u0002`);
  const m = /^insert into public\.auditoria\s*\(([^)]*)\)\s*(values|select)([\s\S]*)$/i.exec(s);
  if (!m) return [];
  const colunas = (m[1] ?? "").split(",").map((c) => c.trim());
  const select = m[2]?.toLowerCase() === "select";
  const corpo = m[3] ?? "";
  const linhas: string[][] = [];
  let nivel = select ? 1 : 0;
  let valores: string[] = [];
  let atual = "";
  for (let i = 0; i < corpo.length; i++) {
    const c = corpo[i] ?? "";
    if (select && nivel === 1 && /^\sfrom\s/i.test(corpo.slice(i, i + 6))) break;
    if (c === "(" && nivel++ === 0) continue;
    if (c === ")" && --nivel === 0) { linhas.push([...valores, atual]); valores = []; atual = ""; continue; }
    if (c === "," && nivel === 1) { valores.push(atual); atual = ""; continue; }
    if (nivel >= 1) atual += c;
  }
  if (select) linhas.push([...valores, atual]);
  return linhas.map((v) => Object.fromEntries(colunas.map((c, i) => [c, [...(v[i] ?? "").matchAll(/\u0001(\d+)\u0002/g)].map((x) => textos[Number(x[1])] ?? "")])));
}
const gravadoAMao = { acao: new Set<string>(), alvo_tipo: new Set<string>(), origem: new Set<string>() };
for (const [insert] of sql.matchAll(/insert into public\.auditoria(?:'(?:[^']|'')*'|[^';])*;/gi)) {
  for (const linha of linhasGravadas(insert)) for (const coluna of ["acao", "alvo_tipo", "origem"] as const) for (const t of linha[coluna] ?? []) if (t) gravadoAMao[coluna].add(t);
}
for (const m of sql.matchAll(/privado\.cliente_registrar_acesso\('([^']+)'/g)) gravadoAMao.acao.add(m[1] ?? "");
// Também as tabelas do schema privado e os gatilhos com "when (...)" (revisão de 09/12: faltavam 5).
const auditadas = new Set([...sql.matchAll(/\bon\s+(?:\w+\.)?(\w+)\s+for each row\s+(?:when\s*\([^;]*?\)\s*)?execute (?:function|procedure) privado\.auditar_mudanca\(\)/gi)].map((m) => m[1] ?? ""));

describe("auditoria real: nomes legíveis", () => {
  it("assunto e operação do gatilho de auditoria", () => {
    expect(nomeDaAcao("vendas.criado")).toBe("Venda: criado");
    expect(nomeDaAcao("vinculos.encerrado")).toBe("Acesso: encerrado");
    expect(nomeDaAcao("perfis_usuario.bloqueado")).toBe("Pessoa: bloqueado");
  });

  it("ações especiais da sessão e do estoque", () => {
    expect(nomeDaAcao("sessao.unidade_negada")).toBe("Tentou entrar numa loja sem acesso");
    expect(nomeDaAcao("sessao.troca_vendedor_negada")).toContain("sem nova alocação");
    expect(acaoDeAlerta("sessao.troca_vendedor_negada")).toBe(true);
    expect(nomeDaAcao("estoque.item_conferido")).toBe("Conferiu um aparelho ou chip");
  });

  it("entrada de mercadoria, fornecedor e a reentrada de um aparelho ou chip (lote R1)", () => {
    expect(nomeDaAcao("entradas_estoque.criado")).toBe("Entrada de mercadoria: criado");
    expect(nomeDaAcao("entradas_estoque.alterado")).toBe("Entrada de mercadoria: alterado");
    expect(nomeDaAcao("fornecedores.alterado")).toBe("Fornecedor: alterado");
    expect(nomeDaAcao("estoque.item_reentrada")).toBe("Aparelho ou chip voltou ao estoque por reentrada");
  });

  it("cadastro patrimonial MDM não se apresenta como inscrição ou controle remoto", () => {
    expect(nomeDaAcao("mdm.ativo_registrado")).toBe("Registrou patrimônio corporativo para MDM (inscrição não verificada)");
    expect(nomeDoAlvo("mdm_ativo")).toBe("Patrimônio corporativo MDM");
    expect(nomeDaOrigem("mdm_registrar_ativo")).toBe("no cadastro patrimonial MDM");
  });

  it("código desconhecido aparece como veio; nome herdado de objeto não vira texto", () => {
    expect(nomeDaAcao("algo.novo")).toBe("algo.novo");
    expect(nomeDaAcao("constructor.criado")).toBe("constructor.criado");
    expect(nomeDaAcao("vendas.toString")).toBe("vendas.toString");
  });

  it("tentativas negadas e bloqueios ficam em destaque", () => {
    expect(acaoDeAlerta("sessao.fora_do_turno")).toBe(true);
    expect(acaoDeAlerta("perfis_usuario.bloqueado")).toBe(true);
    expect(acaoDeAlerta("vendas.criado")).toBe(false);
  });
});

// Aceite de 09/12: Object.keys punha "7 dias" e "30 dias" antes de "Hoje" nos botões da auditoria.
describe("ORDEM_DOS_PERIODOS_DA_AUDITORIA", () => {
  it("mostra Hoje, 7 dias e 30 dias, nesta ordem, sem esquecer nenhum período", () => {
    expect(ORDEM_DOS_PERIODOS_DA_AUDITORIA.map((p) => PERIODOS_DA_AUDITORIA[p].rotulo)).toEqual(["Hoje", "7 dias", "30 dias"]);
    expect([...ORDEM_DOS_PERIODOS_DA_AUDITORIA].sort()).toEqual(Object.keys(PERIODOS_DA_AUDITORIA).sort());
  });
});

describe("toda ação, assunto e origem que o banco grava tem nome em português (aceite de 09/12)", () => {
  it("as tabelas com o gatilho de auditoria", () => {
    expect(auditadas.size).toBeGreaterThanOrEqual(81);
    for (const t of auditadas) {
      for (const op of ["criado", "alterado", "removido"]) expect(nomeDaAcao(`${t}.${op}`), t).not.toBe(`${t}.${op}`);
      expect(nomeDoAlvo(t), t).not.toBe(t);
    }
  });

  it("as ações, os assuntos e as origens gravados à mão pelas funções do banco", () => {
    expect(gravadoAMao.acao.size).toBeGreaterThanOrEqual(30);
    for (const a of gravadoAMao.acao) expect(nomeDaAcao(a), a).not.toBe(a);
    for (const a of gravadoAMao.alvo_tipo) expect(nomeDoAlvo(a), a).not.toBe(a);
    // "api:" e "banco:" são o começo da origem montada pelo gatilho (o papel ou o usuário do banco vêm depois).
    for (const o of gravadoAMao.origem) if (!o.endsWith(":")) expect(nomeDaOrigem(o), o).not.toBe(o);
    expect([...gravadoAMao.origem]).toEqual(expect.arrayContaining(["aplicacao", "api:", "banco:", "selecionar_unidade"]));
  });

  it("a origem do gatilho: uma pessoa no sistema, a API ou direto no banco; o que não se conhece aparece como veio", () => {
    expect(nomeDaOrigem("aplicacao")).toBe("pelo sistema");
    expect(nomeDaOrigem("api:service_role")).toBe("pela API");
    expect(nomeDaOrigem("banco:postgres")).toBe("direto no banco");
    expect(nomeDaOrigem("selecionar_unidade")).toBe("ao escolher a loja");
    expect(nomeDaOrigem("algo_novo")).toBe("algo_novo");
    expect(nomeDaOrigem("constructor")).toBe("constructor");
  });

  it("o assunto: a tabela ou o nome gravado à mão", () => {
    expect(nomeDoAlvo("unidades")).toBe("Loja");
    expect(nomeDoAlvo("unidade")).toBe("Loja");
    expect(nomeDoAlvo("inventarios")).toBe("Inventário");
    expect(nomeDoAlvo("toString")).toBe("toString");
    expect(nomeDaAcao("inventarios.criado")).toBe("Inventário: criado");
    expect(nomeDaAcao("cliente.ficha")).toBe("Abriu a ficha de um cliente");
  });
});
