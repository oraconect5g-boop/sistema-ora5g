// T5 (J05): o aviso de desconto abre /aprovacoes (o toque no aviso já está provado no sw, em manifest.test.ts). A tela mostra
// a fila da loja do turno (A), diz que o pedido de outra loja (B) se vê entrando nela, sem prometer a decisão, e lista só os
// nomes das outras lojas com pendência que o banco deixa ler, sem contagem. A leitura é completa, em páginas; falha vira
// aviso, nunca fila vazia. O turno não muda. Sessão e Supabase SIMULADOS, dados fictícios.
import { isValidElement, type ReactElement } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const A = "00000000-0000-4000-8000-0000000000aa";
const B = "00000000-0000-4000-8000-0000000000bb";
const C = "00000000-0000-4000-8000-0000000000cc";
const EU = "00000000-0000-4000-8000-0000000000d0";
const ANA = "00000000-0000-4000-8000-0000000000a1";

type Linha = Record<string, unknown>;
const cenario = vi.hoisted(() => ({
  pode: true,
  tabelas: {} as Record<string, Record<string, unknown>[]>,
  erros: {} as Record<string, { code: string }>,
  /** Falha a partir desta página (de) da leitura de outras lojas. */
  falhaNaPagina: null as number | null,
  paginas: 0,
  chamadas: [] as string[],
}));
vi.mock("next/headers", () => ({ cookies: async () => ({ getAll: () => [], set: () => undefined }) }));
vi.mock("next/navigation", () => ({ redirect: (d: string) => { throw new Error(`redirecionou para ${d}`); } }));

class Consulta {
  linhas: Linha[];
  de = 0;
  ate = Infinity;
  outras = false;
  constructor(readonly tabela: string) { this.linhas = [...(cenario.tabelas[tabela] ?? [])]; }
  select() { return this; }
  eq(c: string, v: unknown) { this.linhas = this.linhas.filter((l) => l[c] === v); return this; }
  neq(c: string, v: unknown) { this.outras = true; this.linhas = this.linhas.filter((l) => l[c] !== v); return this; }
  in(c: string, vs: unknown[]) { this.linhas = this.linhas.filter((l) => vs.includes(l[c])); return this; }
  order() { this.linhas.sort((x, y) => String(x.id).localeCompare(String(y.id))); return this; }
  range(de: number, ate: number) { this.de = de; this.ate = ate; return this; }
  then(r: (x: { data: Linha[] | null; error: { code: string } | null }) => unknown) {
    if (this.outras) {
      cenario.paginas++;
      if (cenario.falhaNaPagina !== null && this.de >= cenario.falhaNaPagina) return Promise.resolve({ data: null, error: { code: "57014" } }).then(r);
    }
    const erro = cenario.erros[this.tabela];
    if (erro) return Promise.resolve({ data: null, error: erro }).then(r);
    return Promise.resolve({ data: this.linhas.slice(this.de, this.ate + 1), error: null }).then(r);
  }
}
const supabase = {
  from: (t: string) => new Consulta(t),
  rpc: async (nome: string) => { cenario.chamadas.push(nome); return { data: null, error: null }; },
};
vi.mock("../../lib/acesso/sessao", () => ({
  FalhaDoServico: class FalhaDoServico extends Error {},
  obterSessao: async () => ({
    molde: { permissoes: { has: (p: string) => p === "desconto.aprovar" && cenario.pode }, nome: null, vinculos: [], pendencias: { aprovacoes: 0, notas: 0 } },
    usuario: { id: EU },
    situacao: { usuario_ativo: true, sessao_no_turno: true, unidade_id: A, unidade_nome: "Loja A", turno_termina_em: "2026-12-26T23:00:00Z" },
    supabase,
  }),
}));

import Aprovacoes from "./page";

