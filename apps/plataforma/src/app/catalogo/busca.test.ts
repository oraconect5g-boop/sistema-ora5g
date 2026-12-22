// REV-038 / #40 (prova do Codex na PR #33, 2026-11-08-fotos/busca.repro.ts), agora regressão
// permanente. A tela real é chamada; só a sessão e o Supabase são simulados. O simulador aplica
// ilike/in/eq/limit NA ORDEM das chamadas, como o PostgREST: se a busca viesse depois do limite,
// o produto 201 sumiria (era o defeito).
import { isValidElement, type ReactElement } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const produtos = Array.from({ length: 201 }, (_, i) => ({
  id: `p${i}`, nome: i === 200 ? "ZZ Produto alvo" : `Produto ${String(i + 1).padStart(3, "0")}`, tipo: "acessorio", organizacao_id: "org", ativo: true,
}));
const variantesDosProdutos = produtos.map((p, i) => ({ id: `v${i}`, produto_id: p.id, sku: i === 200 ? "ALVO-201" : `SKU-${i + 1}`, nome: i === 199 ? "Capa Azul Marinho" : p.nome, cor: null, ativa: true }));
const tabelas: Record<string, Record<string, unknown>[]> = {
  produtos,
  variantes: variantesDosProdutos,
  fotos_produto: [],
  estoque_saldos: [],
  itens_serializados: [
    { variante_id: "v200", unidade_id: "loja", em_estoque: true, imei: "352099001700010", imei2: "352099001700028" },
    { variante_id: "v198", unidade_id: "outra", em_estoque: true, imei: "352099001700036" },
    { variante_id: "v197", unidade_id: "loja", em_estoque: false, imei: "352099001700044" },
    { variante_id: "v199", unidade_id: "loja", em_estoque: true, iccid: "8955100000009900101" },
  ],
};
// B5: cada resposta corta no teto de linhas da API (1.000, o padrão do Supabase), sem erro, como o PostgREST.
const TETO = 1000;
const comoTexto = (v: unknown) => String(v ?? "").toLocaleLowerCase("pt-BR");
class Consulta {
  linhas: Record<string, unknown>[];
  constructor(nome: string) { this.linhas = [...(tabelas[nome] ?? [])]; }
  select() { return this; }
  // A ordem acumula as colunas, como o PostgREST (B5: a lista termina a ordem pelo id).
  ordem: string[] = [];
  order(coluna: string) {
    this.ordem.push(coluna);
    this.linhas.sort((a, b) => { for (const c of this.ordem) { const d = comoTexto(a[c]).localeCompare(comoTexto(b[c])); if (d !== 0) return d; } return 0; });
    return this;
  }
  range(de: number, ate: number) { this.linhas = this.linhas.slice(de, ate + 1); return this; }
  maybeSingle() { return Promise.resolve({ data: this.linhas[0] ?? null, error: null }); }
  or(filtro: string) {
    this.linhas = this.linhas.filter((l) => filtro.split(",").some((parte) => {
      const [coluna, op, valor] = parte.split(".");
      if (!coluna || !valor) return false;
      return op === "eq" ? l[coluna] === valor : op === "like" && String(l[coluna] ?? "").endsWith(valor.replace(/^\*/, ""));
    }));
    return this;
  }
  is(coluna: string, valor: unknown) { this.linhas = this.linhas.filter((l) => (l[coluna] ?? null) === valor); return this; }
  eq(coluna: string, valor: unknown) { this.linhas = this.linhas.filter((l) => l[coluna] === undefined || l[coluna] === valor); return this; }
  in(coluna: string, valores: unknown[]) { this.linhas = this.linhas.filter((l) => valores.includes(l[coluna])); return this; }
  ilike(coluna: string, padrao: string) { const t = padrao.replaceAll("%", "").toLocaleLowerCase("pt-BR"); this.linhas = this.linhas.filter((l) => comoTexto(l[coluna]).includes(t)); return this; }
  limit(n: number) { this.linhas = this.linhas.slice(0, n); return this; }
  then(resolver: (r: { data: Record<string, unknown>[]; error: null }) => unknown) { return Promise.resolve({ data: this.linhas.slice(0, TETO), error: null }).then(resolver); }
}
// VEL-d: a mesma tela com as leituras de antes (o banco sem public.catalogo_tela) e com a leitura única. A função
// simulada faz o que a do banco faz (packages/banco/src/catalogo-estoque-numa-ida.test.ts prova a de verdade): os produtos
// ativos (os achados, se houver), em ordem de nome, até o limite, e as variações ativas deles, numa resposta só, sem o
// teto de linhas de uma tabela.
const modo = { comFuncao: false, chamadas: 0, consultaEstoque: true, consultasSeriais: 0 };
function catalogoTela(argumentos: { p_produtos: string[] | null; p_so_pendentes: boolean; p_limite: number }) {
  modo.chamadas += 1;
  const achados = tabelas.produtos!.filter((p) => p.ativo !== false && (!argumentos.p_produtos || argumentos.p_produtos.includes(String(p.id))))
    .sort((a, b) => comoTexto(a.nome).localeCompare(comoTexto(b.nome)) || String(a.id).localeCompare(String(b.id)));
  const lista = achados.slice(0, argumentos.p_limite);
  const ids = new Set(lista.map((p) => p.id));
  return {
    pendencias: [], mais: achados.length > lista.length, fotos: tabelas.fotos_produto!.filter((f) => ids.has(f.produto_id)), saldos: [],
    produtos: lista.map(({ id, nome, tipo, organizacao_id }) => ({ id, nome, tipo, organizacao_id })),
    variantes: tabelas.variantes!.filter((v) => v.ativa !== false && ids.has(v.produto_id)).map(({ id, produto_id, sku, nome, cor }) => ({ id, produto_id, sku, nome, cor })),
  };
}
vi.mock("../../lib/acesso/sessao", () => ({
  FalhaDoServico: class extends Error {},
  obterSessao: async () => ({
    // VEL-b: as permissões vêm no molde da sessão, pela mesma regra do rpc simulado.
    molde: { permissoes: { has: (p: string) => p === "estoque.consultar" && modo.consultaEstoque }, nome: null, vinculos: [], pendencias: { aprovacoes: 0, notas: 0 } },
    situacao: { unidade_id: "loja", unidade_nome: "Loja de teste" },
    supabase: {
      from: (nome: string) => {
        if (nome === "itens_serializados") modo.consultasSeriais += 1;
        return new Consulta(nome);
      },
      rpc: async (nome: string, argumentos: Record<string, unknown> = {}) => {
        if (nome === "catalogo_tela") {
          return modo.comFuncao ? { data: catalogoTela(argumentos as Parameters<typeof catalogoTela>[0]), error: null } : { data: null, error: { code: "PGRST202" } };
        }
        return { data: nome === "tem_permissao" ? false : [], error: null };
      },
      storage: { from: () => ({ createSignedUrls: async () => ({ data: null, error: { message: "indisponível" } }) }) },
    },
  }),
}));

