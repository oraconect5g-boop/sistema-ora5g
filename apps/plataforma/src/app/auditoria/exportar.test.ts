// Planilha da auditoria (lote FIN-009d: ORA-FIN-009) pela rota /auditoria/exportar, com sessão e Supabase simulados:
// um PostgREST em memória que filtra, ordena e corta cada resposta no teto de 1.000 linhas, como o da API. Confere a
// permissão, o recorte (a loja do turno e a rede, no período), todas as linhas do período (a tela mostra 200), o
// filtro dos alertas e que falha nunca vira arquivo pela metade. Dados fictícios.
import { isValidElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { abrirXlsx, linhasDaFolha } from "../../lib/xlsx-de-teste";

const LOJA = "00000000-0000-4000-8000-0000000000cc";
const OUTRA = "00000000-0000-4000-8000-0000000000dd";
const ANA = "00000000-0000-4000-8000-0000000000a1";
type Linha = Record<string, unknown>;
const cenario = vi.hoisted(() => ({
  permissao: true,
  tabelas: {} as Record<string, Linha[]>,
  falhaNaPagina: null as string | null,
  pedidos: [] as { tabela: string; de: number; ate: number }[],
  /** Achado 18 (06/12): o que a nomes_da_equipe devolve (só id e nome); null = banco sem a função (o nome vem do perfil). */
  equipe: null as { id: string; nome: string }[] | null,
}));

vi.mock("next/headers", () => ({ cookies: async () => ({ getAll: () => [], set: () => undefined }) }));
vi.mock("next/navigation", () => ({ redirect: (destino: string) => { throw new Error(`redirecionou para ${destino}`); } }));

const TETO = 1000;
class Consulta {
  private linhas: Linha[];
  private ordem: { coluna: string; crescente: boolean }[] = [];
  private de = 0;
  private ate = Number.MAX_SAFE_INTEGER;
  constructor(private tabela: string) { this.linhas = (cenario.tabelas[tabela] ?? []).map((l) => ({ ...l })); }
  select() { return this; }
  eq(coluna: string, valor: unknown) { this.linhas = this.linhas.filter((l) => l[coluna] === valor); return this; }
  is(coluna: string, valor: unknown) { return this.eq(coluna, valor); }
  in(coluna: string, valores: unknown[]) { this.linhas = this.linhas.filter((l) => valores.includes(l[coluna])); return this; }
  gte(coluna: string, valor: string) { this.linhas = this.linhas.filter((l) => String(l[coluna]) >= valor); return this; }
  or(filtro: string) {
    const loja = /^unidade_id\.eq\.([^,]+),unidade_id\.is\.null$/.exec(filtro)?.[1];
    if (!loja) throw new Error(`filtro inesperado: ${filtro}`);
    this.linhas = this.linhas.filter((l) => l.unidade_id === loja || l.unidade_id === null);
    return this;
  }
  order(coluna: string, opcoes?: { ascending?: boolean }) { this.ordem.push({ coluna, crescente: opcoes?.ascending !== false }); return this; }
  range(de: number, ate: number) { this.de = de; this.ate = ate; return this; }
  limit(n: number) { this.de = 0; this.ate = n - 1; return this; }
  then(resolver: (r: unknown) => unknown) {
    cenario.pedidos.push({ tabela: this.tabela, de: this.de, ate: this.ate });
    if (cenario.falhaNaPagina === this.tabela && (this.tabela !== "auditoria" || this.de > 0)) return Promise.resolve({ data: null, error: { code: "57014" } }).then(resolver);
    const ordenadas = [...this.linhas].sort((a, b) => {
      for (const o of this.ordem) {
        const x = a[o.coluna] as string | number;
        const y = b[o.coluna] as string | number;
        const d = typeof x === "number" && typeof y === "number" ? x - y : String(x).localeCompare(String(y));
        if (d) return o.crescente ? d : -d;
      }
      return 0;
    });
    return Promise.resolve({ data: ordenadas.slice(this.de, Math.min(this.ate, this.de + TETO - 1) + 1), error: null }).then(resolver);
  }
}
const supabase = {
  from: (tabela: string) => new Consulta(tabela),
  rpc: async (nome: string, argumentos: Record<string, unknown> = {}) => {
    if (nome === "tem_permissao") return { data: argumentos.p_permissao === "auditoria.ver" && argumentos.p_unidade === LOJA && cenario.permissao, error: null };
    if (nome === "nomes_da_equipe" && cenario.equipe) return { data: cenario.equipe.filter((p) => (argumentos.p_pessoas as string[]).includes(p.id)), error: null };
    return { data: null, error: { code: "PGRST202" } };
  },
};
vi.mock("../../lib/acesso/sessao", () => ({
  FalhaDoServico: class FalhaDoServico extends Error {},
  obterSessao: async () => ({
    // VEL-b: as permissões vêm no molde da sessão, pela mesma regra do rpc simulado.
    molde: { permissoes: { has: (p: string) => Boolean(p === "auditoria.ver" && cenario.permissao) }, nome: null, vinculos: [], pendencias: { aprovacoes: 0, notas: 0 } },
    usuario: { id: ANA },
    situacao: { usuario_ativo: true, sessao_no_turno: true, unidade_id: LOJA, unidade_nome: "Santa Cândida (teste)", turno_termina_em: "2026-11-15T23:00:00Z" },
    supabase,
  }),
}));

import { GET } from "./exportar/route";
import Auditoria from "./page";

const HORA = 3_600_000;
const evento = (id: number, mudancas: Linha = {}) => ({
  id, ocorrido_em: new Date(Date.now() - (2 + id / 1000) * HORA).toISOString(), usuario_id: ANA, unidade_id: LOJA, acao: "vendas.criado",
  alvo_tipo: "vendas", alvo_id: `venda-${id}`, motivo: null, origem: "app", antes: { cpf: "fictício" }, depois: null, ...mudancas,
});
const baixar = (consulta = "") => GET(new Request(`http://localhost/auditoria/exportar${consulta ? `?${consulta}` : ""}`));
async function folha(consulta = "") {
  const r = await baixar(consulta);
  expect(r.status).toBe(200);
  return { r, linhas: linhasDaFolha(abrirXlsx(new Uint8Array(await r.arrayBuffer())).get("xl/worksheets/sheet1.xml") ?? "") };
}

beforeEach(() => {
  Object.assign(cenario, {
    permissao: true, falhaNaPagina: null, pedidos: [], equipe: null,
    tabelas: {
      auditoria: [
        evento(1),
        evento(2, { usuario_id: null, unidade_id: null, acao: "precos.alterado", origem: "banco", alvo_tipo: null, alvo_id: null }),
        evento(3, { acao: "sessao.unidade_negada", usuario_id: "00000000-0000-4000-8000-0000000000b9", motivo: "sem vínculo" }),
        evento(4, { unidade_id: OUTRA }),
        evento(5, { ocorrido_em: new Date(Date.now() - 40 * 24 * HORA).toISOString() }),
      ],
      perfis_usuario: [{ id: ANA, nome: "Ana (teste)" }],
    },
  });
});
afterEach(() => { vi.restoreAllMocks(); });

describe("planilha da auditoria pela rota (FIN-009d)", () => {
  it("sem auditoria.ver na loja do turno: 403, sem ler nada", async () => {
    cenario.permissao = false;
    const r = await baixar();
    expect(r.status).toBe(403);
    expect(await r.text()).toBe("Sem permissão para exportar a auditoria.");
    expect(cenario.pedidos).toEqual([]);
  });

  it("a loja do turno e a rede, no período, do mais recente ao mais antigo; nada de outra loja nem de fora do período", async () => {
    const { r, linhas } = await folha("periodo=7");
    expect(r.headers.get("content-type")).toBe("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    expect(r.headers.get("content-disposition")).toBe('attachment; filename="ora5g-auditoria-7-dias-santa-candida-teste.xlsx"');
    expect(linhas[0]).toEqual(["Auditoria", "7 dias", "Santa Cândida (teste) e a rede"]);
    expect(linhas[1]?.[2]).toBe("3 registros");
    expect(linhas.slice(5).map((l) => [l[1], l[3] ?? null, l[4], l[5], l[7] ?? null, l[9] ?? null])).toEqual([
      ["Tentou entrar numa loja sem acesso", "Sim", "Pessoa de fora da sua equipe", "Santa Cândida (teste)", "venda-3", "sem vínculo"],
      ["Preço: alterado", null, "Sistema", "Rede", null, null],
      ["Venda: criado", null, "Ana (teste)", "Santa Cândida (teste)", "venda-1", null],
    ]);
    // o antes e o depois nunca saem
    expect(JSON.stringify(linhas)).not.toContain("fictício");
  });

  it("achado 18 (06/12): o nome de quem fez vem da nomes_da_equipe (o gerente lê o da equipe da loja, sem o perfil inteiro)", async () => {
    // A perfis_ler não dá ao gerente o perfil da colega; a função dá o nome. Quem ela não devolve continua de fora da equipe.
    cenario.tabelas.perfis_usuario = [];
    cenario.equipe = [{ id: ANA, nome: "Ana (teste)" }];
    const { linhas } = await folha("periodo=7");
    expect(linhas.slice(5).map((l) => l[4])).toEqual(["Pessoa de fora da sua equipe", "Sistema", "Ana (teste)"]);
    expect(cenario.pedidos.filter((p) => p.tabela === "perfis_usuario")).toEqual([]);
  });

  it("achado 18 (06/12): a tela também lê pela nomes_da_equipe o nome de quem fez, sem ler o perfil dos colegas", async () => {
    const BIA = "00000000-0000-4000-8000-0000000000b9";
    // A perfis_ler dá ao gerente só o próprio perfil (o da Ana, na tabela); a função dá também o nome da colega da loja. O cenário
    // só prova de onde vem o nome: na regra real, a função não devolveria a Bia deste evento (sem vínculo com a loja).
    cenario.equipe = [{ id: ANA, nome: "Ana (teste)" }, { id: BIA, nome: "Bia (teste)" }];
    const textoDe = (v: unknown): string => (Array.isArray(v) ? v.map(textoDe).join(" ")
      : typeof v === "string" || typeof v === "number" ? String(v) : isValidElement<Linha>(v) ? textoDe(v.props.children) : "");
    const t = textoDe(await Auditoria({ searchParams: Promise.resolve({ periodo: "7" }) })).replace(/\s+/g, " ");
    expect(t).toContain("Bia (teste)");
    expect(t).toContain("Ana (teste)");
    expect(t).not.toContain("Pessoa de fora da sua equipe");
    expect(cenario.pedidos.filter((p) => p.tabela === "perfis_usuario")).toEqual([]);
  });

  it("todas as linhas do período (a tela mostra 200), em páginas abaixo do teto da API", async () => {
    cenario.tabelas.auditoria = Array.from({ length: 1_500 }, (_, n) => evento(n + 1));
    const { linhas } = await folha("periodo=7");
    expect(linhas[1]?.[2]).toBe("1.500 registros");
    expect(linhas.slice(5)).toHaveLength(1_500);
    expect(cenario.pedidos.filter((p) => p.tabela === "auditoria").map((p) => [p.de, p.ate])).toEqual([[0, 499], [500, 999], [1000, 1499], [1500, 1999]]);
  });

  it("seleções da loja e sem unidade anterior registrada: filtra antes da página, sem outras lojas, negadas ou JSON", async () => {
    const selecao = (id: number, mudancas: Linha = {}) => evento(id, { acao: "sessao.unidade_selecionada", alvo_tipo: "unidade", alvo_id: LOJA, antes: null, ...mudancas });
    cenario.tabelas.auditoria = [
      ...Array.from({ length: 650 }, (_, n) => selecao(n + 1)),
      selecao(651, { antes: { unidade_id: LOJA } }),
      selecao(652, { antes: { unidade_id: OUTRA } }),
      selecao(653, { unidade_id: OUTRA }),
      selecao(654, { unidade_id: null }),
      ...Array.from({ length: 300 }, (_, n) => evento(n + 700, { acao: "sessao.unidade_negada" })),
    ];
    const { r, linhas } = await folha("periodo=7&acessos=primeiras&alertas=1");
    expect(r.headers.get("content-disposition")).toContain("-acessos-primeiras-");
    expect(linhas[0]).toEqual(["Auditoria", "7 dias", "Santa Cândida (teste)"]);
    expect(linhas[1]?.[2]).toBe("650 registros (Seleções sem unidade anterior registrada)");
    expect(linhas[2]?.[0]).toContain("Uma nova sessão ou seleções concorrentes podem gerar mais de um registro sem unidade anterior.");
    expect(linhas[2]?.[0]).toContain("Não é marcação de ponto nem de jornada");
    expect(linhas.slice(5)).toHaveLength(650);
    expect(linhas.slice(5).every((l) => l[2] === "sessao.unidade_selecionada")).toBe(true);
    expect(JSON.stringify(linhas)).not.toContain("Tentou entrar");
    expect(cenario.pedidos.filter((p) => p.tabela === "auditoria").map((p) => [p.de,p.ate])).toEqual([[0,499],[500,999],[650,1149]]);
    const todas = await folha("periodo=7&acessos=selecoes");
    expect(todas.linhas.slice(5)).toHaveLength(652);
    cenario.pedidos = [];
    const textoDe = (v: unknown): string => (Array.isArray(v) ? v.map(textoDe).join(" ")
      : typeof v === "string" || typeof v === "number" ? String(v) : isValidElement<Linha>(v) ? textoDe([v.props.titulo, v.props.subtitulo, v.props.children]) : "");
    const tela = textoDe(await Auditoria({ searchParams: Promise.resolve({ periodo: "7", acessos: "primeiras" }) }));
    expect(tela).toContain("200 registro(s)");
    expect(tela).toContain("Seleções registradas nesta loja do turno");
    expect(tela).toContain("seleções concorrentes");
    expect(tela).toContain("Não é marcação de ponto nem de jornada");
    expect(tela).not.toContain("Tentou entrar");
    expect(cenario.pedidos.filter((p) => p.tabela === "auditoria")).toEqual([{ tabela: "auditoria", de: 0, ate: 199 }]);
    cenario.falhaNaPagina = "auditoria";
    await expect(baixar("periodo=7&acessos=primeiras")).rejects.toThrow("auditoria_exportar");
  });

  it("entradas operacionais: somente fatos explícitos da loja, exporta com o rótulo correto",async()=>{
    cenario.tabelas.auditoria=[evento(1,{acao:"equipe.entrada_operacional",alvo_tipo:"entrada_operacional",alvo_id:"registro1"}), evento(2,{acao:"equipe.entrada_operacional",unidade_id:OUTRA}),evento(3,{acao:"sessao.unidade_selecionada"})];
    const {r,linhas}=await folha("periodo=7&acessos=entradas");
    expect(r.headers.get("content-disposition")).toContain("-acessos-entradas-");
    expect(linhas[1]?.[2]).toContain("Entradas operacionais");
    expect(linhas[2]?.[0]).toContain("Não comprova jornada");
    expect(linhas.slice(5)).toHaveLength(1);
    expect(linhas[5]?.[2]).toBe("equipe.entrada_operacional");
    cenario.permissao=false;
    expect((await baixar("acessos=entradas")).status).toBe(403);
  });

  it("sem permissão, nem a consulta de primeiras seleções lê o banco", async () => {
    cenario.permissao = false;
    expect((await baixar("acessos=primeiras")).status).toBe(403);
    await Auditoria({ searchParams: Promise.resolve({ acessos: "primeiras" }) });
    expect(cenario.pedidos).toEqual([]);
  });

  it("só os alertas, em CSV, com o nome do arquivo dizendo", async () => {
    const r = await baixar("periodo=7&alertas=1&formato=csv");
    expect(r.headers.get("content-disposition")).toBe('attachment; filename="ora5g-auditoria-7-dias-alertas-santa-candida-teste.csv"');
    const csv = await r.text();
    expect(csv).toContain("1 registro (só alertas)");
    expect(csv).toContain(";Tentou entrar numa loja sem acesso;sessao.unidade_negada;Sim;Pessoa de fora da sua equipe;");
    expect(csv).not.toContain("Venda: criado");
  });

  it("aceite de 09/12: os períodos da tela vêm na ordem Hoje, 7 dias, 30 dias (o Object.keys punha o 7 e o 30 antes)", async () => {
    const filtros: string[][] = [];
    const procurar = (v: unknown): void => {
      if (Array.isArray(v)) v.forEach(procurar);
      else if (isValidElement<Linha>(v)) {
        if (v.props.rotulo === "Período" && Array.isArray(v.props.opcoes)) filtros.push((v.props.opcoes as { rotulo: string }[]).map((o) => o.rotulo));
        Object.values(v.props).forEach(procurar);
      }
    };
    procurar(await Auditoria({ searchParams: Promise.resolve({}) }));
    expect(filtros).toEqual([["Hoje", "7 dias", "30 dias"]]);
  });

  it("a tela oferece a planilha do mesmo período e do mesmo filtro", async () => {
    const enderecos = async (parametros: Record<string, string | string[]>) => {
      const achados: unknown[] = [];
      const percorrer = (v: unknown): void => {
        if (Array.isArray(v)) v.forEach(percorrer);
        else if (isValidElement<Linha>(v)) {
          if (typeof v.type === "function" && v.type.name === "BaixarPlanilha") achados.push(v.props.endereco);
          Object.values(v.props).forEach(percorrer);
        }
      };
      percorrer(await Auditoria({ searchParams: Promise.resolve(parametros) }));
      return achados;
    };
    expect(await enderecos({})).toEqual(["/auditoria/exportar"]);
    expect(await enderecos({ periodo: "30", alertas: "1" })).toEqual(["/auditoria/exportar?periodo=30&alertas=1"]);
    expect(await enderecos({ periodo: "30", alertas: "1", acessos: "primeiras" })).toEqual(["/auditoria/exportar?periodo=30&acessos=primeiras"]);
    expect(await enderecos({ periodo: "30", alertas: "1", acessos: ["primeiras", "selecoes"] })).toEqual(["/auditoria/exportar?periodo=30&alertas=1"]);
    const duplicado = await folha("periodo=7&acessos=primeiras&acessos=selecoes&alertas=1");
    const normal = await folha("periodo=7&alertas=1");
    expect(duplicado.r.headers.get("content-disposition")).toBe(normal.r.headers.get("content-disposition"));
    expect(duplicado.linhas[1]).toEqual(normal.linhas[1]);
    expect(duplicado.linhas.slice(5)).toEqual(normal.linhas.slice(5));
  });

  it("uma página que falha ou os nomes que não se leram: nada de arquivo pela metade", async () => {
    cenario.tabelas.auditoria = Array.from({ length: 600 }, (_, n) => evento(n + 1));
    cenario.falhaNaPagina = "auditoria";
    await expect(baixar("periodo=7")).rejects.toThrow("auditoria_exportar");
    cenario.falhaNaPagina = "perfis_usuario";
    await expect(baixar("periodo=7")).rejects.toThrow("auditoria_exportar_pessoas");
  });
});
