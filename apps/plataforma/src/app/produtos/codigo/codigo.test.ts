// Ligar o código de barras lido na embalagem a um produto, com a sessão e o Supabase SIMULADOS (nenhuma rede; dados
// fictícios). A regra do banco (permissão, código em outra variação, vários por produto) está em
// packages/banco/src/codigos-de-outros-canais.test.ts.
import { isValidElement, type ReactElement } from "react";
import { beforeEach, expect, it, vi } from "vitest";

const ORG = "00000000-0000-4000-8000-000000000001";
const LOJA = "00000000-0000-4000-8000-0000000000cc";
const CABO = "00000000-0000-4000-9000-000000000031";
const FONTE = "00000000-0000-4000-9000-000000000032";
const LIDO = "6971544498063";

const cenario = vi.hoisted(() => ({
  permissoes: new Set<string>(),
  tabelas: {} as Record<string, Record<string, unknown>[]>,
  achados: [] as string[],
  buscas: [] as string[],
  chamadas: [] as { nome: string; argumentos: unknown }[],
  erro: null as null | { code: string; message: string },
}));
vi.mock("next/navigation", () => ({ redirect: (destino: string) => { throw new Error(destino); } }));
vi.mock("../../../lib/catalogo/busca", async (original) => ({
  ...(await original<typeof import("../../../lib/catalogo/busca")>()),
  buscarNoCatalogo: async (_: unknown, termo: string) => {
    cenario.buscas.push(termo);
    return { produtos: [], variantes: cenario.achados, cortada: false };
  },
}));
class Consulta {
  linhas: Record<string, unknown>[];
  constructor(nome: string) { this.linhas = [...(cenario.tabelas[nome] ?? [])]; }
  select() { return this; }
  eq(coluna: string, valor: unknown) { this.linhas = this.linhas.filter((l) => l[coluna] === valor); return this; }
  is(coluna: string, valor: unknown) { return this.eq(coluna, valor); }
  in(coluna: string, valores: unknown[]) { this.linhas = this.linhas.filter((l) => valores.includes(l[coluna])); return this; }
  order(coluna: string) { this.linhas.sort((a, b) => String(a[coluna]).localeCompare(String(b[coluna]))); return this; }
  limit(n: number) { this.linhas = this.linhas.slice(0, n); return this; }
  then(resolver: (r: { data: unknown; error: null }) => unknown) { return Promise.resolve({ data: this.linhas, error: null }).then(resolver); }
}
vi.mock("../../../lib/acesso/sessao", () => ({
  FalhaDoServico: class extends Error {},
  obterSessao: async () => ({
    molde: { permissoes: cenario.permissoes, nome: null, vinculos: [], pendencias: { aprovacoes: 0, notas: 0 } },
    situacao: { unidade_id: LOJA, unidade_nome: "Loja (teste)" },
    supabase: {
      from: (nome: string) => new Consulta(nome),
      rpc: async (nome: string, argumentos: unknown) => {
        cenario.chamadas.push({ nome, argumentos });
        return { data: null, error: cenario.erro };
      },
    },
  }),
}));

import { ligarCodigoDaEmbalagem } from "./acoes";
import LigarCodigo from "./page";

type Elemento = ReactElement<Record<string, unknown>>;
function elementos(v: unknown): Elemento[] {
  if (Array.isArray(v)) return v.flatMap(elementos);
  return isValidElement<Record<string, unknown>>(v) ? [v, ...elementos(v.props.children)] : [];
}
function texto(v: unknown): string {
  if (Array.isArray(v)) return v.map(texto).join(" ");
  if (typeof v === "string" || typeof v === "number") return String(v);
  return isValidElement<Record<string, unknown>>(v) ? [v.props.titulo, v.props.subtitulo, v.props.children].map(texto).join(" ") : "";
}
const abrir = async (parametros: Record<string, string> = {}) => await LigarCodigo({ searchParams: Promise.resolve(parametros) }) as ReactElement;
const escolhas = (arvore: ReactElement) => elementos(arvore).filter((e) => e.props.name === "variante").map((e) => e.props.value);
const ligar = async (campos: Record<string, string>) => {
  const dados = new FormData();
  for (const [k, v] of Object.entries({ unidade: LOJA, unidade_vendavel: "sim", ...campos })) dados.set(k, v);
  try { await ligarCodigoDaEmbalagem(dados); } catch (e) { return (e as Error).message; }
  throw new Error("a ação não redirecionou");
};

beforeEach(() => {
  Object.assign(cenario, { permissoes: new Set(["catalogo.gerir"]), achados: [], buscas: [], chamadas: [], erro: null });
  const fisico = { organizacao_id: ORG, ativa: true, produtos: { ativo: true, tipo: "acessorio", reservado_para: null, categorias: { peca_de_assistencia: false } } };
  cenario.tabelas = {
    unidades: [{ id: LOJA, organizacao_id: ORG }],
    variantes: [
      { ...fisico, id: CABO, sku: "7053", nome: "Cabo (teste)", codigo_barras: null },
      { ...fisico, id: FONTE, sku: "6837", nome: "Fonte (teste)", codigo_barras: "7906231622321" },
    ],
    variante_codigos_externos: [],
    estoque_saldos: [{ unidade_id: LOJA, variante_id: FONTE, quantidade: 3, reservado: 1 }],
  };
});

