// Confira as declarações públicas usadas pela aplicação contra o catálogo PostgreSQL
// construído por criarBanco a partir de todas as migrações versionadas.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import type { PGlite } from "@electric-sql/pglite";
import ts from "typescript";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { criarBanco } from "./banco-de-teste";

const arquivo = fileURLToPath(new URL("../../../apps/plataforma/src/lib/supabase/tipos-banco.ts", import.meta.url));
const fonte = ts.createSourceFile(arquivo, readFileSync(arquivo, "utf8"), ts.ScriptTarget.Latest);

function nome(membro: ts.PropertySignature): string {
  if (ts.isIdentifier(membro.name) || ts.isStringLiteral(membro.name)) return membro.name.text;
  throw new Error("Propriedade inesperada nos tipos do banco: " + membro.name.getText(fonte));
}

function membros(tipo: ts.TypeNode): ts.PropertySignature[] {
  if (!ts.isTypeLiteralNode(tipo)) throw new Error("Esperado um objeto nos tipos do banco: " + tipo.getText(fonte));
  return tipo.members.filter(ts.isPropertySignature);
}

function campo(tipo: ts.TypeNode, chave: string): ts.TypeNode {
  const valor = membros(tipo).find((membro) => nome(membro) === chave)?.type;
  if (!valor) throw new Error("Campo ausente nos tipos do banco: " + chave);
  return valor;
}

const opcoes = (tipo: ts.TypeNode) => ts.isUnionTypeNode(tipo) ? [...tipo.types] : [tipo];
const aceitaNull = (tipo: ts.TypeNode | undefined) =>
  tipo !== undefined && opcoes(tipo).some((t) => ts.isLiteralTypeNode(t) && t.literal.kind === ts.SyntaxKind.NullKeyword);

function parametros(tipo: ts.TypeNode): ts.PropertySignature[] {
  // O gerador representa RPCs sem argumentos por Record<PropertyKey, never>.
  if (ts.isTypeReferenceNode(tipo) && ts.isIdentifier(tipo.typeName) && tipo.typeName.text === "Record"
      && tipo.typeArguments?.[1]?.kind === ts.SyntaxKind.NeverKeyword) return [];
  return membros(tipo);
}

const database = fonte.statements.find((s): s is ts.TypeAliasDeclaration => ts.isTypeAliasDeclaration(s) && s.name.text === "Database");
if (!database) throw new Error("Tipo Database ausente");
const publico = campo(database.type, "public");
const funcoes = membros(campo(publico, "Functions"));
const tabelas = membros(campo(publico, "Tables"));

type Contrato = Record<string, string[]>;
const assinaturas: Contrato = {};
const colunas: Contrato = {};
const argumentosComNull = new Set<string>();

for (const funcao of funcoes) {
  const rotulo = nome(funcao);
  const tipo = funcao.type;
  if (!tipo) throw new Error("RPC sem declaração: " + rotulo);
  assinaturas[rotulo] = opcoes(tipo).flatMap((sobrecarga) => opcoes(campo(sobrecarga, "Args"))).map((a) => {
    return parametros(a).map((p) => {
      if (aceitaNull(p.type)) argumentosComNull.add(rotulo + "." + nome(p));
      return nome(p) + (p.questionToken ? "?" : "");
    }).sort().join(",");
  }).sort();
}

for (const tabela of tabelas) {
  if (!tabela.type) throw new Error("Tabela sem declaração: " + nome(tabela));
  colunas[nome(tabela)] = membros(campo(tabela.type, "Row")).map((c) => nome(c) + (aceitaNull(c.type) ? " | null" : "")).sort();
}

function diferencas(tipos: Contrato, banco: Contrato): string[] {
  return [...new Set([...Object.keys(tipos), ...Object.keys(banco)])].sort()
    .filter((k) => JSON.stringify(tipos[k]) !== JSON.stringify(banco[k]))
    .map((k) => k + ": nos tipos " + JSON.stringify(tipos[k] ?? "ausente") + ", no banco " + JSON.stringify(banco[k] ?? "ausente"));
}