import { LerCodigo } from "../../componentes/LerCodigo";
import { FotoAmpliavel } from "./FotoAmpliavel";
import Catalogo from "./page";

function texto(v: unknown): string {
  if (Array.isArray(v)) return v.map(texto).join(" ");
  if (typeof v === "string" || typeof v === "number") return String(v);
  if (isValidElement<{ aviso?: string }>(v) && v.type === FotoAmpliavel) return v.props.aviso ?? "";
  if (isValidElement<{ children?: unknown }>(v)) return texto(v.props.children);
  return "";
}
function elementos(v: unknown): ReactElement<Record<string, unknown>>[] {
  if (Array.isArray(v)) return v.flatMap(elementos);
  return isValidElement<Record<string, unknown>>(v) ? [v, ...elementos(v.props.children)] : [];
}

it("a câmera usa a busca normal do catálogo e mantém o filtro de fotos pendentes", async () => {
  const pagina = await Catalogo({ searchParams: Promise.resolve({ q: "ALVO-201", pendentes: "1" }) });
  const busca = elementos(pagina).find(e => e.props.role === "search");
  expect(busca?.props.action).toBe("/catalogo");
  const controles = elementos(busca);
  const entrada = controles.find(e => e.type === "input" && e.props.name === "q");
  expect(entrada?.props.id).toBe("busca-catalogo");
  expect(controles.filter(e => e.type === LerCodigo).map(e => e.props)).toEqual([{ alvo: entrada?.props.id }]);
  expect(controles.some(e => e.type === "input" && e.props.name === "pendentes" && e.props.value === "1")).toBe(true);
});

it("pode sair do filtro mesmo após a última foto pendente, preservando a busca", async () => {
  const pagina = await Catalogo({ searchParams: Promise.resolve({ q: "ALVO-201", pendentes: "1" }) });
  const voltar = elementos(pagina).find(e => texto(e) === "ver tudo" && e.props.href);
  expect(voltar?.props.href).toEqual({ pathname: "/catalogo", query: { q: "alvo-201" } });
});

const tela = async (q?: string) => texto(await Catalogo({ searchParams: Promise.resolve(q === undefined ? {} : { q }) }));

