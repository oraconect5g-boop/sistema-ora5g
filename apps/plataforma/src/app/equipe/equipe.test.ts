// /equipe (lote G5): o cartão "Pessoas por papel" com sessão e Supabase SIMULADOS, sem credencial nem
// rede: a pergunta vai ao banco por rede, só para quem cuida da equipe; o que a tela mostra com dados,
// sem a função no banco e em falha (nunca zero). A contagem está provada em
// packages/banco/src/equipe-por-papel.test.ts. Dados fictícios.
// TEC-equipe (ORA-ORG-002, DEC-U47): o técnico só em unidade de assistência, na tela e nas ações (convidar e vincular). A
// regra do banco está provada em packages/banco/src/acesso.test.ts (23514) e acesso-equipe.test.ts (22023).
import { isValidElement, type ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const ORG = "00000000-0000-4000-8000-0000000000a0";
const DONO = "00000000-0000-4000-8000-0000000000f0";
const LOJA = "00000000-0000-4000-8000-0000000000cc";
const ASSISTENCIA = "00000000-0000-4000-8000-0000000000ac";
const VENDEDORA = "00000000-0000-4000-8000-0000000000f1";

type Linha = Record<string, unknown>;
type Resposta = { data: unknown; error: null | { code: string } };
const cenario = vi.hoisted(() => ({
  permitido: true,
  porPapel: { data: null, error: null } as Resposta,
  chamadas: [] as { nome: string; argumentos: Record<string, unknown> }[],
  // A resposta das funções da equipe (convidar, vincular, encerrar) e a leitura das lojas pela ação.
  respostaDaAcao: { data: null, error: null } as Resposta,
  falhaNasUnidades: false,
  tabelasLidas: [] as string[],
}));

vi.mock("next/headers", () => ({ cookies: async () => ({ getAll: () => [], set: () => undefined }) }));
vi.mock("next/navigation", () => ({ redirect: (destino: string) => { throw new Error(`redirecionou para ${destino}`); } }));
const LOJA_FISICA = { id: LOJA, nome: "Santa Cândida (teste)", tipo: "loja_fisica", organizacao_id: ORG };
const UNIDADE_DE_ASSISTENCIA = { id: ASSISTENCIA, nome: "Assistência (teste)", tipo: "assistencia", organizacao_id: ORG };
const TABELAS: Record<string, Linha[]> = {
  vinculos: [
    { id: "v1", usuario_id: DONO, organizacao_id: ORG, papel: "dono", unidade_id: null },
    { id: "v2", usuario_id: VENDEDORA, organizacao_id: ORG, papel: "vendedor", unidade_id: LOJA },
  ],
  organizacoes: [{ id: ORG, nome: "Ora 5G (teste)" }],
  unidades: [LOJA_FISICA, UNIDADE_DE_ASSISTENCIA],
  perfis_usuario: [
    { id: DONO, nome: "Dono Teste", email: "dono@teste.invalid", status: "ativo", ultimo_acesso_em: null },
    { id: VENDEDORA, nome: "Vendedora Teste", email: "vendedora@teste.invalid", status: "ativo", ultimo_acesso_em: "2026-11-15T02:30:00Z" },
  ],
  convites: [],
};
class Consulta {
  constructor(private nome: string) {}
  select() { return this; }
  eq() { return this; }
  in() { return this; }
  lte() { return this; }
  or() { return this; }
  order() { return this; }
  limit() { return this; }
  then(resolver: (r: Resposta) => unknown) {
    if (this.nome === "unidades" && cenario.falhaNasUnidades) return Promise.resolve({ data: null, error: { code: "57014" } }).then(resolver);
    return Promise.resolve({ data: TABELAS[this.nome] ?? [], error: null }).then(resolver);
  }
}
const supabase = {
  from: (nome: string) => { cenario.tabelasLidas.push(nome); return new Consulta(nome); },
  rpc: async (nome: string, argumentos: Record<string, unknown> = {}) => {
    cenario.chamadas.push({ nome, argumentos });
    if (nome === "tem_permissao") return { data: cenario.permitido, error: null };
    if (nome === "equipe_por_papel") return cenario.porPapel;
    if (nome === "convidar_pessoa" || nome === "vincular_pessoa" || nome === "encerrar_vinculo") return cenario.respostaDaAcao;
    return { data: null, error: { code: "PGRST202" } };
  },
};
vi.mock("../../lib/acesso/sessao", () => ({
  FalhaDoServico: class FalhaDoServico extends Error {},
  obterSessao: async () => ({
    // VEL-b: as permissões vêm no molde da sessão, pela mesma regra do rpc simulado.
    molde: { permissoes: { has: () => Boolean(cenario.permitido) }, nome: null, vinculos: [], pendencias: { aprovacoes: 0, notas: 0 } },
    usuario: { id: DONO },
    situacao: { usuario_ativo: true, sessao_no_turno: true, unidade_id: LOJA, unidade_nome: "Santa Cândida (teste)", turno_termina_em: "2026-11-13T23:00:00Z" },
    supabase,
  }),
}));

import { convidar, encerrarVinculo, vincular } from "./acoes";
import Equipe from "./page";

const APRESENTACAO = new Set(["PessoasPorPapel", "EstadoDoPainel"]);
type Elemento = { tipo: string; props: Linha };
function percorrer(v: unknown, elemento: (e: Elemento) => void, folha: (t: string) => void): void {
  if (Array.isArray(v)) for (const x of v) percorrer(x, elemento, folha);
  else if (typeof v === "string" || typeof v === "number") folha(String(v));
  else if (isValidElement<Linha>(v)) {
    const tipo = typeof v.type === "string" ? v.type : typeof v.type === "function" ? v.type.name : "";
    if (typeof v.type === "function" && APRESENTACAO.has(tipo)) percorrer((v.type as (p: unknown) => unknown)(v.props), elemento, folha);
    else {
      elemento({ tipo, props: v.props });
      percorrer(tipo === "MoldeReal" ? v.props.children : Object.values(v.props), elemento, folha);
    }
  } else if (v && typeof v === "object" && !("$$typeof" in v)) percorrer(Object.values(v), elemento, folha);
}
async function pagina() {
  const pedacos: string[] = [];
  const elementos: Elemento[] = [];
  percorrer(await Equipe({ searchParams: Promise.resolve({}) }) as ReactElement, (e) => elementos.push(e), (t) => pedacos.push(t));
  const cartao = elementos.find((e) => e.tipo === "Cartao" && e.props.titulo === "Pessoas por papel");
  const dentro: Elemento[] = [];
  const textos: string[] = [];
  if (cartao) percorrer(cartao.props.children, (e) => dentro.push(e), (t) => textos.push(t));
  return {
    texto: pedacos.join(" ").replace(/\s+/g, " "),
    cartao: cartao ? { texto: textos.join(" ").replace(/\s+/g, " "), doTipo: (tipo: string) => dentro.filter((e) => e.tipo === tipo).map((e) => e.props) } : null,
    chamadas: (nome: string) => cenario.chamadas.filter((c) => c.nome === nome).map((c) => c.argumentos),
    elementos,
  };
}
const errosRegistrados = () => vi.mocked(console.error).mock.calls;
const chamadasDe = (nome: string) => cenario.chamadas.filter((c) => c.nome === nome).map((c) => c.argumentos);
async function destino(acao: Promise<unknown>) {
  try { await acao; } catch (e) { return (e as Error).message.replace("redirecionou para ", ""); }
  throw new Error("não redirecionou");
}
function formulario(campos: Record<string, string | string[]>) {
  const f = new FormData();
  for (const [k, v] of Object.entries(campos)) for (const x of [v].flat()) f.append(k, x);
  return f;
}
const MOTIVO = "Login próprio do técnico (teste)";
const convite = (papel: string, unidades: string[]) =>
  formulario({ organizacao: ORG, nome: "Técnico Teste", email: "tecnico@teste.invalid", papel, unidades, motivo: MOTIVO });
const vinculo = (papel: string, unidade: string) => formulario({ usuario: VENDEDORA, organizacao: ORG, papel, unidade, motivo: MOTIVO });

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  TABELAS.unidades = [LOJA_FISICA, UNIDADE_DE_ASSISTENCIA];
  Object.assign(cenario, {
    permitido: true, chamadas: [], respostaDaAcao: { data: "00000000-0000-4000-8000-0000000000e0", error: null }, falhaNasUnidades: false, tabelasLidas: [],
    porPapel: { data: { pessoas: 8, bloqueadas: 1, papeis: [{ papel: "dono", pessoas: 2, bloqueadas: 0 }, { papel: "gerente", pessoas: 1, bloqueadas: 0 }, { papel: "vendedor", pessoas: 6, bloqueadas: 1 }] }, error: null },
  });
});
afterEach(() => { vi.restoreAllMocks(); });