function visivel(v: unknown): string {
  const pedacos: string[] = [];
  const andar = (x: unknown): void => {
    if (Array.isArray(x)) x.forEach(andar);
    else if (typeof x === "string" || typeof x === "number") pedacos.push(String(x));
    else if (isValidElement<Linha>(x)) {
      if (typeof x.type === "string") andar(x.props.children);
      else andar(typeof x.type === "function" && x.type.name === "MoldeReal" ? x.props.children : [x.props.titulo, x.props.subtitulo, x.props.children]);
    }
  };
  andar(v);
  return pedacos.join(" ").replace(/\s+/g, " ");
}
function enderecos(v: unknown): string[] {
  const achados: string[] = [];
  const andar = (x: unknown): void => {
    if (Array.isArray(x)) x.forEach(andar);
    else if (isValidElement<Linha>(x)) {
      if (typeof x.props.href === "string") achados.push(x.props.href);
      andar(Object.values(x.props));
    }
  };
  andar(v);
  return achados;
}
const tela = async () => (await Aprovacoes({ searchParams: Promise.resolve({}) })) as ReactElement;
const pedido = (id: string, unidade: string, extra: Linha = {}) => ({
  id, unidade_id: unidade, situacao: "pendente", solicitado_por: ANA, preco_centavos: 10_000, desconto_centavos: 1_000,
  maximo_sem_aprovacao_centavos: 500, abaixo_do_custo: false, motivo: "Cliente fiel", expira_em: "2026-12-26T20:00:00Z", venda_id: "v", ...extra,
});

beforeEach(() => {
  cenario.pode = true;
  cenario.erros = {};
  cenario.falhaNaPagina = null;
  cenario.paginas = 0;
  cenario.chamadas = [];
  cenario.tabelas = {
    aprovacoes_desconto: [pedido("1", A), pedido("2", B)],
    unidades: [{ id: A, nome: "Loja A" }, { id: B, nome: "Loja B" }, { id: C, nome: "Loja C" }],
  };
});

describe("T5: aviso de desconto de outra loja", () => {
  it("turno em A, pedido em B: a fila é a de A, a tela orienta a entrar em B sem prometer decisão e o turno não muda", async () => {
    const v = await tela();
    const t = visivel(v);
    expect(t).toContain("Pedidos da loja do seu turno: Loja A.");
    expect(t).toContain("entre nela pela escolha de loja para ver o pedido; decidir lá depende da sua permissão naquela loja. O turno não muda sozinho.");
    expect(t).toContain("Também há pedidos esperando em: Loja B.");
    expect(t).toContain("1 pedido(s) pendente(s)");
    expect(t).not.toMatch(/Loja B \(\d+\)/);
    expect(enderecos(v)).toContain("/escolher-loja");
    expect(cenario.chamadas).toEqual([]); // nenhuma troca de loja nem decisão
  });

  it("o próprio pedido em outra loja não conta; sem pendência lá fora, nenhum aviso de outras lojas", async () => {
    cenario.tabelas.aprovacoes_desconto = [pedido("1", A), pedido("2", B, { solicitado_por: EU })];
    expect(visivel(await tela())).not.toContain("Também há pedidos esperando");
  });

  it("muitos pedidos lá fora: a leitura vai até o fim, em páginas, e só os nomes aparecem", async () => {
    cenario.tabelas.aprovacoes_desconto = [pedido("0000", A), ...Array.from({ length: 1_201 }, (_, i) => pedido(`b${String(i).padStart(4, "0")}`, i === 1_200 ? C : B))];
    const t = visivel(await tela());
    expect(t).toContain("Também há pedidos esperando em: Loja B, Loja C.");
    expect(cenario.paginas).toBeGreaterThanOrEqual(3);
  });

  it("falha numa página ou nos nomes: aviso explícito, nunca a ausência de pedidos; a fila de A continua", async () => {
    cenario.tabelas.aprovacoes_desconto = [pedido("0000", A), ...Array.from({ length: 700 }, (_, i) => pedido(`b${String(i).padStart(4, "0")}`, B))];
    cenario.falhaNaPagina = 500;
    let t = visivel(await tela());
    expect(t).toContain("Não foi possível conferir se há pedidos em outras lojas. A lista abaixo é só da loja do turno.");
    expect(t).not.toContain("Também há pedidos esperando");
    expect(t).toContain("1 pedido(s) pendente(s)");
    cenario.falhaNaPagina = null;
    cenario.erros = { unidades: { code: "57014" } };
    t = visivel(await tela());
    expect(t).toContain("Não foi possível conferir se há pedidos em outras lojas.");
  });

  it("quem não aprova desconto: nem a orientação nem a leitura de outras lojas", async () => {
    cenario.pode = false;
    const t = visivel(await tela());
    expect(t).toContain("Só o gerente ou o dono da loja aprovam desconto.");
    expect(t).not.toContain("Pedidos da loja do seu turno");
    expect(cenario.paginas).toBe(0);
  });
});