describe.each([["as leituras de antes", false], ["a leitura única do VEL-d", true]] as const)("busca do catálogo na fonte (#40), com %s", (_, comFuncao) => {
  beforeEach(() => {
    modo.comFuncao = comFuncao;
    modo.chamadas = 0;
    modo.consultaEstoque = true;
    modo.consultasSeriais = 0;
  });
  it("mantém nome e SKU se a assinatura da foto própria de uma variante única falha", async () => {
    tabelas.fotos_produto = [{ id: "f", produto_id: "p200", variante_id: "v200", caminho: "org/p200/v200/f.webp", ilustracao: false }];
    try {
      const resultado = await tela("ALVO-201");
      expect(resultado).toContain("foto indisponível");
      expect(resultado).toContain("ALVO-201");
      expect(resultado).toContain("ZZ Produto alvo");
      expect(resultado).toContain("sem foto do produto");
    } finally {
      tabelas.fotos_produto = [];
    }
  });

  it.each(["352099001700010", "35 2099.001-700028"])("IMEI inteiro principal ou secundário: %s", async (q) => {
    expect(await tela(q)).toContain("ALVO-201");
    expect(modo.consultasSeriais).toBe(1);
  });
  it("ICCID inteiro; não acha serial de outra loja nem fora do estoque", async () => {
    expect(await tela("8955100000009900101")).toContain("Capa Azul Marinho");
    expect(await tela("352099001700036")).not.toContain("Produto 199");
    expect(await tela("352099001700044")).not.toContain("Produto 198");
  });
  it("sem estoque.consultar não consulta IMEI inteiro nem sufixo; nome e SKU numérico continuam", async () => {
    modo.consultaEstoque = false;
    expect(await tela("352099001700010")).not.toContain("ALVO-201");
    expect(await tela("0028")).not.toContain("ALVO-201");
    expect(await tela("ALVO-201")).toContain("ALVO-201");
    expect(await tela("ZZ Produto alvo")).toContain("ALVO-201");
    tabelas.variantes = variantesDosProdutos.map((v) => v.id === "v196" ? { ...v, sku: "0028" } : v);
    try {
      expect(await tela("0028")).toContain("Produto 197");
      expect(await tela("0028")).not.toContain("ALVO-201");
    } finally {
      tabelas.variantes = variantesDosProdutos;
    }
    expect(modo.consultasSeriais).toBe(0);
  });
  it("sem serial local exato preserva SKU numérico", async () => {
    tabelas.variantes = variantesDosProdutos.map((v) => v.id === "v196" ? { ...v, sku: "001234567890123" } : v);
    try { expect(await tela("001234567890123")).toContain("Produto 197"); }
    finally { tabelas.variantes = variantesDosProdutos; }
  });
  it("mostra o sufixo dos dois IMEIs só para item em estoque na loja do turno", async () => {
    for (const q of ["0010", "0028"]) expect(await tela(q)).toContain("ALVO-201");
    expect(await tela("0036")).not.toContain("Produto 199"); // item em estoque em outra loja, visível no mock amplo
    expect(await tela("0044")).not.toContain("Produto 198"); // item já fora do estoque desta loja
  });
  it("controle: produto dentro das primeiras 200 linhas aparece pela busca", async () => {
    expect(await tela("SKU-1")).toContain("Produto 001");
  });
  it.each(["ZZ Produto alvo", "ALVO-201", "zz produto"])("produto além do limite aparece buscando %s", async (q) => {
    expect(await tela(q)).toContain("ZZ Produto alvo");
  });
  it("o nome da variante também acha o produto", async () => {
    expect(await tela("azul marinho")).toContain("Produto 200");
  });
  it("sem busca, mostra os primeiros 200 e avisa para buscar", async () => {
    const pagina = await tela();
    expect(pagina.replace(/\s+/g, " ")).toMatch(/Mostrando os primeiros 200 produtos ?; use a busca/);
    expect(pagina).not.toContain("ZZ Produto alvo");
  });
  it("B5: 200 produtos com 6 variações cada (1.200, mais que o teto de uma resposta): todas aparecem", async () => {
    tabelas.variantes = produtos.flatMap((p, i) => Array.from({ length: 6 }, (_, k) => ({ id: `v${i}-${k}`, produto_id: p.id, sku: `SKU-${i + 1}-${k}`, nome: p.nome, cor: null, ativa: true })));
    try {
      const pagina = await tela();
      expect(pagina).toContain("SKU-1-0");
      expect(pagina).toContain("SKU-200-5"); // as do fim da lista, que um pedido só de variações perderia
      expect((pagina.match(/SKU-\d+-\d/g) ?? []).length).toBe(1200);
    } finally {
      tabelas.variantes = variantesDosProdutos;
    }
  });
  it("caracteres do filtro do PostgREST não viram curinga", async () => {
    // Com o % passando, "1%0" acharia "Produto 100"; limpo, procura "1 0" e não acha nada.
    expect(await tela("1%0")).not.toContain("Produto 100");
    expect(await tela("100")).toContain("Produto 100");
  });
  it("a tela pede a função uma vez por abertura (VEL-d), ou nenhuma, sem ela", async () => {
    await tela("SKU-1");
    expect(modo.chamadas).toBe(comFuncao ? 1 : 0);
  });
});