it("sem catalogo.gerir (vendedor, gerente): sem permissão, sem campo para ler", async () => {
  cenario.permissoes = new Set(["venda.registrar"]);
  const arvore = await abrir({ codigo: LIDO });
  expect(texto(arvore)).toContain("Só o dono e o administrador");
  expect(elementos(arvore).some((e) => e.props.name === "codigo")).toBe(false);
});

it("código novo: busca pelo nome e oferece ligar, com o que há nesta loja primeiro", async () => {
  expect(texto(await abrir({ codigo: LIDO }))).toContain("2. Escolha o produto");
  expect(cenario.buscas).toEqual([]);
  cenario.achados = [CABO, FONTE];
  const arvore = await abrir({ codigo: LIDO, q: "teste" });
  expect(cenario.buscas).toEqual(["teste"]);
  expect(escolhas(arvore)).toEqual([FONTE, CABO]);
  expect(texto(arvore)).toContain("6837 · 3 físico · 2 livre nesta loja · já tem o código 7906231622321");
});

it("código que já é de um produto (o principal ou um de embalagem): diz qual, sem oferecer ligar", async () => {
  expect(texto(await abrir({ codigo: "7906231622321", q: "cabo" }))).toContain("já está em Fonte (teste) (6837)");
  cenario.tabelas.variante_codigos_externos = [{ organizacao_id: ORG, variante_id: CABO, canal: "embalagem", codigo: LIDO, desligado_em: null }];
  const arvore = await abrir({ codigo: LIDO, q: "fonte" });
  expect(texto(arvore)).toContain("já está em Cabo (teste) (7053)");
  expect(escolhas(arvore)).toEqual([]);
  expect(cenario.buscas).toEqual([]);
  expect(texto(await abrir({ ligado: LIDO }))).toContain("ligado a Cabo (teste) (7053). Leia o próximo.");
});

it("código fora do formato: avisa e não passa para o segundo passo", async () => {
  const t = texto(await abrir({ codigo: "https://exemplo.invalid" }));
  expect(t).toContain("de 8 a 14 dígitos");
  expect(t).not.toContain("2. Escolha o produto");
});

it("ligar manda ao banco o canal da embalagem; a recusa do banco volta com o código e a busca", async () => {
  expect(await ligar({ codigo: LIDO, variante: CABO, q: "cabo" })).toBe(`/produtos/codigo?ligado=${LIDO}`);
  expect(cenario.chamadas).toEqual([{
    nome: "catalogo_ligar_embalagem",
    argumentos: { p_variante: CABO, p_codigo: LIDO, p_unidade_esperada: LOJA, p_unidade_vendavel: true },
  }]);
  cenario.erro = { code: "23505", message: "Este código de barras já está em outra variação" };
  expect(await ligar({ codigo: LIDO, variante: CABO, q: "cabo" })).toBe(`/produtos/codigo?codigo=${LIDO}&q=cabo&erro=codigo_barras_repetido`);
  cenario.chamadas = [];
  expect(await ligar({ codigo: "123", variante: CABO })).toBe("/produtos/codigo?erro=codigo_barras");
  expect(await ligar({ codigo: LIDO, variante: "x" })).toBe(`/produtos/codigo?codigo=${LIDO}&erro=dados`);
  expect(cenario.chamadas).toEqual([]);
});

it("pack, turno alterado e falta de permissão não chegam ao RPC", async () => {
  expect(await ligar({ codigo: LIDO, variante: CABO, unidade_vendavel: "" })).toContain("erro=embalagem_unidade");
  expect(await ligar({ codigo: LIDO, variante: CABO, unidade: FONTE })).toContain("erro=dados");
  cenario.permissoes = new Set(["venda.registrar"]);
  expect(await ligar({ codigo: LIDO, variante: CABO })).toContain("erro=dados");
  expect(cenario.chamadas).toEqual([]);
});

it("conflito e inativo bloqueiam ligação, código de outra rede não ganha dono local", async () => {
  cenario.tabelas.variante_codigos_externos = [{ organizacao_id: ORG, variante_id: CABO, canal:"embalagem", codigo:"7906231622321", desligado_em:null }];
  expect(texto(await abrir({ codigo:"7906231622321", q:"cabo" }))).toContain("Código em conflito");
  expect(escolhas(await abrir({ codigo:"7906231622321", q:"cabo" }))).toEqual([]);
  cenario.tabelas.variante_codigos_externos = [{ organizacao_id: FONTE, variante_id:CABO, canal:"embalagem", codigo:LIDO, desligado_em:null }];
  expect(texto(await abrir({ codigo:LIDO }))).toContain("2. Escolha o produto");
  cenario.tabelas.variantes![1]!.ativa = false;
  expect(texto(await abrir({ codigo:"7906231622321" }))).toContain("não é vendável");
  expect(texto(await abrir({ codigo:" 000123456789" }))).toContain("de 8 a 14 dígitos");
});
