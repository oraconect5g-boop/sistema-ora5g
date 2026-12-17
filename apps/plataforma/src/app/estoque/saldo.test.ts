// "Saldo da loja" do /estoque, corrigido no lote B5 (REV-PLAN-003): antes vinham os 500 primeiros saldos e o
// subtítulo dizia "500 produto(s)" mesmo havendo mais. Sessão e Supabase simulados: um PostgREST em memória
// que filtra pela loja do saldo embutido, conta no "banco" e corta cada resposta no teto de 1.000 linhas.
// Dados fictícios.
import { isValidElement, type ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const LOJA = "00000000-0000-4000-8000-0000000000cc";
const OUTRA = "00000000-0000-4000-8000-0000000000dd";
const DEPOSITO = "00000000-0000-4000-8000-0000000000ee";
/** T5d: as lojas físicas e o depósito ativos da rede, como public.disponibilidade_na_rede_em_lote devolve (o DEFEITOS não vem). */
const LOJAS_DA_REDE = [[LOJA, "Santa Cândida (teste)"], [OUTRA, "Loja Centro (teste)"], [DEPOSITO, "Depósito (teste)"]] as const;
type Linha = Record<string, unknown>;
const cenario = vi.hoisted(() => ({
  variantes: [] as Record<string, unknown>[],
  semNumero: false,
  pedidos: [] as { tabela: string; cabeca: boolean; de: number | null; ate: number | null }[],
  // VEL-d: com a função public.estoque_lista (a leitura única) ou sem ela (as leituras de antes).
  comFuncao: false,
  listaRuim: false,
  chamadasDaLista: [] as Record<string, unknown>[],
  // T5d: com a função do livre na rede em lote (a migration do T3a) ou sem ela; a falha dela; as variações de cada pedido.
  comRede: false,
  erroDaRede: null as { code: string } | null,
  pedidosDaRede: [] as string[][],
}));

vi.mock("next/headers", () => ({ cookies: async () => ({ getAll: () => [], set: () => undefined }) }));
vi.mock("next/navigation", () => ({ redirect: (destino: string) => { throw new Error(`redirecionou para ${destino}`); } }));

const TETO = 1000;
const comparar = (a: unknown, b: unknown) => String(a).localeCompare(String(b));
class Consulta {
  private linhas: Linha[];
  private cabeca = false;
  private contar = false;
  private lojaDoSaldo: string | null = null;
  private ordem: string[] = [];
  private de: number | null = null;
  private ate: number | null = null;
  constructor(private tabela: string) {
    this.linhas = tabela === "variantes" ? cenario.variantes.map((v) => ({ ...v }))
      : tabela === "estoque_saldos" ? cenario.variantes.flatMap((v) => Object.entries(v.saldos as Record<string, Linha>).map(([unidade, s]) => ({ variante_id: v.id, unidade_id: unidade, ...s })))
      : [];
  }
  select(_colunas: string, opcoes?: { count?: string; head?: boolean }) { this.contar = opcoes?.count === "exact"; this.cabeca = Boolean(opcoes?.head); return this; }
  eq(coluna: string, valor: unknown) {
    if (coluna === "estoque_saldos.unidade_id") this.lojaDoSaldo = String(valor);
    else this.linhas = this.linhas.filter((l) => l[coluna] === valor);
    return this;
  }
  in(coluna: string, valores: unknown[]) { this.linhas = this.linhas.filter((l) => valores.includes(l[coluna])); return this; }
  is() { return this; }
  ilike(coluna: string, padrao: string) { const t = padrao.replaceAll("%", "").toLowerCase(); this.linhas = this.linhas.filter((l) => String(l[coluna]).toLowerCase().includes(t)); return this; }
  order(coluna: string) { this.ordem.push(coluna); return this; }
  range(de: number, ate: number) { this.de = de; this.ate = ate; return this; }
  limit(n: number) { this.de = 0; this.ate = n - 1; return this; }
  then(resolver: (r: unknown) => unknown) {
    let linhas = this.linhas;
    if (this.lojaDoSaldo !== null) {
      const loja = this.lojaDoSaldo;
      linhas = linhas.filter((v) => (v.saldos as Record<string, Linha>)[loja]).map(({ saldos, ...v }) => ({ ...v, estoque_saldos: [(saldos as Record<string, Linha>)[loja]] }));
    }
    linhas = [...linhas].sort((a, b) => { for (const c of this.ordem) { const d = comparar(a[c], b[c]); if (d !== 0) return d; } return 0; });
    cenario.pedidos.push({ tabela: this.tabela, cabeca: this.cabeca, de: this.de, ate: this.ate });
    const count = this.contar ? (cenario.semNumero ? null : linhas.length) : null;
    const de = this.de ?? 0;
    const ate = Math.min(this.ate ?? linhas.length - 1, de + TETO - 1);
    return Promise.resolve({ data: this.cabeca ? null : linhas.slice(de, ate + 1), count, error: null }).then(resolver);
  }
}
const supabase = {
  from: (tabela: string) => new Consulta(tabela),
  rpc: async (nome: string, argumentos: Record<string, unknown> = {}) => {
    if (nome === "tem_permissao") return { data: ["estoque.consultar", "estoque.conferir"].includes(String(argumentos.p_permissao)), error: null };
    if (nome === "estoque_lista" && cenario.comFuncao) {
      cenario.chamadasDaLista.push(argumentos);
      if (cenario.listaRuim) return { data: { total: "250", pagina: 1, linhas: [], fotos: [] }, error: null };
      // A função do banco simulada: as variações com saldo na loja do turno, em ordem de nome, o total e a página.
      const todas = cenario.variantes.filter((v) => (v.saldos as Record<string, Linha>)[LOJA])
        .sort((a, b) => comparar(a.nome, b.nome) || comparar(a.id, b.id));
      const por = Number(argumentos.p_por_pagina);
      const pagina = Math.min(Math.max(Number(argumentos.p_pagina), 1), Math.max(1, Math.ceil(todas.length / por)));
      const linhas = todas.slice((pagina - 1) * por, pagina * por)
        .map((v) => ({ id: v.id, nome: v.nome, sku: v.sku, estoque_minimo: v.estoque_minimo, produto_id: v.produto_id, ...(v.saldos as Record<string, Linha>)[LOJA] }));
      return { data: { total: todas.length, pagina, linhas, fotos: [] }, error: null };
    }
    // T5d: a função do banco simulada: cada loja física e o depósito ativos, com o livre de cada variação pedida (0 sem saldo).
    if (nome === "disponibilidade_na_rede_em_lote" && cenario.comRede) {
      const pedidas = argumentos.p_variantes as string[];
      cenario.pedidosDaRede.push(pedidas);
      if (cenario.erroDaRede) return { data: null, error: cenario.erroDaRede };
      return { data: pedidas.flatMap((id) => LOJAS_DA_REDE.map(([unidade, rotulo]) => {
        const s = (cenario.variantes.find((v) => v.id === id)?.saldos as Record<string, Linha> | undefined)?.[unidade];
        return { variante_id: id, unidade_id: unidade, unidade: rotulo, disponivel: s ? Number(s.quantidade) - Number(s.reservado) : 0 };
      })), error: null };
    }
    return { data: null, error: { code: "PGRST202" } };
  },
  storage: { from: () => ({ createSignedUrls: async () => ({ data: [], error: null }) }) },
};
vi.mock("../../lib/acesso/sessao", () => ({
  FalhaDoServico: class FalhaDoServico extends Error {},
  obterSessao: async () => ({
    // VEL-b: as permissões vêm no molde da sessão, pela mesma regra do rpc simulado.
    molde: { permissoes: { has: (p: string) => Boolean(["estoque.consultar", "estoque.conferir"].includes(p)) }, nome: null, vinculos: [], pendencias: { aprovacoes: 0, notas: 0 } },
    usuario: { id: "u" },
    situacao: { usuario_ativo: true, sessao_no_turno: true, unidade_id: LOJA, unidade_nome: "Santa Cândida (teste)", turno_termina_em: "2026-11-14T23:00:00Z" },
    supabase,
  }),
}));

import { LerCodigo } from "../../componentes/LerCodigo";
import Estoque from "./page";

function texto(v: unknown): string {
  if (Array.isArray(v)) return v.map(texto).join(" ");
  if (typeof v === "string" || typeof v === "number") return String(v);
  if (isValidElement<Linha>(v)) return Object.values(v.props).map(texto).join(" ");
  if (v && typeof v === "object") return Object.values(v).map(texto).join(" ");
  return "";
}
const tela = async (parametros: Record<string, string> = {}) => texto(await Estoque({ searchParams: Promise.resolve(parametros) }) as ReactElement).replace(/\s+/g, " ");
// FIN-009b: as propriedades de cada componente de um tipo (a planilha do estoque), pela árvore da tela.
function doTipo(v: unknown, tipo: string, achados: Linha[] = []): Linha[] {
  if (Array.isArray(v)) for (const x of v) doTipo(x, tipo, achados);
  else if (isValidElement<Linha>(v)) {
    if (typeof v.type === "function" && v.type.name === tipo) achados.push(v.props);
    for (const x of Object.values(v.props)) doTipo(x, tipo, achados);
  } else if (v && typeof v === "object") for (const x of Object.values(v)) doTipo(x, tipo, achados);
  return achados;
}
const variante = (n: number, saldos: Record<string, Linha>) => ({
  id: `00000000-0000-4000-9000-${String(n).padStart(12, "0")}`, nome: `Capa modelo ${String(n).padStart(4, "0")}`, sku: `CAP-${String(n).padStart(4, "0")}`,
  estoque_minimo: 0, produto_id: `00000000-0000-4000-9100-${String(n).padStart(12, "0")}`, ativa: true, saldos,
});

beforeEach(() => {
  cenario.semNumero = false;
  cenario.listaRuim = false;
  cenario.chamadasDaLista = [];
  cenario.pedidos = [];
  cenario.comRede = false;
  cenario.erroDaRede = null;
  cenario.pedidosDaRede = [];
  cenario.variantes = [
    ...Array.from({ length: 250 }, (_, n) => variante(n + 1, { [LOJA]: { quantidade: 3, reservado: 1 } })),
    ...Array.from({ length: 30 }, (_, n) => variante(1000 + n, { [OUTRA]: { quantidade: 5, reservado: 0 } })),
  ];
});

describe.each([["as leituras de antes", false], ["a leitura única do VEL-d", true]] as const)("saldo da loja (B5), com %s", (_, comFuncao) => {
  beforeEach(() => { cenario.comFuncao = comFuncao; });
  it("250 produtos com saldo nesta loja: o total vem do banco e a lista vem em páginas de 100, pelo nome", async () => {
    let t = await tela();
    expect(t).toContain("250 produto(s) · mostrando 1 a 100");
    expect(t).toContain("Página 1 de 3");
    expect(t).toContain("Capa modelo 0001");
    expect(t).toContain("Capa modelo 0100");
    expect(t).not.toContain("Capa modelo 0101");
    expect(t).not.toContain("Capa modelo 1000"); // só tem saldo em outra loja
    if (comFuncao) {
      // VEL-d: a lista, o total e as fotos numa ida só; nenhuma leitura das tabelas para a lista.
      expect(cenario.chamadasDaLista).toEqual([{ p_pagina: 1, p_por_pagina: 100 }]);
      expect(cenario.pedidos.filter((p) => p.tabela === "variantes" || p.tabela === "fotos_produto")).toEqual([]);
    } else {
      // A contagem foi no banco (sem trazer linhas) e a página pedida ficou abaixo do teto.
      expect(cenario.pedidos.filter((p) => p.tabela === "variantes")).toEqual([
        { tabela: "variantes", cabeca: true, de: null, ate: null }, { tabela: "variantes", cabeca: false, de: 0, ate: 99 },
      ]);
    }
    t = await tela({ pagina: "3" });
    expect(t).toContain("250 produto(s) · mostrando 201 a 250");
    expect(t).toContain("Capa modelo 0250");
    expect(t).toContain("Anteriores");
    expect(await tela({ pagina: "9" })).toContain("mostrando 201 a 250");
  });

  it("com busca: os saldos das variações achadas vêm completos e a tela avisa quando a busca parou no limite", async () => {
    // "capa" bate no nome das 280 variações: a busca para no limite de 100 e a tela avisa; das achadas, as que têm
    // saldo nesta loja aparecem todas.
    const t = await tela({ q: "capa" });
    expect(t).toContain("A busca achou muitos produtos e parou no limite");
    expect(t).toContain('100 produto(s) com "capa"');
    const exata = await tela({ q: "cap-0042" });
    expect(exata).toContain('1 produto(s) com "cap-0042"');
    expect(exata).not.toContain("parou no limite");
  });

  it("contagem sem número é falha, não zero", async () => {
    cenario.semNumero = true;
    cenario.listaRuim = true;
    await expect(tela()).rejects.toThrow();
  });

  it("FIN-009b: o saldo leva à planilha da loja inteira (a busca não corta a planilha)", async () => {
    expect(doTipo(await Estoque({ searchParams: Promise.resolve({}) }), "LinksDaPlanilha")).toEqual([{ parte: "saldo", rotulo: "Saldo" }]);
    expect(doTipo(await Estoque({ searchParams: Promise.resolve({ q: "capa" }) }), "LinksDaPlanilha")).toEqual([{ parte: "saldo", rotulo: "Saldo da loja inteira" }]);
  });
});

// T5d (ORA-INV-007): ao lado do livre desta loja, o livre no resto da rede, com o critério do Vender (T3a): as lojas físicas e o
// depósito ativos, sem esta loja; o DEFEITOS nem vem do banco (packages/banco/src/rede-em-lote.test.ts). A busca ganha a câmera.
describe("T5d: o saldo da loja com o resto da rede ao lado, e a busca com a câmera", () => {
  type Elemento = ReactElement<Linha>;
  /** O texto que a pessoa vê (os componentes não são executados: vale o que a página passou a cada um). */
  function visivel(v: unknown): string {
    const pedacos: string[] = [];
    const andar = (x: unknown): void => {
      if (Array.isArray(x)) x.forEach(andar);
      else if (typeof x === "string" || typeof x === "number") pedacos.push(String(x));
      else if (isValidElement<Linha>(x)) {
        if (typeof x.type === "string") andar(x.props.children);
        else andar([x.props.titulo, x.props.subtitulo, x.props.children]);
      }
    };
    andar(v);
    return pedacos.join(" ").replace(/\s+/g, " ").trim();
  }
  function elementos(v: unknown): Elemento[] {
    const achados: Elemento[] = [];
    const andar = (x: unknown): void => {
      if (Array.isArray(x)) x.forEach(andar);
      else if (isValidElement<Linha>(x)) {
        achados.push(x);
        andar(x.props.children);
      }
    };
    andar(v);
    return achados;
  }
  const idDe = (n: number) => `00000000-0000-4000-9000-${String(n).padStart(12, "0")}`;
  const abrir = async (parametros: Record<string, string> = {}) => (await Estoque({ searchParams: Promise.resolve(parametros) })) as ReactElement;
  /** A linha do saldo de um produto: o que ela diz e para onde vai o link da rede. */
  const linhaDe = (arvore: unknown, nome: string) => {
    const linha = elementos(arvore).find((e) => e.type === "li" && visivel(e).startsWith(`${nome} `));
    const rede = elementos(linha).find((e) => typeof e.props.href === "string" && /rede/.test(visivel(e)));
    return { texto: visivel(linha), href: rede?.props.href, prefetch: rede?.props.prefetch };
  };

  beforeEach(() => {
    cenario.comFuncao = true;
    cenario.comRede = true;
    vi.spyOn(console, "error").mockImplementation(() => undefined);
  });
  afterEach(() => { vi.restoreAllMocks(); });

  it("cada linha: o livre aqui e, ao lado, o livre no resto da rede, que abre o Onde tem; a página inteira numa leitura, em partes de 40", async () => {
    // A capa 1: 2 livres aqui (3 − 1), 4 na Loja Centro (5 − 1) e 2 no depósito; a capa 2 só tem aqui.
    cenario.variantes[0] = variante(1, { [LOJA]: { quantidade: 3, reservado: 1 }, [OUTRA]: { quantidade: 5, reservado: 1 }, [DEPOSITO]: { quantidade: 2, reservado: 0 } });
    const arvore = await abrir();
    expect(linhaDe(arvore, "Capa modelo 0001")).toEqual({
      texto: "Capa modelo 0001 CAP-0001 · 1 reservado 2 livre(s) aqui · 6 no resto da rede", href: `/estoque?variante=${idDe(1)}#onde-tem`, prefetch: false,
    });
    expect(linhaDe(arvore, "Capa modelo 0002").texto).toBe("Capa modelo 0002 CAP-0002 · 1 reservado 2 livre(s) aqui · 0 no resto da rede");
    // Os 100 produtos da página numa leitura: partes de 40, todas ao mesmo tempo (lib/estoque/rede.ts).
    expect(cenario.pedidosDaRede.map((p) => p.length)).toEqual([40, 40, 20]);
    expect(cenario.pedidosDaRede.flat()).toEqual(Array.from({ length: 100 }, (_, n) => idDe(n + 1)));
    // Na página 3, só os 50 dela; o link guarda a página da lista.
    cenario.pedidosDaRede = [];
    const terceira = await abrir({ pagina: "3" });
    expect(cenario.pedidosDaRede.map((p) => p.length)).toEqual([40, 10]);
    expect(linhaDe(terceira, "Capa modelo 0201").href).toBe(`/estoque?pagina=3&variante=${idDe(201)}#onde-tem`);
    expect(console.error).not.toHaveBeenCalled();
  });

  it("com busca, as linhas achadas também trazem o resto da rede, e o link guarda a busca", async () => {
    cenario.variantes[41] = variante(42, { [LOJA]: { quantidade: 1, reservado: 0 }, [DEPOSITO]: { quantidade: 7, reservado: 2 } });
    const arvore = await abrir({ q: "cap-0042" });
    expect(linhaDe(arvore, "Capa modelo 0042")).toEqual({
      texto: "Capa modelo 0042 CAP-0042 1 livre(s) aqui · 5 no resto da rede", href: `/estoque?q=cap-0042&variante=${idDe(42)}#onde-tem`, prefetch: false,
    });
    expect(cenario.pedidosDaRede).toEqual([[idDe(42)]]);
  });

  it("a leitura da rede falha: a lista segue como antes, com o link na rede e sem número inventado; a função ausente nem fica registrada", async () => {
    cenario.erroDaRede = { code: "57014" };
    let arvore = await abrir();
    expect(linhaDe(arvore, "Capa modelo 0001")).toEqual({ texto: "Capa modelo 0001 CAP-0001 · 1 reservado 2 livre(s) aqui · na rede", href: `/estoque?variante=${idDe(1)}#onde-tem`, prefetch: false });
    expect(visivel(arvore)).not.toContain("no resto da rede");
    expect(vi.mocked(console.error).mock.calls).toEqual([["estoque: falha ao ler o livre na rede", { codigo: "57014" }]]);
    vi.mocked(console.error).mockClear();
    // O banco sem a migration do T3a (PGRST202): o mesmo, sem registro.
    cenario.comRede = false;
    arvore = await abrir();
    expect(linhaDe(arvore, "Capa modelo 0001").texto).toBe("Capa modelo 0001 CAP-0001 · 1 reservado 2 livre(s) aqui · na rede");
    expect(console.error).not.toHaveBeenCalled();
  });

  it("a busca tem o botão e a câmera: o código lido vai para o campo e a busca é enviada; no celular, o campo fica com a linha inteira", async () => {
    const busca = elementos(await abrir()).find((e) => e.props.role === "search");
    expect(busca?.props.action).toBe("/estoque");
    const dela = elementos(busca);
    expect(dela.filter((e) => e.type === "input").map((e) => ({ id: e.props.id, name: e.props.name }))).toEqual([{ id: "busca-estoque", name: "q" }]);
    expect(dela.filter((e) => e.type === LerCodigo).map((e) => e.props)).toEqual([{ alvo: "busca-estoque" }]);
    // A câmera fica entre o campo e o Buscar, como no Vender.
    const camera = dela.findIndex((e) => e.type === LerCodigo);
    const buscar = dela.findIndex((e) => e.props.type === "submit");
    expect(camera).toBeGreaterThan(dela.findIndex((e) => e.type === "label"));
    expect(camera).toBeLessThan(buscar);
    expect(visivel(dela[buscar])).toBe("Buscar");
    // No celular o campo fica com a linha inteira e os botões descem: a base do rótulo não pode ser zero (flex-1).
    const classes = String(dela.find((e) => e.type === "label")?.props.className).split(" ");
    expect(classes).toEqual(expect.arrayContaining(["grow", "basis-56"]));
    expect(classes).not.toContain("flex-1");
  });
});