let db: PGlite;
beforeAll(async () => { db = await criarBanco(); });
afterAll(async () => { await db?.close(); });

describe("contrato dos tipos do aplicativo com as migrações", () => {
  it("confere os nomes e defaults dos parâmetros de cada assinatura pública", async () => {
    const { rows } = await db.query<{ nome: string; total: number; padroes: number; nomes: string[] | null; modos: string[] | null }>(`
      select p.proname as nome, p.pronargs as total, p.pronargdefaults as padroes,
             to_json(p.proargnames) as nomes, to_json(p.proargmodes::text[]) as modos
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public' and p.prokind = 'f'
        and not exists (select 1 from pg_depend d where d.classid = 'pg_proc'::regclass and d.objid = p.oid and d.deptype = 'e')`);
    const banco: Contrato = {};
    for (const p of rows) {
      const entradas = (p.nomes ?? []).filter((_, i) => p.modos ? ["i", "b", "v"].includes(p.modos[i] ?? "") : i < p.total);
      expect(entradas.length, p.nome).toBe(p.total);
      (banco[p.nome] ??= []).push(entradas.map((n, i) => n + (i >= p.total - p.padroes ? "?" : "")).sort().join(","));
    }
    for (const lista of Object.values(banco)) lista.sort();
    expect(rows.length).toBeGreaterThan(0);
    expect(diferencas(assinaturas, banco)).toEqual([]);
  });

  it("preserva os argumentos com null explícito usados pela aplicação", () => {
    // O catálogo fornece defaults. O tratamento de NULL depende do corpo de cada RPC.
    expect([...argumentosComNull].sort()).toEqual([
      "assinatura_pedir.p_linha",
      "connect_definir_condicao.p_fim", // vigência aberta na modalidade desta loja
      "connect_pix_mensal_candidatos.p_autorizacao",
      "connect_pix_mensal_candidatos.p_cliente",
      "connect_pix_mensal_conferir.p_assinatura",
      "connect_pix_mensal_conferir.p_conciliacao",
      "connect_pix_mensal_conferir.p_dia",
      "connect_pix_mensal_conferir.p_pagamento",
      "connect_pix_mensal_conferir.p_situacao",
      "connect_pix_mensal_conferir.p_valor",
      "connect_pix_mensal_minhas.p_antes_em", // primeira página sem cursor
      "connect_pix_mensal_minhas.p_antes_id",
      "connect_pix_mensal_minhas.p_detalhe", // listagem sem seleção de adesão
      "connect_pix_mensal_responder.p_assinatura",
      "connect_pix_mensal_responder.p_autorizacao",
      "connect_pix_mensal_responder.p_codigo",
      "connect_pix_mensal_responder.p_conciliacao",
      "financeira_registrar_repasse.p_tarifa",
      "ia_ajustar.p_orcamento_centavos",
      "pix_adesao_teste.p_asaas",              // sem cliente Asaas: consultar disponibilidade
      "pix_carteira_responder.p_autorizacao",  // conferir/recusado não têm autorização
      "pix_teste_resultado.p_codigo",          // resultado sem código Pix
    ]);
  });

  it("confere as colunas de Row e a nulabilidade de cada tabela pública", async () => {
    const { rows } = await db.query<{ tabela: string; coluna: string; nulo: boolean }>(`
      select c.table_name as tabela, c.column_name as coluna, c.is_nullable = 'YES' as nulo
      from information_schema.columns c
      join information_schema.tables t on t.table_schema = c.table_schema and t.table_name = c.table_name
      where c.table_schema = 'public' and t.table_type = 'BASE TABLE'`);
    const banco: Contrato = {};
    for (const c of rows) (banco[c.tabela] ??= []).push(c.coluna + (c.nulo ? " | null" : ""));
    for (const lista of Object.values(banco)) lista.sort();
    expect(rows.length).toBeGreaterThan(0);
    expect(diferencas(colunas, banco)).toEqual([]);
  });
});