describe("/equipe: pessoas por papel (G5)", () => {
  it("última seleção da conta em São Paulo, não um ponto por vínculo", async () => {
    const p = await pagina();
    expect(p.texto).toContain("Última seleção de loja registrada: 14/11/2026 23:30");
    expect(p.texto).toContain("Sem seleção registrada");
    expect(p.texto).toContain("A última seleção é da conta, não de cada vínculo");
    expect(p.texto).not.toContain("nunca entrou");
  });
  it("uma pergunta por rede; o total, cada papel conhecido (zero também) e as bloqueadas", async () => {
    const p = await pagina();
    expect(p.chamadas("equipe_por_papel")).toEqual([{ p_organizacao: ORG }]);
    expect(p.cartao?.doTipo("p")[0]?.children).toBe("8");
    expect(p.cartao?.texto).toContain("pessoas com acesso · 1 bloqueada (o acesso segue registrado, mas não entra)");
    const barras = p.cartao?.doTipo("BarrasHorizontais")[0] as { dados: { rotulo: string; valor: number; detalhe?: string }[]; maximo: number };
    expect(barras.maximo).toBe(8);
    expect(barras.dados.map((d) => [d.rotulo, d.valor, d.detalhe])).toEqual([
      ["Donos", 2, undefined], ["Administradores", 0, undefined], ["Gerentes", 1, undefined], ["Vendedores", 6, "1 bloqueada"], ["Técnicos", 0, undefined],
    ]);
    expect((p.cartao?.doTipo("TabelaDoGrafico")[0] as { linhas: string[][] }).linhas[3]).toEqual(["Vendedores", "6", "1"]);
  });

  it("sem a função no banco ou em falha: o cartão diz por quê, sem número; o resto da equipe continua", async () => {
    cenario.porPapel = { data: null, error: { code: "PGRST202" } };
    let p = await pagina();
    expect(p.cartao?.texto).toContain("Indisponível neste ambiente");
    expect(p.cartao?.texto).toContain("a contagem da equipe (migration equipe_por_papel)");
    expect(p.cartao?.doTipo("BarrasHorizontais")).toEqual([]);
    expect(p.texto).toContain("Convidar pessoa");
    cenario.porPapel = { data: null, error: { code: "57014" } };
    p = await pagina();
    expect(p.cartao?.texto).toContain("Não foi possível ler agora");
    expect(errosRegistrados()).toContainEqual(["equipe: falha ao consultar equipe_por_papel", { codigo: "57014" }]);
    cenario.porPapel = { data: { pessoas: 3, bloqueadas: 0, papeis: [{ papel: "vendedor", pessoas: 1, bloqueadas: 0 }] }, error: null };
    expect((await pagina()).cartao?.texto).toContain("Não foi possível ler agora");
  });

  it("FIN-009d: a planilha da equipe e dos acessos, no Excel ou em CSV, no alto da tela", async () => {
    const elementos: Elemento[] = [];
    percorrer(await Equipe({ searchParams: Promise.resolve({}) }) as ReactElement, (e) => elementos.push(e), () => undefined);
    expect(elementos.filter((e) => e.tipo === "BaixarPlanilha").map((e) => e.props)).toEqual([{ endereco: "/equipe/exportar", rotulo: "Baixar planilha" }]);
  });

  it("quem não cuida da equipe não chega à contagem", async () => {
    cenario.permitido = false;
    const p = await pagina();
    expect(p.chamadas("equipe_por_papel")).toEqual([]);
    expect(p.cartao).toBeNull();
    expect(p.texto).toContain("Sem permissão");
  });
});

describe("/equipe: o técnico só entra em unidade de assistência (TEC-equipe, DEC-U47)", () => {
  it("a tela diz a regra e marca as unidades de assistência, no convite e no 'Dar mais uma loja ou função'", async () => {
    const p = await pagina();
    expect(p.texto).toContain("Técnico: só unidade de assistência.");
    expect(p.elementos.filter((e) => e.tipo === "span" && e.props.children === "(assistência)")).toHaveLength(1);
    const opcoes = p.elementos.filter((e) => e.tipo === "option").map((e) => [e.props.value, e.props.children]);
    expect(opcoes).toContainEqual([ASSISTENCIA, "Assistência (teste) (assistência)"]);
    expect(opcoes).toContainEqual([LOJA, "Santa Cândida (teste)"]);
    expect(p.texto).toContain("técnico só em assistência");
    expect(p.texto).not.toContain("Nenhuma unidade de assistência ativa");
  });

  it("sem unidade de assistência ativa na rede, a tela avisa e leva a Lojas da rede", async () => {
    TABELAS.unidades = [LOJA_FISICA];
    const p = await pagina();
    expect(p.texto).toContain("Nenhuma unidade de assistência ativa nesta rede: o técnico só entra numa delas.");
    expect(p.elementos.filter((e) => e.props.href === "/lojas").map((e) => e.props.children)).toEqual(["Cadastrar em Lojas da rede"]);
    expect(p.elementos.filter((e) => e.tipo === "span" && e.props.children === "(assistência)")).toEqual([]);
  });

  it("técnico numa loja que não é de assistência: a mensagem certa, sem chamar a função do banco", async () => {
    expect(await destino(convidar(convite("tecnico", [LOJA])))).toBe("/equipe?erro=tecnico_assistencia");
    expect(await destino(convidar(convite("tecnico", [ASSISTENCIA, LOJA])))).toBe("/equipe?erro=tecnico_assistencia");
    expect(await destino(vincular(vinculo("tecnico", LOJA)))).toBe("/equipe?erro=tecnico_assistencia");
    expect(chamadasDe("convidar_pessoa")).toEqual([]);
    expect(chamadasDe("vincular_pessoa")).toEqual([]);
  });

  it("técnico na unidade de assistência: o banco decide, com os mesmos dados de antes", async () => {
    expect(await destino(convidar(convite("tecnico", [ASSISTENCIA])))).toBe("/equipe?ok=convite");
    expect(chamadasDe("convidar_pessoa")).toEqual([{
      p_organizacao: ORG, p_nome: "Técnico Teste", p_email: "tecnico@teste.invalid", p_papel: "tecnico", p_unidades: [ASSISTENCIA], p_motivo: MOTIVO,
    }]);
    expect(await destino(vincular(vinculo("tecnico", ASSISTENCIA)))).toBe("/equipe?ok=vinculo");
    expect(chamadasDe("vincular_pessoa")).toEqual([{ p_usuario: VENDEDORA, p_organizacao: ORG, p_papel: "tecnico", p_unidade: ASSISTENCIA, p_motivo: MOTIVO }]);
  });

  it("loja que a leitura não trouxe é 'dados'; leitura que falha é 'falha'; nos dois casos o banco não é chamado", async () => {
    expect(await destino(convidar(convite("tecnico", ["00000000-0000-4000-8000-0000000000dd"])))).toBe("/equipe?erro=dados");
    cenario.falhaNasUnidades = true;
    expect(await destino(convidar(convite("tecnico", [ASSISTENCIA])))).toBe("/equipe?erro=falha");
    expect(await destino(vincular(vinculo("tecnico", ASSISTENCIA)))).toBe("/equipe?erro=falha");
    expect(cenario.chamadas.map((c) => c.nome)).toEqual([]);
  });

  it("as outras funções não leem o tipo das lojas e seguem como antes", async () => {
    cenario.falhaNasUnidades = true;
    expect(await destino(convidar(convite("vendedor", [LOJA])))).toBe("/equipe?ok=convite");
    expect(await destino(vincular(vinculo("gerente", LOJA)))).toBe("/equipe?ok=vinculo");
    expect(cenario.tabelasLidas).toEqual([]);
  });

  it("a recusa que vem do banco: a do técnico vira a mensagem nova; o 'último dono' só ao encerrar", async () => {
    cenario.respostaDaAcao = { data: null, error: { code: "22023" } };
    expect(await destino(convidar(convite("tecnico", [ASSISTENCIA])))).toBe("/equipe?erro=tecnico_assistencia");
    expect(await destino(convidar(convite("vendedor", [LOJA])))).toBe("/equipe?erro=dados");
    cenario.respostaDaAcao = { data: null, error: { code: "23514" } };
    expect(await destino(vincular(vinculo("tecnico", ASSISTENCIA)))).toBe("/equipe?erro=tecnico_assistencia");
    expect(await destino(vincular(vinculo("vendedor", LOJA)))).toBe("/equipe?erro=tecnico_assistencia");
    expect(await destino(encerrarVinculo(formulario({ vinculo: "00000000-0000-4000-8000-0000000000b1", motivo: MOTIVO })))).toBe("/equipe?erro=ultimo_dono");
    cenario.respostaDaAcao = { data: null, error: { code: "OR033" } };
    expect(await destino(vincular(vinculo("tecnico", ASSISTENCIA)))).toBe("/conta/confirmar?volta=%2Fequipe");
    // J01 (27/12): encerrar com o caixa aberto (55000) tem orientação própria; OR033 segue pedindo a senha.
    const encerrar = () => encerrarVinculo(formulario({ vinculo: "00000000-0000-4000-8000-0000000000b1", motivo: MOTIVO }));
    expect(await destino(encerrar())).toBe("/conta/confirmar?volta=%2Fequipe");
    cenario.respostaDaAcao = { data: null, error: { code: "55000" } };
    expect(await destino(encerrar())).toBe("/equipe?erro=caixa_vinculo_aberto");
  });
});
