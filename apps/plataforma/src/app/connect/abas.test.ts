// As abas da Ora Connect no formato da demonstração (lote CONNECT-m), com a sessão e o Supabase SIMULADOS: nenhuma credencial;
// linhas, nomes e links FICTÍCIOS. O banco (quem registra, quem vê, a produção) tem os testes em packages/banco; aqui, o que
// cada papel vê em cada aba, os filtros da lista e para onde cada formulário volta.
import { isValidElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Linha = Record<string, unknown>;
const cenario = vi.hoisted(() => ({
  permissoes: new Set<string>(),
  vinculos: [] as { papel: string; escopo: string; unidade_id: string | null }[],
  tabelas: {} as Record<string, Record<string, unknown>[]>,
  painel: null as unknown,
  rpc: [] as { nome: string; argumentos: Record<string, unknown> }[],
  erroDaRpc: null as null | { code: string },
  /** Achado 18 (06/12): o que a nomes_da_equipe devolve quando difere dos perfis da tabela (null: os mesmos) e as tabelas lidas. */
  equipe: null as Linha[] | null,
  lidas: [] as string[],
  /** T3e: o id da operação que o connect_registrar devolve (null: sem id, como o banco de antes). */
  idRegistrado: null as string | null,
  /** T3f: o preço vigente (precos_vigentes) de cada variação nesta loja; a que não está aqui não tem preço. */
  precos: {} as Record<string, number>,
  condicao: {} as Linha,
  pixCotacao: null as Linha|null,
  pixEstado: null as Linha|null,
  pixMinhas: {itens:[],proximo:null,detalhe:null} as Linha|null,
  loja: "loja",
}));
vi.mock("next/headers", () => ({ cookies: async () => ({ getAll: () => [], set: () => undefined }) }));
vi.mock("next/navigation", () => ({
  redirect: (destino: string) => { throw new Error(`redirecionou para ${destino}`); },
  useRouter: () => ({ refresh: () => undefined }),
}));
// Os filtros do PostgREST que as telas usam; campo de tabela ligada ("vendas.situacao") não filtra aqui.
class Consulta {
  linhas: Linha[];
  contar = false;
  total: number | null = null;
  ordens: { campo: string; crescente: boolean }[] = [];
  constructor(linhas: Linha[]) { this.linhas = [...linhas]; }
  private filtrar(campo: string, passa: (v: unknown) => boolean) { this.linhas = this.linhas.filter((l) => !(campo in l) || passa(l[campo])); return this; }
  select(_colunas?: string, opcoes?: { count?: string }) { this.contar = opcoes?.count === "exact"; return this; }
  // A ordem só vale com o range (a fila do Pix, AUD-f); sem ele, a tela já ordena o que lê.
  order(campo: string, opcoes?: { ascending?: boolean }) { this.ordens.push({ campo, crescente: opcoes?.ascending !== false }); return this; }
  range(de: number, ate: number) {
    this.total = this.linhas.length;
    const chave = (l: Linha) => this.ordens.map((o) => String(l[o.campo] ?? ""));
    this.linhas.sort((a, b) => {
      for (const [i, o] of this.ordens.entries()) {
        const [x, y] = [chave(a)[i] ?? "", chave(b)[i] ?? ""];
        if (x !== y) return (x < y ? -1 : 1) * (o.crescente ? 1 : -1);
      }
      return 0;
    });
    this.linhas = this.linhas.slice(de, ate + 1);
    return this;
  }
  is(campo: string, valor: unknown) { return this.filtrar(campo, (v) => v === valor); }
  limit(n: number) { this.linhas = this.linhas.slice(0, n); return this; }
  eq(campo: string, valor: unknown) {
    if (campo.startsWith("produtos.")) {
      const chave = campo.slice("produtos.".length);
      this.linhas = this.linhas.filter(l => (l.produtos as Linha | undefined)?.[chave] === valor);
      return this;
    }
    if (campo === "organizacao_id") { this.linhas = this.linhas.filter(l => l[campo] === valor); return this; }
    return this.filtrar(campo, (v) => v === valor);
  }
  in(campo: string, valores: unknown[]) { return this.filtrar(campo, (v) => valores.includes(v)); }
  like(campo: string, padrao: string) {
    const exp = new RegExp(`^${padrao.split("%").map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join(".*")}$`);
    return this.filtrar(campo, (v) => exp.test(String(v)));
  }
  not(campo: string) { return this.filtrar(campo, (v) => v !== null); }
  gte(campo: string, valor: string) { return this.filtrar(campo, (v) => new Date(String(v)) >= new Date(valor)); }
  lte(campo: string, valor: string) { return this.filtrar(campo, (v) => new Date(String(v)) <= new Date(valor)); }
  lt(campo: string, valor: string) { return this.filtrar(campo, (v) => new Date(String(v)) < new Date(valor)); }
  then(resolver: (r: { data: unknown; error: null; count?: number | null }) => unknown) {
    return Promise.resolve({ data: this.linhas, error: null, ...(this.contar ? { count: this.total ?? this.linhas.length } : {}) }).then(resolver);
  }
}
// AUD-f: a soma do banco (connect_somas_por) de mentira, pelas operações do cenário, com o mesmo RLS de mentira (quem não gere
// soma só as próprias) e as mesmas categorias da função do banco.
function somasFalsas(argumentos: Record<string, unknown>) {
  const dentro = (l: Linha) => new Date(String(l.criado_em)) >= new Date(String(argumentos.p_inicio)) && new Date(String(l.criado_em)) <= new Date(String(argumentos.p_fim));
  const visiveis = (cenario.tabelas.connect_operacoes ?? []).filter((l) => (cenario.permissoes.has("connect.gerir") || l.vendedor_id === "eu") && dentro(l)
    && (!argumentos.p_unidade || l.unidade_id === argumentos.p_unidade) && (!argumentos.p_vendedor || l.vendedor_id === argumentos.p_vendedor));
  const grupos = new Map<string, Record<string, number | string>>();
  for (const l of visiveis) {
    const chave = `${String(l.vendedor_id)}|${String(l.unidade_id)}`;
    const g = grupos.get(chave) ?? { vendedor_id: String(l.vendedor_id), unidade_id: String(l.unidade_id), operacoes: 0, ativacoes: 0, recargas: 0, portabilidades: 0,
      em_andamento: 0, sem_resultado: 0, nao_feitas: 0, valor_de_face_centavos: 0, recebido_centavos: 0 };
    const mais = (campo: string, v = 1) => { g[campo] = Number(g[campo]) + v; };
    mais("operacoes");
    if (l.situacao === "confirmada") {
      mais(l.tipo === "ativacao" ? "ativacoes" : l.tipo === "recarga" ? "recargas" : "portabilidades");
      if (l.tipo !== "portabilidade") mais("valor_de_face_centavos", Number(l.valor_face_centavos ?? 0));
      mais("recebido_centavos", Number(l.recebido_na_loja_centavos ?? 0));
    } else if (["registrada", "enviando", "aguardando_operadora"].includes(String(l.situacao))) mais("em_andamento");
    else if (["resultado_desconhecido", "erro_operadora"].includes(String(l.situacao))) mais("sem_resultado");
    else if (["recusada", "negada", "nao_recebida", "cancelada"].includes(String(l.situacao))) mais("nao_feitas");
    grupos.set(chave, g);
  }
  return [...grupos.values()];
}
const nomesFalsos = (argumentos: Record<string, unknown>) => (cenario.equipe ?? cenario.tabelas.perfis_usuario ?? [])
  .filter((p) => (argumentos.p_pessoas as string[]).includes(String(p.id))).map((p) => ({ id: p.id, nome: p.nome }));
const sessaoFicticia = {
  usuario: { id: "eu" },
  situacao: { usuario_ativo: true, sessao_no_turno: true, get unidade_id() { return cenario.loja; }, unidade_nome: "Santa Cândida (fictícia)", turno_termina_em: "2026-11-26T03:00:00Z" },
  get molde() { return { permissoes: cenario.permissoes, nome: "Pessoa (fictícia)", vinculos: cenario.vinculos, pendencias: { aprovacoes: 0, notas: 0 } }; },
  supabase: {
    // O RLS de connect_operacoes: quem não gere a Ora Connect vê só as próprias.
    from: (tabela: string) => {
      cenario.lidas.push(tabela);
      return new Consulta((cenario.tabelas[tabela] ?? []).filter((l) => tabela !== "connect_operacoes" || cenario.permissoes.has("connect.gerir") || l.vendedor_id === "eu"));
    },
    rpc: async (nome: string, argumentos: Record<string, unknown>) => {
      cenario.rpc.push({ nome, argumentos });
      if (nome === "connect_definir_condicao") return { data: cenario.erroDaRpc ? null : argumentos.p_chave, error: cenario.erroDaRpc };
      if (nome === "connect_condicao_do_plano") return { data: cenario.erroDaRpc ? null : [cenario.condicao], error: cenario.erroDaRpc };
      if (nome === "connect_pix_mensal_cotacao") return {data:cenario.pixCotacao,error:cenario.erroDaRpc};
      if (nome === "connect_pix_mensal_minhas") return {data:cenario.pixMinhas,error:cenario.erroDaRpc};
      if (nome === "connect_pix_mensal_estado") return {data:cenario.pixEstado,error:cenario.erroDaRpc};
      if (nome === "connect_somas_por") return { data: somasFalsas(argumentos), error: null };
      // Achado 18 (06/12): o nome de quem fez cada operação vem da nomes_da_equipe (só id e nome), aqui dos perfis fictícios.
      if (nome === "nomes_da_equipe") return { data: nomesFalsos(argumentos), error: null };
      if (nome === "connect_registrar" && !cenario.erroDaRpc) return { data: cenario.idRegistrado, error: null };
      if (nome === "precos_vigentes" && !cenario.erroDaRpc) {
        return { data: (argumentos.p_variantes as string[]).flatMap((id) => (id in cenario.precos ? [{ variante_id: id, preco_centavos: cenario.precos[id] }] : [])), error: null };
      }
      return nome === "connect_painel" ? { data: cenario.painel, error: null } : { data: null, error: cenario.erroDaRpc };
    },
  },
};
vi.mock("../../lib/acesso/sessao", () => ({
  FalhaDoServico: class extends Error { constructor(m: string) { super(`falha: ${m}`); } },
  obterSessao: async () => sessaoFicticia,
}));

import { FUNCOES_NOGLE } from "../../integracoes/nogle/catalogo";
import { cancelarPixMensal, pedirPixMensal, definirCondicaoDoPlano, encerrarRecargaNaoPaga, habilitarOperacao, registrarOperacao } from "./acoes";
import AtivarChip from "./ativar/page";
import { ABAS_DA_CONNECT, abasVisiveis, CabecalhoConnect } from "./CabecalhoConnect";
import Integracao from "./integracao/page";
import { filtroDaLista, horaOuDia, naLista } from "./lista";
import { PagamentoDaNogle } from "./PagamentoDaNogle";
import Connect from "./page";
import Portabilidade from "./portabilidade/page";
import Recarga from "./recarga/page";

// O texto da tela: os componentes são chamados (os com estado ficam pelas propriedades).
function texto(v: unknown): string {
  if (Array.isArray(v)) return v.map(texto).join(" ");
  if (typeof v === "string" || typeof v === "number") return String(v);
  if (isValidElement<Linha>(v)) {
    if (typeof v.type === "function" && /^[A-Z]/.test((v.type as { name?: string }).name ?? "")) {
      try { return texto((v.type as (p: unknown) => unknown)(v.props)); } catch { /* componente com estado: lê as propriedades */ }
    }
    return Object.values(v.props).map(texto).join(" ");
  }
  if (v && typeof v === "object") return Object.values(v).map(texto).join(" ");
  return "";
}
// Os elementos da árvore sem chamar os componentes: as propriedades de cada um, pelo nome.
function elementos(v: unknown, nome: string): Linha[] {
  const achados: Linha[] = [];
  const andar = (x: unknown): void => {
    if (Array.isArray(x)) x.forEach(andar);
    else if (isValidElement<Linha>(x)) {
      if (typeof x.type === "function" && (x.type as { name?: string }).name === nome) achados.push(x.props);
      Object.values(x.props).forEach(andar);
    } else if (x && typeof x === "object" && !("$$typeof" in x)) Object.values(x).forEach(andar);
  };
  andar(v);
  return achados;
}
/** As propriedades do elemento da árvore com este id (sem chamar os componentes). */
function porId(v: unknown, id: string): Linha | null {
  let achado: Linha | null = null;
  const andar = (x: unknown): void => {
    if (achado) return;
    if (Array.isArray(x)) x.forEach(andar);
    else if (isValidElement<Linha>(x)) {
      if (x.props.id === id) achado = x.props;
      else Object.values(x.props).forEach(andar);
    } else if (x && typeof x === "object" && !("$$typeof" in x)) Object.values(x).forEach(andar);
  };
  andar(v);
  return achado;
}
// As etiquetas do HTML (form, input) da árvore, sem chamar os componentes: as propriedades de cada uma.
function etiquetas(v: unknown, tipo: string): Linha[] {
  const achados: Linha[] = [];
  const andar = (x: unknown): void => {
    if (Array.isArray(x)) x.forEach(andar);
    else if (isValidElement<Linha>(x)) {
      if (x.type === tipo) achados.push(x.props);
      Object.values(x.props).forEach(andar);
    } else if (x && typeof x === "object" && !("$$typeof" in x)) Object.values(x).forEach(andar);
  };
  andar(v);
  return achados;
}
const limpo = (t: string) => t.replace(/\s+/g, " ");
/** As contagens do filtro da lista (o último filtro da tela: o primeiro, quando há, é o do período). */
const contagens = (arvore: unknown) => Object.fromEntries(((elementos(arvore, "FiltroSegmentado").at(-1)?.opcoes ?? []) as { rotulo: string; contagem?: number }[]).map((o) => [o.rotulo, o.contagem]));
const emOrdem = (t: string, ...partes: string[]) => expect(t).toMatch(new RegExp(partes.map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join(".*?")));
const pagina = async (tela: (p: never) => Promise<unknown>, busca: Record<string, string> = {}) => limpo(texto(await tela({ searchParams: Promise.resolve(busca) } as never)));

const VENDEDOR = ["connect.operar", "venda.registrar"];
const GERENTE = ["connect.operar", "connect.gerir", "custo.ver", "venda.registrar"];
const AGORA = new Date("2026-11-25T15:00:00Z"); // 12h em Brasília
const OPERACAO = {
  unidade_id: "loja", iccid: null, esim: false, linha_doadora: null, recebido_na_loja_centavos: null, venda_item_id: null, cliente_nome: null,
  documento_mascarado: null, link_pagamento: null, link_esim: null, numero_ativado: null, mensagem_operadora: null, evidencia: null, motivo_resolucao: null,
  id_externo: null, pix_copia_cola: null, pagamento_confirmado_em: null, esim_codigo: null,
};
const OPERACOES = [
  { ...OPERACAO, id: "op1", numero: 1, tipo: "recarga", situacao: "confirmada", vendedor_id: "v1", metodo_pagamento: "LINK", linha: "41999998888", plano_nome: "10 GB",
    valor_face_centavos: 2_000, recebido_na_loja_centavos: 2_000, venda_item_id: "vi1", criado_em: "2026-11-25T14:30:00Z" },
  { ...OPERACAO, id: "op2", numero: 2, tipo: "ativacao", situacao: "aguardando_operadora", vendedor_id: "eu", metodo_pagamento: "LINK", linha: null, esim: true,
    plano_nome: "10 GB", valor_face_centavos: 2_000, link_pagamento: "https://pagamento.exemplo/cliente", criado_em: "2026-11-25T13:00:00Z" },
  { ...OPERACAO, id: "op3", numero: 3, tipo: "ativacao", situacao: "resultado_desconhecido", vendedor_id: "v1", metodo_pagamento: "SALDO", linha: null,
    iccid: "8955170110000000016", plano_nome: "10 GB", valor_face_centavos: 2_000, criado_em: "2026-11-20T18:00:00Z" },
  { ...OPERACAO, id: "op4", numero: 4, tipo: "portabilidade", situacao: "recusada", vendedor_id: "v1", metodo_pagamento: null, linha: "41999997777",
    linha_doadora: "41988887777", plano_nome: null, valor_face_centavos: null, criado_em: "2026-11-24T12:00:00Z" },
  { ...OPERACAO, id: "op5", numero: 5, tipo: "recarga", situacao: "aguardando_operadora", vendedor_id: "v1", metodo_pagamento: "LINK", linha: "41999996666",
    plano_nome: "20 GB", valor_face_centavos: 3_000, recebido_na_loja_centavos: 3_000, venda_item_id: "vi2", link_pagamento: "https://pagamento.exemplo/loja",
    criado_em: "2026-11-25T14:00:00Z", unidades: { nome: "Santa Cândida (fictícia)" } },
];
const TOTAIS = { chips: 3, ativacoes: 0, portabilidades: 0, recargas: 1, por_evidencia: 1, por_revisao: 0, valor_face_recargas: 2_000, em_andamento: 2, sem_resultado: 1, debito: 1_900, lojas_sem_custo: 0 };

beforeEach(() => {
  vi.useFakeTimers({ now: AGORA, toFake: ["Date"] });
  cenario.permissoes = new Set(GERENTE);
  cenario.vinculos = [{ papel: "gerente", escopo: "unidade", unidade_id: "loja" }];
  cenario.tabelas = {
    connect_operacoes: OPERACOES,
    connect_operacoes_custos: [{ operacao_id: "op1", valor_debitado_centavos: 1_900 }],
    perfis_usuario: [{ id: "eu", nome: "Gerente (fictícia)" }, { id: "v1", nome: "Vendedora (fictícia)" }],
    unidades: [{ id: "loja", organizacao_id: "rede", status: "ativa" }],
    connect_habilitacoes: [{ tipo: "ativacao", habilitada: true }, { tipo: "recarga", habilitada: true }, { tipo: "portabilidade", habilitada: false }].map(h => ({ ...h, organizacao_id: "rede" })),
    connect_referencias: [
      { tipo: "plano", codigo: "1718", nome: "10 GB", uf: null, valor_centavos: 2_000 }, { tipo: "plano", codigo: "1719", nome: "20 GB", uf: null, valor_centavos: 3_000 },
      { tipo: "ddd", codigo: "41", nome: "41", uf: "PR", valor_centavos: null }, { tipo: "cidade", codigo: "4106902", nome: "Curitiba", uf: "PR", valor_centavos: null },
      { tipo: "operadora", codigo: "1", nome: "Operadora A (fictícia)", uf: null, valor_centavos: null },
    ],
    venda_itens: [],
  };
  cenario.tabelas.connect_referencias = cenario.tabelas.connect_referencias!.map(r => ({ ...r, organizacao_id: "rede", ativo: true }));
  cenario.painel = { totais: TOTAIS, periodos: [] };
  cenario.rpc = [];
  cenario.erroDaRpc = null;
  cenario.equipe = null;
  cenario.lidas = [];
  cenario.idRegistrado = null;
  cenario.precos = {};
  cenario.condicao = { pode_definir: false, valor_centavos: null };
  cenario.loja = "loja";
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); cenario.pixCotacao=null; cenario.pixEstado=null; cenario.pixMinhas={itens:[],proximo:null,detalhe:null}; });

describe("as abas no topo (CONNECT-m)", () => {
  it("cada papel vê as suas abas, na ordem da demonstração", () => {
    expect(abasVisiveis({ opera: true, gere: false, integra: false })).toEqual(["operacoes", "ativar", "linha", "recarga", "portabilidade", "chips", "carteira"]);
    expect(abasVisiveis({ opera: true, gere: true, integra: false })).toEqual(Object.keys(ABAS_DA_CONNECT));
    expect(abasVisiveis({ opera: false, gere: true, integra: false })).toEqual(["operacoes", "linha", "portabilidade", "atendimento", "chips", "carteira", "integracao"]);
    expect(abasVisiveis({ opera: false, gere: false, integra: true })).toEqual(["operacoes", "chips", "integracao"]);
    expect(abasVisiveis({ opera: false, gere: false, integra: false })).toEqual(["operacoes"]);
  });

  it("toda função oficial da Nogle aparece numa aba, e cada aba tem o seu endereço", () => {
    for (const fn of FUNCOES_NOGLE) expect(ABAS_DA_CONNECT[fn.aba].rotulo, fn.nome).toBeTruthy();
    const enderecos = Object.values(ABAS_DA_CONNECT).map((a) => a.href);
    expect(new Set(enderecos).size).toBe(enderecos.length);
  });

  it("o cabeçalho: a aba atual marcada, o título da aba e o Vender chip só para quem opera e vende", () => {
    cenario.permissoes = new Set(VENDEDOR);
    let cabecalho = CabecalhoConnect({ sessao: sessaoFicticia as never, aba: "recarga", titulo: "Recarga do plano" });
    const abas = elementos(cabecalho, "FiltroSegmentado")[0]?.opcoes as { href: string; rotulo: string; ativo: boolean }[];
    expect(abas.filter((a) => a.ativo).map((a) => a.rotulo)).toEqual(["Recarga"]);
    expect(abas.map((a) => a.href)).toEqual(["/connect", "/connect/ativar", "/connect/linha", "/connect/recarga", "/connect/portabilidade", "/connect/chips", "/connect/carteira"]);
    expect(elementos(cabecalho, "BotaoLink")[0]).toMatchObject({ href: "/vender?q=chip" });
    emOrdem(limpo(texto(cabecalho)), "Santa Cândida (fictícia)", "Ora Connect", "Vender chip", "Recarga do plano");
    cenario.permissoes = new Set(["connect.operar"]);
    cabecalho = CabecalhoConnect({ sessao: sessaoFicticia as never, aba: "operacoes" });
    expect(elementos(cabecalho, "BotaoLink")).toEqual([]);
    cenario.permissoes = new Set(["venda.registrar"]);
    expect(elementos(CabecalhoConnect({ sessao: sessaoFicticia as never, aba: "operacoes" }), "FiltroSegmentado")).toEqual([]);
  });
});

describe("a lista de operações", () => {
  it("os filtros pela situação; o que não é filtro volta para Todas", () => {
    expect(["aguardando", "confirmadas", "falharam", "todas", "x", "__proto__", null].map((v) => filtroDaLista(v))).toEqual(["aguardando", "confirmadas", "falharam", "todas", "todas", "todas", "todas"]);
    expect(naLista("todas", "qualquer")).toBe(true);
    expect(["registrada", "enviando", "aguardando_operadora", "resultado_desconhecido", "confirmada"].map((s) => naLista("aguardando", s))).toEqual([true, true, true, true, false]);
    expect(["recusada", "negada", "erro_operadora", "nao_recebida", "cancelada"].map((s) => naLista("falharam", s))).toEqual([true, true, true, true, false]);
  });

  it("a hora em Brasília, se é do mesmo dia; se não, o dia", () => {
    const tarde = new Date("2026-11-26T02:30:00Z"); // 23h30 de 25/11 em Brasília
    expect(horaOuDia("2026-11-26T01:00:00Z", tarde)).toBe("22:00");
    expect(horaOuDia("2026-11-25T02:00:00Z", tarde)).toBe("24/11");
    expect(horaOuDia("2025-11-25T15:00:00Z", tarde)).toBe("25/11");
  });
});

describe("a aba Operações do dia", () => {
  it("quem gere: os 4 cartões, o Pix que a loja paga, as operações de hoje com as abertas de antes, os filtros e a produção por vendedor", async () => {
    const t = await pagina(Connect);
    emOrdem(t, "Chips vendidos", "3", "Ativações confirmadas", "0", "3 operações ainda sem confirmação", "Portabilidades", "Recargas", "1", "R$ 20,00 em valor de face (não é receita)");
    emOrdem(t, "Pix da Nogle para a loja pagar", "Nº 5 · Recarga · 20 GB · Santa Cândida (fictícia)", "recebido na loja R$ 30,00", "Abrir a página de pagamento da Nogle");
    emOrdem(t, "Operações de hoje", "com 1 aberta de antes");
    expect(contagens(await Connect({ searchParams: Promise.resolve({}) } as never))).toEqual({ Todas: 4, Aguardando: 3, Confirmadas: 1, Falharam: 0 });
    // A mais nova primeiro; a aberta de antes no fim, com o dia; a de ontem já terminada fica de fora.
    emOrdem(t, "11:30", "Recarga · (41) 99999-8888", "Nº 1 · Vendedora (fictícia) · 10 GB · R$ 20,00", "Confirmada", "debitado da carteira R$ 19,00",
      "11:00", "Recarga · (41) 99999-6666", "Nº 5 · Vendedora (fictícia)", "Aceita pela Nogle", "Pagamento da Nogle: a loja paga",
      "10:00", "Ativação de chip · eSIM", "Nº 2 · Gerente (fictícia)", "Pagamento da Nogle: o cliente paga agora",
      "20/11", "Ativação de chip", "Nº 3 · Vendedora (fictícia)", "Resultado desconhecido", "ICCID 8955170110000000016", "Registrar decisão");
    expect(t).not.toContain("Nº 4");
    emOrdem(t, "Operações por tipo", "Chips vendidos e operações confirmadas (hoje)", "Confirmadas pela operadora", "Débito registrado na carteira", "R$ 19,00");
    emOrdem(t, "Produção por vendedor", "Vendedora (fictícia)", "Ver o relatório completo");
    expect(cenario.rpc.find((r) => r.nome === "connect_painel")?.argumentos).toEqual({ p_inicio: "2026-11-25T03:00:00.000Z", p_fim: AGORA.toISOString(), p_unidade: "loja" });
  });

  it("achado 18 (06/12): quem gere lê pela nomes_da_equipe o nome de quem fez cada operação, sem ler o perfil dos colegas", async () => {
    // A perfis_ler dá ao gerente só o próprio perfil; a função dá o nome de quem é da loja.
    cenario.tabelas.perfis_usuario = [{ id: "eu", nome: "Gerente (fictícia)" }];
    cenario.equipe = [{ id: "eu", nome: "Gerente (fictícia)" }, { id: "v1", nome: "Vendedora (fictícia)" }];
    const t = await pagina(Connect);
    emOrdem(t, "Nº 1 · Vendedora (fictícia)", "Nº 5 · Vendedora (fictícia)", "Nº 2 · Gerente (fictícia)", "Nº 3 · Vendedora (fictícia)");
    emOrdem(t, "Produção por vendedor", "Vendedora (fictícia)");
    expect(t).not.toContain("Pessoa sem nome");
    expect(cenario.lidas).not.toContain("perfis_usuario");
    expect(cenario.rpc.filter((r) => r.nome === "nomes_da_equipe").map((r) => [...(r.argumentos.p_pessoas as string[])].sort())).toEqual([["eu", "v1"]]);
  });

  it("os filtros e o período mudam a lista e os endereços", async () => {
    let t = await pagina(Connect, { filtro: "aguardando" });
    expect(t).toContain("Nº 5 ·");
    expect(t).not.toContain("Nº 1 ·");
    t = await pagina(Connect, { periodo: "7" });
    expect(t).toContain("Operações dos últimos 7 dias");
    expect(contagens(await Connect({ searchParams: Promise.resolve({ periodo: "7" }) } as never))).toEqual({ Todas: 5, Aguardando: 3, Confirmadas: 1, Falharam: 1 });
    expect(t).toContain("Nº 4 ·");
    const filtros = elementos(await Connect({ searchParams: Promise.resolve({ periodo: "7", filtro: "falharam" }) } as never), "FiltroSegmentado");
    expect((filtros[1]?.opcoes as { href: string }[]).map((o) => o.href)).toEqual(["/connect?periodo=7", "/connect?periodo=7&filtro=aguardando", "/connect?periodo=7&filtro=confirmadas", "/connect?periodo=7&filtro=falharam"]);
    expect((filtros[0]?.opcoes as { href: string }[]).map((o) => o.href)).toContain("/connect?filtro=falharam");
  });

  it("quem só opera: as próprias, sem nomes, sem o Pix da loja, sem a produção por vendedor; a produção é a dele", async () => {
    cenario.permissoes = new Set(VENDEDOR);
    const t = await pagina(Connect);
    emOrdem(t, "Vender chip", "Minhas operações de hoje", "Ativação de chip · eSIM", "Nº 2 · 10 GB");
    expect(contagens(await Connect({ searchParams: Promise.resolve({}) } as never))).toEqual({ Todas: 1, Aguardando: 1, Confirmadas: 0, Falharam: 0 });
    for (const fora of ["Vendedora (fictícia)", "Gerente (fictícia)", "Pix da Nogle para a loja pagar", "Produção por vendedor", "Débito", "Nº 1 ·", "Registrar decisão"]) expect(t).not.toContain(fora);
    expect(cenario.rpc.find((r) => r.nome === "connect_painel")?.argumentos).toMatchObject({ p_unidade: "loja", p_vendedor: "eu" });
  });

  it("acompanha a recarga LINK até o QR chegar, sem precisar cancelar", async () => {
    const link = "https://pix.exemplo.invalid/recarga";
    const op = { ...OPERACOES[0], id: "00000000-0000-4000-8000-0000000000d1", tipo: "recarga", metodo_pagamento: "LINK", situacao: "registrada", vendedor_id: "eu", link_pagamento: null, criado_em: "2026-11-25T14:59:00Z" };
    cenario.tabelas.connect_operacoes = [op];
    const renderizar = () => Connect({ searchParams: Promise.resolve({ ok: "registrada", op: op.id }) });
    const fila = await renderizar();
    expect(elementos(fila, "AtualizarEnquantoEspera")).toHaveLength(1);
    expect(elementos(fila, "PagamentoDaNogle")).toHaveLength(0);
    expect(limpo(texto(fila))).not.toContain("Cancelar antes do envio");

    for (const criado_em of ["2026-11-25T14:50:00Z", "2026-11-25T13:00:00Z"]) {
      cenario.tabelas.connect_operacoes = [{ ...op, criado_em }];
      const antiga = await renderizar();
      expect(elementos(antiga, "AtualizarEnquantoEspera")).toHaveLength(0);
      expect(limpo(texto(antiga))).toContain("Espera automática encerrada");
    }
    cenario.tabelas.connect_operacoes = [{ ...op, situacao: "aguardando_operadora", proxima_consulta_em: "2020-01-01T00:00:00Z" }];
    expect(limpo(texto(await renderizar()))).toContain("Reconsulta em atraso");
    cenario.tabelas.connect_operacoes = [{ ...op, situacao: "resultado_desconhecido", proxima_consulta_em: null }];
    expect(limpo(texto(await renderizar()))).toContain("Resultado desconhecido sem reconsulta agendada");
    cenario.tabelas.connect_operacoes = [{ ...op, situacao: "aguardando_operadora", link_pagamento: link }];
    const atualizado = await renderizar();
    expect(elementos(atualizado, "AtualizarEnquantoEspera")).toHaveLength(0);
    const detalhe = porId(atualizado, `op-${op.id}`)?.children;
    expect(isValidElement<Linha>(detalhe) && detalhe.props.open).toBe(true);
    expect(limpo(texto(atualizado))).not.toContain("o QR Code aparece aqui");
    const pagamentos = elementos(atualizado, "PagamentoDaNogle").filter((p) => !p.compacto);
    expect(pagamentos).toEqual([expect.objectContaining({ pagamento: expect.objectContaining({ estado: "a_pagar", link }) })]);
    const [pagamento] = pagamentos;
    const qrs = elementos(PagamentoDaNogle(pagamento as Parameters<typeof PagamentoDaNogle>[0]), "QrCode");
    expect(qrs).toEqual([expect.objectContaining({ texto: link, className: "size-40 bg-white" })]);
    expect(limpo(texto(atualizado))).not.toContain("Cancelar antes do envio");
    expect(cenario.rpc.every((r) => !["connect_cancelar", "connect_registrar"].includes(r.nome))).toBe(true);
  });

  it("J10: o QR que chega 120 s depois do registro ainda aparece sozinho — o relógio cobre os 10 minutos, não para em 90 s; sem cancelar nem reenviar", async () => {
    const id = "00000000-0000-4000-8000-0000000000b1";
    const link = "https://pix.exemplo.invalid/ativacao-120s";
    const op = { ...OPERACAO, id, numero: 11, tipo: "ativacao", situacao: "enviando", vendedor_id: "eu", metodo_pagamento: "LINK", linha: null, esim: true,
      plano_nome: "10 GB", valor_face_centavos: 2_000, criado_em: "2026-11-25T14:58:00Z" }; // 120 s antes de AGORA
    const relogio = (arvore: unknown) => elementos(arvore, "AtualizarEnquantoEspera").map((e) => ({ segundos: e.segundos, vezes: e.vezes }));
    cenario.tabelas.connect_operacoes = [op];
    const [aos120] = relogio(await Connect({ searchParams: Promise.resolve({}) } as never));
    // Faltam 480 s da janela: 96 atualizações de 5 s (antes eram 45 de 2 s = 90 s, contados de quando a tela abriu).
    expect(aos120).toEqual({ segundos: 5, vezes: 96 });
    expect(Number(aos120?.segundos) * Number(aos120?.vezes) + 120).toBeGreaterThanOrEqual(600);
    // Quando o envio volta com o link (o QR), a espera acaba e o pagamento aparece; nada foi cancelado nem registrado de novo.
    cenario.tabelas.connect_operacoes = [{ ...op, situacao: "aguardando_operadora", link_pagamento: link }];
    const tela = await Connect({ searchParams: Promise.resolve({}) } as never);
    expect(relogio(tela)).toEqual([]);
    expect(elementos(tela, "PagamentoDaNogle").filter((p) => !p.compacto)).toEqual([expect.objectContaining({ pagamento: expect.objectContaining({ estado: "a_pagar", link }) })]);
    // Passados os 10 minutos sem QR, o relógio não volta (a tela manda conferir na Nogle).
    cenario.tabelas.connect_operacoes = [{ ...op, criado_em: "2026-11-25T14:50:00Z" }];
    expect(relogio(await Connect({ searchParams: Promise.resolve({}) } as never))).toEqual([]);
    expect(cenario.rpc.every((r) => !["connect_cancelar", "connect_registrar"].includes(r.nome))).toBe(true);
  });

  it("T3e: acompanha a ativação LINK até o QR chegar, sem precisar cancelar; a registrada abre na lista, com a âncora", async () => {
    const id = "00000000-0000-4000-8000-0000000000a1";
    const link = "https://pix.exemplo.invalid/ativacao";
    const op = { ...OPERACAO, id, numero: 9, tipo: "ativacao", situacao: "registrada", vendedor_id: "eu", metodo_pagamento: "LINK", linha: null, esim: true,
      plano_nome: "10 GB", valor_face_centavos: 2_000, criado_em: "2026-11-25T14:58:00Z" };
    const renderizar = (busca: Record<string, string> = { ok: "registrada", op: id }) => Connect({ searchParams: Promise.resolve(busca) } as never);
    const aberta = (arvore: unknown) => {
      const li = porId(arvore, `op-${id}`);
      return isValidElement<Linha>(li?.children) ? li.children.props.open : undefined;
    };
    const esperando = (arvore: unknown) => elementos(arvore, "AtualizarEnquantoEspera").map((e) => e.aviso);
    cenario.tabelas.connect_operacoes = [op];
    let tela = await renderizar();
    expect(esperando(tela)).toEqual(["Aguardando o QR Code da ativação…"]);
    expect(aberta(tela)).toBe(true);
    expect(porId(tela, `op-${id}`)?.className).toContain("scroll-mt-24");
    let t = limpo(texto(tela));
    expect(t).toContain("Operação registrada. Quando a Nogle devolver o pagamento, o QR Code aparece aqui.");
    expect(t).toContain("Aguarde a resposta da Nogle antes de iniciar outro pagamento.");
    expect(t).not.toContain("Cancelar antes do envio");
    // Enviando e aceita sem meio: segue esperando. Com o link, o QR aparece e a espera acaba.
    cenario.tabelas.connect_operacoes = [{ ...op, situacao: "enviando" }];
    expect(esperando(await renderizar())).toEqual(["Aguardando o QR Code da ativação…"]);
    cenario.tabelas.connect_operacoes = [{ ...op, situacao: "aguardando_operadora" }];
    expect(esperando(await renderizar())).toEqual(["Aguardando o QR Code da ativação…"]);
    cenario.tabelas.connect_operacoes = [{ ...op, situacao: "aguardando_operadora", link_pagamento: link }];
    tela = await renderizar();
    expect(esperando(tela)).toEqual([]);
    expect(aberta(tela)).toBe(true);
    const pagamentos = elementos(tela, "PagamentoDaNogle").filter((p) => !p.compacto);
    expect(pagamentos).toEqual([expect.objectContaining({ pagamento: expect.objectContaining({ estado: "a_pagar", link }) })]);
    t = limpo(texto(tela));
    expect(t).not.toContain("Cancelar antes do envio");
    expect(t).not.toContain("não precisa cancelar");
    // Junto com a recarga que espera: um relógio só.
    cenario.tabelas.connect_operacoes = [op, { ...OPERACOES[0], tipo: "recarga", metodo_pagamento: "LINK", situacao: "registrada", vendedor_id: "eu", link_pagamento: null, criado_em: "2026-11-25T14:59:00Z" }];
    expect(esperando(await renderizar())).toEqual(["Aguardando o QR Code da recarga e da ativação…"]);
    // Não esperam: a registrada há mais de 10 minutos, a carteira (SALDO) e a portabilidade.
    for (const outra of [{ ...op, criado_em: "2026-11-25T14:49:00Z" }, { ...op, metodo_pagamento: "SALDO" }, { ...op, tipo: "portabilidade", metodo_pagamento: null }]) {
      cenario.tabelas.connect_operacoes = [outra];
      expect(esperando(await renderizar()), JSON.stringify(outra)).toEqual([]);
    }
    expect(cenario.rpc.every((r) => !["connect_cancelar", "connect_registrar"].includes(r.nome))).toBe(true);
  });

  it("T3e: o aviso da registrada pelo tipo; o op que não é uuid, de outra operação não abre nada", async () => {
    const ids = ["00000000-0000-4000-8000-0000000000b1", "00000000-0000-4000-8000-0000000000b2", "00000000-0000-4000-8000-0000000000b3"];
    const [saldo, portabilidade, recarga] = ids;
    cenario.tabelas.connect_operacoes = [
      { ...OPERACOES[2], id: saldo, vendedor_id: "eu", situacao: "registrada", criado_em: "2026-11-25T14:58:00Z" },
      { ...OPERACOES[3], id: portabilidade, vendedor_id: "eu", situacao: "registrada", criado_em: "2026-11-25T14:57:00Z" },
      { ...OPERACOES[0], id: recarga, vendedor_id: "eu", situacao: "registrada", criado_em: "2026-11-25T14:56:00Z" },
    ];
    const tela = (op: string) => Connect({ searchParams: Promise.resolve({ ok: "registrada", op }) } as never);
    const abertas = (arvore: unknown) => ids.filter((id) => {
      const li = porId(arvore, `op-${id}`);
      return isValidElement<Linha>(li?.children) && li.children.props.open === true;
    });
    let arvore = await tela(saldo as string);
    expect(limpo(texto(arvore))).toContain("Operação registrada na fila do servidor. A situação aparece aqui quando a Nogle responder.");
    expect(abertas(arvore)).toEqual([saldo]);
    arvore = await tela(portabilidade as string);
    expect(limpo(texto(arvore))).toContain("Portabilidade registrada na fila do servidor; a situação aparece aqui quando a Nogle responder. A Nogle não cobra a portabilidade: se a loja cobrar, a cobrança é feita no Vender.");
    expect(abertas(arvore)).toEqual([portabilidade]);
    arvore = await tela(recarga as string);
    expect(abertas(arvore)).toEqual([recarga]);
    expect(limpo(texto(arvore))).toContain("o QR Code aparece aqui");
    for (const op of ["x", "00000000-0000-4000-8000-0000000000ff"]) {
      arvore = await tela(op);
      expect(abertas(arvore), op).toEqual([]);
      expect(limpo(texto(arvore)), op).toContain("Operação registrada. O servidor envia à Nogle e acompanha a resposta; a situação aparece abaixo.");
    }
  });

  it("os avisos: a operação registrada e o erro", async () => {
    expect(await pagina(Connect, { ok: "registrada" })).toContain("Operação registrada. O servidor envia à Nogle");
    expect(await pagina(Connect, { erro: "nao_habilitada" })).toContain("Esta operação ainda não foi liberada");
  });
});

describe("AUD-f: o pagamento da Nogle, a fila do Pix e o material do eSIM", () => {
  // Código EMV e código LPA FICTÍCIOS, no formato documentado.
  const EMV = "00020126580014BR.GOV.BCB.PIX0136a629532e-7693-4846-852d-1bbff817b5a85204000053039865802BR5913ORA TESTE6008CURITIBA62070503***6304ABCD";
  const LPA = "LPA:1$smdp.exemplo.invalido$AB-12";
  const naFila = (n: number, extra: Linha = {}): Linha => ({ ...OPERACAO, id: `f${n}`, numero: 100 + n, tipo: "ativacao", situacao: "aguardando_operadora", vendedor_id: "v1",
    metodo_pagamento: "LINK", linha: null, iccid: null, plano_nome: "10 GB", valor_face_centavos: 2_000, recebido_na_loja_centavos: 2_000, venda_item_id: `vf${n}`,
    link_pagamento: `https://pagamento.exemplo/f${n}`, criado_em: new Date(Date.UTC(2026, 10, 20, 12, n)).toISOString(), unidades: { nome: "Santa Cândida (fictícia)" }, ...extra });
  const cartao = (arvore: unknown, titulo: string) => limpo(texto(elementos(arvore, "Cartao").find((c) => c.titulo === titulo) ?? null));
  // Os endereços dos links da árvore (o Link do Next não é achado pelo nome: as propriedades href, de qualquer elemento).
  const enderecos = (v: unknown): string[] => {
    const achados: string[] = [];
    const andar = (x: unknown): void => {
      if (Array.isArray(x)) x.forEach(andar);
      else if (isValidElement<Linha>(x)) {
        if (typeof x.props.href === "string") achados.push(x.props.href);
        Object.values(x.props).forEach(andar);
      } else if (x && typeof x === "object" && !("$$typeof" in x)) Object.values(x).forEach(andar);
    };
    andar(v);
    return achados;
  };

  it("a fila do Pix que a loja paga: inteira, de 20 em 20, das mais antigas para as mais novas, com o total e as páginas", async () => {
    cenario.tabelas.connect_operacoes = Array.from({ length: 25 }, (_, i) => naFila(i + 1)).reverse();
    let arvore = await Connect({ searchParams: Promise.resolve({}) } as never);
    let fila = cartao(arvore, "Pix da Nogle para a loja pagar");
    emOrdem(fila, "25 operações esperam, das mais antigas para as mais novas", "Nº 101 ·", "Nº 120 ·", "1–20 de 25", "As seguintes (mais novas)");
    expect(fila).not.toContain("Nº 121 ·");
    expect(enderecos(elementos(arvore, "Cartao").find((c) => c.titulo === "Pix da Nogle para a loja pagar"))).toContain("/connect?pix=2");
    arvore = await Connect({ searchParams: Promise.resolve({ pix: "2", periodo: "7" }) } as never);
    fila = cartao(arvore, "Pix da Nogle para a loja pagar");
    emOrdem(fila, "Nº 121 ·", "Nº 125 ·", "21–25 de 25", "As anteriores (mais antigas)");
    expect(fila).not.toContain("Nº 120 ·");
    expect(enderecos(elementos(arvore, "Cartao").find((c) => c.titulo === "Pix da Nogle para a loja pagar"))).toContain("/connect?periodo=7");
    for (const lixo of ["abc", "-3", "0"]) expect(cartao(await Connect({ searchParams: Promise.resolve({ pix: lixo }) } as never), "Pix da Nogle para a loja pagar")).toContain("1–20 de 25");
    // Página além do fim (a fila andou): o aviso e a volta ao começo.
    expect(cartao(await Connect({ searchParams: Promise.resolve({ pix: "9" }) } as never), "Pix da Nogle para a loja pagar")).toContain("Voltar ao começo da fila");
  });

  it("o pago na Nogle sai da fila e não é a linha ativa; sem link nem Pix, o aviso (sem prazo inventado); o link e o Pix copia e cola separados", async () => {
    cenario.tabelas.connect_operacoes = [
      naFila(1, { pagamento_confirmado_em: "2026-11-25T13:10:00Z", id_externo: "4320" }),
      naFila(2, { link_pagamento: null, id_externo: "4321" }),
      naFila(3, { pix_copia_cola: EMV }),
      naFila(4, { link_pagamento: "javascript:alert(1)", pix_copia_cola: "https://nao-e-pix.exemplo" }),
    ];
    const arvore = await Connect({ searchParams: Promise.resolve({}) } as never);
    const fila = cartao(arvore, "Pix da Nogle para a loja pagar");
    expect(fila).toContain("3 operações esperam");
    expect(fila).not.toContain("Nº 101 ·");
    emOrdem(fila, "Nº 102 ·", "A Nogle não devolveu o link de pagamento nem o Pix copia e cola", "ativação nº 4321 na Nogle", "Não registre outra operação",
      "Nº 103 ·", "Abrir a página de pagamento da Nogle", EMV, "Nº 104 ·", "A Nogle não devolveu o link de pagamento nem o Pix copia e cola");
    expect(fila).not.toMatch(/vence|validade|expira/i);
    expect(fila).not.toContain("javascript:");
    // Na lista: o pago diz que está pago (não pague de novo) e que a linha ainda não está provada; o link e o Pix, cada um o seu.
    const t = limpo(texto(arvore));
    emOrdem(t, "Pagamento confirmado na Nogle", "não pague de novo", "A linha ainda não está provada");
    emOrdem(t, "Pix copia e cola", "QR Code do Pix copia e cola da operação nº 103", "Link de pagamento da Nogle", "QR Code do link de pagamento da operação nº 103",
      "Este QR Code abre a página de pagamento da Nogle (não é o Pix copia e cola)");
    expect(t).not.toContain("QR Code do link de pagamento da operação nº 101");
  });

  it("o material do eSIM: fechado, só para quem registrou e para quem gere, só da ativação viva ou feita, e nunca na planilha", async () => {
    const material = { link_esim: "https://esim.exemplo/qr-1", esim_codigo: LPA };
    cenario.tabelas.connect_operacoes = [
      { ...naFila(1, { esim: true, vendedor_id: "eu", venda_item_id: null, ...material }), criado_em: "2026-11-25T13:00:00Z" },
      { ...naFila(2, { esim: true, vendedor_id: "eu", situacao: "cancelada", ...material, esim_codigo: "LPA:1$smdp.exemplo.invalido$CANCELADA" }), criado_em: "2026-11-25T12:00:00Z" },
      { ...naFila(3, { esim: true, vendedor_id: "v1", situacao: "confirmada", ...material, esim_codigo: "LPA:1$smdp.exemplo.invalido$DA-V1" }), criado_em: "2026-11-25T11:00:00Z" },
    ];
    let arvore = await Connect({ searchParams: Promise.resolve({ filtro: "todas" }) } as never);
    let t = limpo(texto(arvore));
    emOrdem(t, "Instalar o eSIM (mostre só ao cliente desta ativação)", "QR Code de instalação do eSIM da operação nº 101", LPA, "Abrir o QR Code de instalação da Nogle");
    expect(t).toContain("QR Code de instalação do eSIM da operação nº 103"); // quem gere vê a da vendedora
    expect(t).not.toContain("CANCELADA");
    expect(elementos(arvore, "MaterialDoEsim").every((m) => m.material !== null)).toBe(true);
    expect(JSON.stringify(elementos(arvore, "ExportarCsv")[0]?.linhas)).not.toMatch(/LPA:|esim\.exemplo/);
    // Quem só opera vê a própria (o RLS já não mostra a dos outros).
    cenario.permissoes = new Set(VENDEDOR);
    arvore = await Connect({ searchParams: Promise.resolve({}) } as never);
    t = limpo(texto(arvore));
    expect(t).toContain("QR Code de instalação do eSIM da operação nº 101");
    expect(t).not.toContain("DA-V1");
  });
});

describe("as abas dos formulários", () => {
  it("Ativar chip (CONNECT-n): o assistente recebe as listas da Nogle, os serviços pagos livres e os chips vendidos sem operação; sem liberação, o aviso", async () => {
    // Um serviço pago no caixa (o item da ativação) e dois chips vendidos na loja, um deles já com operação viva.
    cenario.tabelas.venda_itens = [
      { id: "vi9", tipo: "ativacao", preco_unitario_centavos: 2_000, quantidade: 1, desconto_centavos: 0, variantes: { nome: "ATV-10 GB", sku: "ATV-1718" }, itens_serializados: { iccid: null },
        vendas: { numero: 12, situacao: "concluida", unidade_id: "loja", concluida_em: "2026-11-25T12:00:00Z" } },
      { id: "vc1", tipo: "produto", preco_unitario_centavos: 1_000, quantidade: 1, desconto_centavos: 0, variantes: null, itens_serializados: { iccid: "8955170110000000099" },
        vendas: { numero: 13, situacao: "concluida", unidade_id: "loja", concluida_em: "2026-11-25T13:00:00Z" } },
      { id: "vc2", tipo: "produto", preco_unitario_centavos: 1_000, quantidade: 1, desconto_centavos: 0, variantes: null, itens_serializados: { iccid: "8955170110000000016" },
        vendas: { numero: 11, situacao: "concluida", unidade_id: "loja", concluida_em: "2026-11-24T13:00:00Z" } },
    ];
    const arvore = await AtivarChip({ searchParams: Promise.resolve({}) } as never);
    const assistente = elementos(arvore, "AssistenteDeAtivacao")[0];
    expect(assistente).toMatchObject({
      planos: [{ codigo: "1718", nome: "10 GB", valor_centavos: 2_000 }, { codigo: "1719", nome: "20 GB", valor_centavos: 3_000 }],
      ddds: [{ codigo: "41", uf: "PR" }], cidades: [{ codigo: "4106902", nome: "Curitiba", uf: "PR" }],
      pagos: [{ id: "vi9", rotulo: expect.stringMatching(/^Venda nº 12 · ATV-10 GB · R\$\s20,00$/), plano: "1718" }],
      chips: [{ iccid: "8955170110000000099", venda: 13 }],
    });
    expect(assistente?.chave).toMatch(/^[0-9a-f-]{36}$/);
    emOrdem(await pagina(AtivarChip), "Ativar chip na operadora", "Como a ativação funciona", "O chip:", "O cliente:", "O plano e o DDD", "O pagamento à Nogle:", "Conferir e registrar:");
    cenario.tabelas.connect_habilitacoes = [];
    expect(await pagina(AtivarChip)).toContain("A ativação ainda não foi liberada nesta rede");
    cenario.permissoes = new Set(["connect.gerir"]);
    expect(await pagina(AtivarChip)).toContain("Seu papel não ativa chips nesta loja.");
  });

  it("T3f: na ativação, o preço da Ora de cada plano nesta loja (o serviço ATV- no caixa); a recarga não lê preço", async () => {
    cenario.tabelas.variantes = [
      { id: "va1", sku: "ATV-1718", ativa: true, organizacao_id: "rede", produtos: { tipo: "ativacao", ativo: true } }, { id: "va2", sku: "ATV-1719", ativa: true, organizacao_id: "rede", produtos: { tipo: "ativacao", ativo: true } },
      { id: "vr1", sku: "REC-1718", ativa: true, organizacao_id: "rede", produtos: { tipo: "recarga", ativo: true } }, { id: "vx", sku: "ATV-9999", ativa: false, organizacao_id: "rede", produtos: { tipo: "ativacao", ativo: true } }, { id: "vy", sku: "XATV-1718", ativa: true, organizacao_id: "rede", produtos: { tipo: "ativacao", ativo: true } },
    ];
    cenario.precos = { va1: 1_790, vr1: 2_000 };
    const assistente = elementos(await AtivarChip({ searchParams: Promise.resolve({}) } as never), "AssistenteDeAtivacao")[0];
    expect(assistente?.planos).toEqual([
      { codigo: "1718", nome: "10 GB", valor_centavos: 2_000, preco_da_ora_centavos: 1_790 },
      { codigo: "1719", nome: "20 GB", valor_centavos: 3_000, preco_da_ora_centavos: null },
    ]);
    expect(cenario.rpc.filter((r) => r.nome === "precos_vigentes")).toEqual([{ nome: "precos_vigentes", argumentos: { p_variantes: ["va1", "va2"], p_unidade: "loja" } }]);
    // A recarga (fora deste lote) não lê o preço da Ora.
    cenario.rpc = [];
    cenario.lidas = [];
    await pagina(Recarga);
    expect(cenario.rpc.some((r) => r.nome === "precos_vigentes")).toBe(false);
    expect(cenario.lidas).not.toContain("variantes");
    // A leitura do preço que falha é falha: a tela não mostra o valor da Nogle como se fosse o preço da Ora.
    cenario.erroDaRpc = { code: "XX000" };
    await expect(AtivarChip({ searchParams: Promise.resolve({}) } as never)).rejects.toThrow("falha: connect_formulario");
  });

  it("a rede do turno determina plano, preço e habilitação até para Dono com duas redes", async () => {
    cenario.vinculos = [{ papel:"dono", escopo:"organizacao", unidade_id:null }, { papel:"dono", escopo:"organizacao", unidade_id:null }];
    cenario.tabelas.unidades!.push({id:"loja-outra", organizacao_id:"outra", status:"ativa"});
    cenario.tabelas.connect_referencias!.push({organizacao_id:"outra",tipo:"plano",codigo:"1718",nome:"OUTRO-PLANO",uf:null,valor_centavos:9900,ativo:true});
    cenario.tabelas.connect_habilitacoes = [
      {organizacao_id:"rede",tipo:"ativacao",habilitada:false},{organizacao_id:"outra",tipo:"ativacao",habilitada:true},
    ];
    cenario.tabelas.variantes = [
      {id:"va1",sku:"ATV-1718",ativa:true,organizacao_id:"rede",produtos:{tipo:"ativacao",ativo:true}},
      {id:"outro",sku:"ATV-1718",ativa:true,organizacao_id:"outra",produtos:{tipo:"ativacao",ativo:true}},
    ];
    cenario.precos={va1:5490,outro:9900};
    expect(await pagina(AtivarChip)).toContain("A ativação ainda não foi liberada nesta rede");
    cenario.tabelas.connect_habilitacoes[0]!.habilitada=true;
    const arvore=await AtivarChip({searchParams:Promise.resolve({})} as never);
    const assistente=elementos(arvore,"AssistenteDeAtivacao")[0];
    expect(assistente?.planos).toEqual([{codigo:"1718",nome:"10 GB",valor_centavos:2000,preco_da_ora_centavos:5490},{codigo:"1719",nome:"20 GB",valor_centavos:3000,preco_da_ora_centavos:null}]);
    expect(cenario.rpc.filter(r=>r.nome==="precos_vigentes").every(r=>JSON.stringify(r.argumentos.p_variantes)===JSON.stringify(["va1"]))).toBe(true);
    cenario.tabelas.unidades![0]!.status="inativa";
    cenario.lidas=[]; cenario.rpc=[];
    await expect(AtivarChip({searchParams:Promise.resolve({})} as never)).rejects.toThrow("falha: connect_formulario");
    expect(cenario.lidas).toContain("unidades");
    expect(cenario.lidas).not.toContain("variantes");
    expect(cenario.lidas).not.toContain("connect_referencias");
    expect(cenario.lidas).not.toContain("connect_habilitacoes");
    expect(cenario.rpc).toEqual([]);
  });

  it("Recarga: a linha, os planos e o pagamento; quem gere vê onde ficam as programadas", async () => {
    emOrdem(await pagina(Recarga, { erro: "linha" }), "Linha com DDD: 11 dígitos", "Recarga do plano", "Número da linha (com DDD)", "10 GB", "Solicitar recarga", "Bloqueio e atendimento");
    cenario.permissoes = new Set(VENDEDOR);
    expect(await pagina(Recarga)).not.toContain("As recargas programadas");
  });

  it("confere a recarga avulsa da unidade para cada modalidade sem iniciar cobrança ou recarga", async () => {
    cenario.tabelas.unidades = [{ id: "loja", organizacao_id: "rede", status: "ativa" }];
    cenario.tabelas.variantes = [
      { id: "rec", sku: "REC-1718", ativa: true, organizacao_id: "rede", produtos: { tipo: "recarga", ativo: true } },
      { id: "atv", sku: "ATV-1718", ativa: true, organizacao_id: "rede", produtos: { tipo: "ativacao", ativo: true } },
      { id: "outra", sku: "REC-1718", ativa: true, organizacao_id: "outra", produtos: { tipo: "recarga", ativo: true } },
    ];
    cenario.precos = {rec:1899, atv:999, outra:3499};
    for (const [modalidade, frase] of [["mensal","cobranças mensais"], ["anual_avista","pagamento único"], ["anual_renovavel","novo débito anual"]] as const) {
      const t = await pagina(Recarga, {planoConsulta:"1718", modalidade});
      expect(t).toContain("18,99");
      expect(t).toContain(frase);
      expect(t).toContain("Ainda não há preço comercial vigente");
      expect(t).not.toContain("Salvar condição comercial");
    }
    expect(cenario.rpc.filter(r => r.nome === "precos_vigentes")).toEqual(Array.from({length:3}, () => ({nome:"precos_vigentes", argumentos:{p_variantes:["rec"], p_unidade:"loja"}})));
    expect(cenario.rpc.filter(r => r.nome === "connect_condicao_do_plano").map(r => r.argumentos)).toEqual(
      ["mensal","anual_avista","anual_renovavel"].map(m => ({ p_unidade: "loja", p_plano: "1718", p_modalidade: m })),
    );
    expect(new Set(cenario.rpc.map(r=>r.nome))).toEqual(new Set(["precos_vigentes","connect_condicao_do_plano","connect_pix_mensal_cotacao","connect_pix_mensal_minhas"]));
    expect(cenario.rpc.filter(r=>r.nome==="connect_pix_mensal_cotacao")).toEqual([{nome:"connect_pix_mensal_cotacao",argumentos:{p_unidade:"loja",p_plano:"1718"}}]);
  });

  it("Pix Automático mensal aparece com preço real, mas não cria pedido quando desligado",async()=>{
    vi.stubEnv("ORA_CONNECT_PIX_AUTOMATICO_HOMOLOGADO","0");
    cenario.tabelas.unidades=[{ id: "loja", organizacao_id: "rede", status: "ativa" }];
    cenario.tabelas.variantes=[{ id: "rec", sku: "REC-1718", ativa: true, organizacao_id: "rede", produtos: { tipo: "recarga", ativo: true } }];
    cenario.precos={rec:5490};cenario.pixCotacao={valor_centavos:5490,habilitada:true};
    const t=await pagina(Recarga,{modalidade:"mensal",planoConsulta:"1718"});
    expect(t).toContain("54,90");expect(t).toContain("Pix Automático Asaas");expect(t).toContain("ainda não homologado");
    expect(t).not.toContain("Solicitar autorização Pix Automático");
    const antes=cenario.rpc.length;await expect(pedirPixMensal(new FormData())).rejects.toThrow("pix=desligado");expect(cenario.rpc).toHaveLength(antes);
    cenario.pixMinhas={itens:[],proximo:null,detalhe:{id:"01234567-89ab-4def-8123-456789abcdef",plano:"1718",linha_final:"****1234"}};
    cenario.pixEstado={estado:"REFUSED",valor_centavos:5490,inicio:"2026-12-29",cancelamento_solicitado:false,pagamentos:[{ciclo:"2026-12-01",situacao:"pago",valor_centavos:5490}]};
    const estado=await pagina(Recarga,{modalidade:"mensal",planoConsulta:"1718",pixAdesao:"01234567-89ab-4def-8123-456789abcdef"});
    expect(estado).toContain("Autorização recusada");expect(estado).toContain("pago");
    vi.stubEnv("ORA_CONNECT_PIX_AUTOMATICO_HOMOLOGADO","1");cenario.pixEstado=null;
    const falha=await pagina(Recarga,{modalidade:"mensal",planoConsulta:"1718",pixAdesao:"01234567-89ab-4def-8123-456789abcdef"});
    expect(falha).toContain("Não foi possível conferir a adesão");expect(falha).not.toContain("Solicitar autorização Pix Automático");
  });
  it("Pix mensal distingue adesões indisponíveis de uma lista vazia válida",async()=>{
    vi.stubEnv("ORA_CONNECT_PIX_AUTOMATICO_HOMOLOGADO","1");
    cenario.tabelas.unidades=[{id:"loja",organizacao_id:"rede",status:"ativa"}];
    cenario.tabelas.variantes=[{id:"rec",sku:"REC-1718",ativa:true,organizacao_id:"rede",produtos:{tipo:"recarga",ativo:true}}];
    cenario.precos={rec:5490};cenario.pixCotacao={valor_centavos:5490,habilitada:true};
    cenario.pixMinhas=null;
    const indisponivel=await pagina(Recarga,{modalidade:"mensal",planoConsulta:"1718"});
    expect(indisponivel).toContain("Não foi possível conferir as adesões desta loja");
    expect(indisponivel).not.toContain("Solicitar autorização Pix Automático");
    cenario.pixMinhas={itens:[],proximo:null,detalhe:null};
    const vazio=await pagina(Recarga,{modalidade:"mensal",planoConsulta:"1718"});
    expect(vazio).not.toContain("Não foi possível conferir as adesões desta loja");
    expect(vazio).toContain("Solicitar autorização Pix Automático");
  });
  it("histórico Pix próprio recuperável sem URL, catálogo ou Nogle; detalhe permite cancelamento existente",async()=>{
    vi.stubEnv("ORA_CONNECT_PIX_AUTOMATICO_HOMOLOGADO","0");
    cenario.tabelas.connect_referencias=[];
    cenario.tabelas.connect_habilitacoes=[];
    const id="01234567-89ab-4def-8123-456789abcdef";
    cenario.pixMinhas={itens:[{id,plano:"1718",valor_centavos:5490,inicio:"2026-12-29",solicitado_em:"2026-12-29T12:01:02.123456+00:00",estado:"ACTIVE",cancelamento_solicitado:false,linha_final:"****1234"}],proximo:null,detalhe:{id,plano:"1718",linha_final:"****1234"}};
    const lista=await pagina(Recarga);
    expect(lista).toContain("Minhas adesões Pix mensal");
    expect(lista).toContain("Plano 1718");
    expect(lista).toContain("****1234");
    expect(lista).toContain("Conferir adesão");
    expect(lista).not.toContain("Solicitar autorização Pix Automático");
    cenario.pixEstado={estado:"ACTIVE",valor_centavos:5490,inicio:"2026-12-29",cancelamento_solicitado:false,pagamentos:[]};
    const detalhe=await pagina(Recarga,{pixAdesao:id});
    expect(detalhe).toContain("Solicitar cancelamento da recorrência");
    expect(detalhe).toContain("Valor contratado");
    cenario.pixEstado={...cenario.pixEstado,estado:"CANCELLED"};
    const terminal=await pagina(Recarga,{pixAdesao:id});
    expect(terminal).not.toContain("Solicitar cancelamento da recorrência");
    expect(terminal).toContain("Estado terminal não confirma liberação");
    expect(cenario.rpc.filter(r=>r.nome==="connect_pix_mensal_minhas").at(-1)?.argumentos).toEqual({p_unidade:"loja",p_antes_em:null,p_antes_id:null,p_detalhe:id});
    cenario.pixMinhas={itens:[{id}],proximo:null,detalhe:null};
    const parcial=await pagina(Recarga);
    expect(parcial).toContain("Não foi possível consultar suas adesões");
    expect(parcial).not.toContain("Nenhuma adesão nesta página");
  });
  it("segunda página preserva cursor, detalhe identifica linha e plano antes de solicitar cancelamento",async()=>{
    const em="2026-12-29T12:00:00.123456+00:00";
    const cursor="01234567-89ab-4def-8123-456789abcdef",id="01234567-89ab-4def-8123-456789abcdee";
    const item={id,plano:"1718",valor_centavos:5490,inicio:"2026-12-29",solicitado_em:em,estado:"ACTIVE",cancelamento_solicitado:false,linha_final:"****4321"};
    cenario.pixMinhas={itens:[item],proximo:null,detalhe:{id,plano:"1718",linha_final:"****4321"}};
    cenario.pixEstado={estado:"ACTIVE",valor_centavos:5490,inicio:"2026-12-29",cancelamento_solicitado:false,pagamentos:[]};
    const busca={pixAntesEm:em,pixAntesId:cursor,pixAdesao:id};
    const arvore=await Recarga({searchParams:Promise.resolve(busca)});
    const href=porId(arvore,"pix-adesao-"+id)?.href;
    expect(href).toBe("/connect/recarga?"+new URLSearchParams({pixAdesao:id,pixAntesEm:em,pixAntesId:cursor})+"#minhas-adesoes"); // parametros serão validados abaixo
    expect(limpo(texto(arvore))).toContain("linha final ****4321");
    const form=etiquetas(arvore,"form").find(f=>f.action===cancelarPixMensal);
    expect(form).toBeDefined();
    const campos=Object.fromEntries(etiquetas(form,"input").map(a=>[String(a.name),String(a.value)]));
    expect(campos).toEqual({adesao:id,plano:"1718",pixAntesEm:em,pixAntesId:cursor});
    const dados=new FormData();for(const [k,v] of Object.entries(campos))dados.set(k,v);
    await expect(cancelarPixMensal(dados)).rejects.toThrow("pixAntesId="+cursor);
    expect(cenario.rpc.at(-1)).toEqual({nome:"connect_pix_mensal_cancelar",argumentos:{p_id:id}});
    // Sem projeção autorizada, não consulta o QR/estado nem oferece a mutação mesmo que o mock tenha estado.
    cenario.pixMinhas={itens:[],proximo:null,detalhe:null};
    cenario.rpc=[];
    const sem=await pagina(Recarga,{pixAdesao:id});
    expect(sem).not.toContain("Solicitar cancelamento da recorrência");
    expect(sem).toContain("Não foi possível conferir a adesão");
    expect(cenario.rpc.some(r=>r.nome==="connect_pix_mensal_estado")).toBe(false);
  });
  it("informa a condição da loja e mostra o formulário e o preço futuro só a quem pode definir", async () => {
    cenario.tabelas.unidades = [{ id: "loja", organizacao_id: "rede", status: "ativa" }];
    cenario.condicao = { pode_definir: true, valor_centavos: 22750, inicio: "2026-11-01",
      fim: null, proximo_valor_centavos: 25000, proximo_inicio: "2027-01-01", proximo_fim: null };
    const t = await pagina(Recarga,{ modalidade: "anual_renovavel", planoConsulta: "1718" });
    for (const esperado of ["227,50", "01/11/2026", "250,00", "01/01/2027", "Salvar condição comercial"]) expect(t).toContain(esperado);
    cenario.condicao = { pode_definir: false, valor_centavos: 22750, inicio: "2026-11-01" };
    const consulta = await pagina(Recarga,{ modalidade: "anual_renovavel", planoConsulta: "1718" });
    expect(consulta).toContain("227,50");
    expect(consulta).not.toContain("Salvar condição comercial");
  });
  it("consulta de modalidade diferencia dado inválido, falta de preço, falha e perfil sem acesso", async () => {
    cenario.tabelas.unidades = [{ id: "loja", organizacao_id: "rede", status: "ativa" }];
    expect(await pagina(Recarga,{modalidade:"constructor",planoConsulta:"1718"})).toContain("Selecione uma modalidade e um plano vigente");
    expect(await pagina(Recarga,{modalidade:"mensal",planoConsulta:"desconhecido"})).toContain("Selecione uma modalidade e um plano vigente");
    const consulta = {modalidade:"mensal", planoConsulta:"1718"};
    expect(await pagina(Recarga,consulta)).toContain("sem preço de balcão");
    cenario.tabelas.variantes = [{ id: "rec", sku: "REC-1718", ativa: true, organizacao_id: "rede", produtos: { tipo: "recarga", ativo: true } }];
    cenario.erroDaRpc = {code:"XX000"};
    expect(await pagina(Recarga,consulta)).toContain("Consulta indisponível");
    cenario.lidas = [];
    cenario.permissoes.clear();
    expect(await pagina(Recarga,consulta)).not.toContain("Conferir plano");
    expect(cenario.lidas).toEqual([]);
  });

  it("Portabilidade: sem liberação, o aviso; a lista da loja com os filtros", async () => {
    const t = await pagina(Portabilidade);
    emOrdem(t, "Trazer número de outra operadora", "A portabilidade ainda não foi liberada nesta rede", "Portabilidades", "(41) 98888-7777 → (41) 99999-7777", "Recusada");
    expect(contagens(await Portabilidade({ searchParams: Promise.resolve({}) } as never))).toEqual({ Todas: 1, Aguardando: 0, Confirmadas: 0, Falharam: 1 });
    cenario.tabelas.connect_habilitacoes = [{ tipo: "portabilidade", habilitada: true, organizacao_id: "rede" }];
    emOrdem(await pagina(Portabilidade), "Operadora atual", "Operadora A (fictícia)", "Solicitar portabilidade");
  });

  it("Integração Nogle: a liberação de cada operação, as listas carregadas e as funções oficiais com a aba de cada uma", async () => {
    cenario.permissoes = new Set(["connect.gerir", "integracoes.gerir"]);
    const t = await pagina(Integracao);
    emOrdem(t, "Situação da integração", "Ativação de chip", "liberada", "Portabilidade", "aguardando liberação", "Listas oficiais carregadas: 2 planos, 1 DDDs, 1 cidades e 1 operadoras.",
      "Liberar operações", "Registrar", `As ${FUNCOES_NOGLE.length} funções da coleção oficial`, "Autenticação", "POST /auth/token", "Integração Nogle", "O servidor");
    cenario.permissoes = new Set(VENDEDOR);
    expect(await pagina(Integracao)).toContain("A integração com a Nogle é do dono, dos gerentes e de quem cuida das integrações.");
  });

  it("Integração conta todas as referências da rede atual, sem confundir a mesma referência de outra", async () => {
    cenario.permissoes=new Set(["connect.gerir","integracoes.gerir"]);
    cenario.tabelas.connect_referencias!.push(...Array.from({length:1200},(_,i)=>({organizacao_id:"rede",tipo:"cidade",codigo:`C-${i}`,nome:`Cidade ${i}`,uf:"PR",valor_centavos:null,ativo:true})));
    cenario.tabelas.connect_referencias!.push({organizacao_id:"outra",tipo:"plano",codigo:"1718",nome:"OUTRO-PLANO",uf:null,valor_centavos:9900,ativo:true});
    const t=await pagina(Integracao);
    expect(t).toContain("Listas oficiais carregadas: 2 planos, 1 DDDs, 1201 cidades e 1 operadoras.");
    expect(t).not.toContain("OUTRO-PLANO");
  });

  it("T3f: o preço de venda da Ora de cada plano, ao lado do valor da Nogle; o Alterar só para quem altera preço", async () => {
    cenario.tabelas.variantes = [{ id: "va1", sku: "ATV-1718", ativa: true, organizacao_id: "rede", produtos: { tipo: "ativacao", ativo: true } }, { id: "va2", sku: "ATV-1719", ativa: true, organizacao_id: "rede", produtos: { tipo: "ativacao", ativo: true } }];
    cenario.precos = { va1: 1_790 };
    const enderecos = (arvore: unknown) => {
      const achados: string[] = [];
      const andar = (x: unknown): void => {
        if (Array.isArray(x)) x.forEach(andar);
        else if (isValidElement<Linha>(x)) {
          if (typeof x.props.href === "string" && x.props.href.startsWith("/produtos/precos")) achados.push(x.props.href);
          Object.values(x.props).forEach(andar);
        }
      };
      andar(arvore);
      return achados;
    };
    cenario.permissoes = new Set(["connect.gerir", "integracoes.gerir", "preco.alterar"]);
    let arvore = await Integracao({ searchParams: Promise.resolve({}) } as never);
    let t = limpo(texto(arvore));
    emOrdem(t, "Liberar operações", "Preço de venda da Ora (ativação)", "O que Santa Cândida (fictícia) cobra no Vender pela ativação de cada plano",
      "10 GB", "Nogle R$ 20,00", "Ora R$ 17,90", "Alterar", "20 GB", "Nogle R$ 30,00", "Ora: sem preço no caixa", "Alterar",
      "em Alterar, escolha a rede inteira ou uma loja só", "no Pix da Nogle pago direto pelo cliente, vale o da Nogle", "Todas as funções da Nogle");
    expect(enderecos(arvore)).toEqual(["/produtos/precos?variante=va1", "/produtos/precos?variante=va2"]);
    // Quem gere sem alterar preço vê os preços, sem o caminho para mudar; o plano sem o serviço no caixa fica sem preço.
    cenario.permissoes = new Set(["connect.gerir"]);
    cenario.tabelas.variantes = [{ id: "va1", sku: "ATV-1718", ativa: true, organizacao_id: "rede", produtos: { tipo: "ativacao", ativo: true } }];
    arvore = await Integracao({ searchParams: Promise.resolve({}) } as never);
    t = limpo(texto(arvore));
    emOrdem(t, "10 GB", "Ora R$ 17,90", "20 GB", "Ora: sem preço no caixa", "quem muda é quem altera preços");
    expect(enderecos(arvore)).toEqual([]);
    expect(t).not.toContain("Alterar");
    // Sem a leitura dos preços, a página de erro (não um preço da Ora em branco como se não existisse).
    cenario.erroDaRpc = { code: "XX000" };
    await expect(Integracao({ searchParams: Promise.resolve({}) } as never)).rejects.toThrow("falha: connect_integracao");
  });
});

describe("T4c: a recarga pelo Pix da Nogle que não foi paga (a decisão do dono de 15/12/2026)", () => {
  const DONO = [{ papel: "dono", escopo: "organizacao", unidade_id: null }];
  const formularios = async () => etiquetas(await Connect({ searchParams: Promise.resolve({}) } as never), "form").filter((f) => f.action === encerrarRecargaNaoPaga);
  const operacaoDe = (form: Linha) => etiquetas(form.children, "input").find((i) => i.name === "operacao")?.value;
  const SEM_O_CAIXA = { venda_item_id: null, recebido_na_loja_centavos: null };

  it("só o dono vê o Encerrar: link não pago, com o aviso e o motivo, e só na recarga pelo LINK aceita e sem pagamento confirmado", async () => {
    cenario.vinculos = DONO;
    cenario.tabelas.connect_operacoes = [
      ...OPERACOES,
      // Sem o botão: a recarga pelo crédito da carteira, a do LINK com o pagamento confirmado e a do LINK sem resposta clara.
      { ...OPERACOES[4], id: "op6", numero: 6, metodo_pagamento: "SALDO", link_pagamento: null },
      { ...OPERACOES[4], ...SEM_O_CAIXA, id: "op7", numero: 7, pagamento_confirmado_em: "2026-11-25T14:10:00Z" },
      { ...OPERACOES[4], ...SEM_O_CAIXA, id: "op8", numero: 8, situacao: "resultado_desconhecido" },
      // Com o botão: a que o cliente paga direto à Nogle, registrada pelo próprio dono (o banco também deixa).
      { ...OPERACOES[4], ...SEM_O_CAIXA, id: "op9", numero: 9, vendedor_id: "eu", link_pagamento: "https://pagamento.exemplo/cliente" },
    ];
    const forms = await formularios();
    expect(forms.map(operacaoDe).sort()).toEqual(["op5", "op9"]);
    const form = forms.find((f) => operacaoDe(f) === "op5") as Linha;
    emOrdem(limpo(texto(form.children)), "Confira na Nogle que o Pix não foi pago antes de encerrar.", "Motivo (o que você conferiu na Nogle)", "Encerrar: link não pago");
    expect(etiquetas(form.children, "input").find((i) => i.name === "motivo")).toMatchObject({ required: true, minLength: 10, maxLength: 300 });

    // O gerente da loja, o vendedor e o administrador da rede (sem gerir a Ora Connect) não veem o botão.
    for (const [permissoes, vinculos] of [
      [GERENTE, [{ papel: "gerente", escopo: "unidade", unidade_id: "loja" }]],
      [VENDEDOR, [{ papel: "vendedor", escopo: "unidade", unidade_id: "loja" }]],
      [["integracoes.gerir", "custo.ver"], [{ papel: "administrador", escopo: "organizacao", unidade_id: null }]],
    ] as const) {
      cenario.permissoes = new Set(permissoes);
      cenario.vinculos = [...vinculos];
      expect(await formularios(), vinculos[0].papel).toEqual([]);
      expect(await pagina(Connect), vinculos[0].papel).not.toContain("Encerrar: link não pago");
    }
    expect(cenario.rpc.some((r) => r.nome === "connect_cancelar")).toBe(false);
  });

  it("P0 J10 (27/12): o serviço pago da recarga encerrada que a Nogle confirmou depois não é oferecido de novo; a encerrada sem confirmação volta a valer", async () => {
    cenario.tabelas.venda_itens = [
      { id: "vr1", tipo: "recarga", preco_unitario_centavos: 2_000, quantidade: 1, desconto_centavos: 0, variantes: { nome: "REC-10 GB", sku: "REC-1718" },
        vendas: { numero: 21, situacao: "concluida", unidade_id: "loja", concluida_em: "2026-11-25T12:00:00Z" } },
      { id: "vr2", tipo: "recarga", preco_unitario_centavos: 2_000, quantidade: 1, desconto_centavos: 0, variantes: { nome: "REC-10 GB", sku: "REC-1718" },
        vendas: { numero: 22, situacao: "concluida", unidade_id: "loja", concluida_em: "2026-11-25T12:30:00Z" } },
    ];
    // O banco devolve a marca já extraída (tardia: evidencia->>conferencia_tardia).
    cenario.tabelas.connect_operacoes = [
      { ...OPERACOES[4], id: "c1", venda_item_id: "vr1", situacao: "cancelada", tardia: "true" },
      { ...OPERACOES[4], id: "c2", venda_item_id: "vr2", situacao: "cancelada", tardia: null },
    ];
    const pagos = elementos(await Recarga({ searchParams: Promise.resolve({}) } as never), "PagamentoANogle")[0]?.pagos as { id: string }[] | undefined;
    expect(pagos?.map((p) => p.id)).toEqual(["vr2"]);
    expect(cenario.rpc.every((r) => !["connect_cancelar", "connect_registrar"].includes(r.nome))).toBe(true);
  });

  it("sinaliza a resposta tardia sem oferecer novo pagamento", async () => {
    cenario.vinculos = DONO;
    cenario.tabelas.connect_operacoes = [{ ...OPERACOES[4], situacao: "cancelada", evidencia: { conferencia_tardia: true } }];
    const arvore = await Connect({ searchParams: Promise.resolve({}) } as never);
    expect(texto(arvore)).toContain("Confira a recarga na Nogle antes de repetir");
    expect(elementos(arvore, "PagamentoDaNogle")).toEqual([]);
  });

  it("a recarga encerrada: o aviso, a explicação e o motivo registrado, sem o link nem o QR para pagar, fora da fila do Pix da loja e sem o botão", async () => {
    cenario.vinculos = DONO;
    cenario.tabelas.connect_operacoes = [{ ...OPERACOES[4], situacao: "cancelada", motivo_resolucao: "Conferi na Nogle: o Pix não foi pago (fictício)" }];
    const arvore = await Connect({ searchParams: Promise.resolve({ ok: "encerrada" }) } as never);
    const t = limpo(texto(arvore));
    emOrdem(t, "Recarga encerrada após conferência manual. Ela saiu da fila de consultas", "Recarga · (41) 99999-6666", "Cancelada",
      "recarga encerrada pelo dono após conferência manual na Nogle", "Motivo registrado: Conferi na Nogle: o Pix não foi pago (fictício)");
    expect(elementos(arvore, "PagamentoDaNogle")).toEqual([]);
    for (const fora of ["Pix da Nogle para a loja pagar", "Abrir a página de pagamento da Nogle", "Encerrar: link não pago"]) expect(t).not.toContain(fora);
  });
});

describe("para onde cada formulário volta", () => {
  const enviar = (acao: (d: FormData) => Promise<unknown>, campos: Record<string, string>) => {
    const dados = new FormData();
    for (const [k, v] of Object.entries(campos)) dados.set(k, v);
    return acao(dados);
  };
  const ATIVACAO = { tipo: "ativacao", plano: "1718", metodo: "LINK", ddd: "41", esim: "on",
    documento: "000.000.001-91", nome: "Cliente fictício", data_nascimento: "1990-10-12", cep: "80000-000",
    id_cidade: "4106902", rua: "Rua Fictícia", numero_endereco: "1", bairro: "Centro" };
  const RECARGA = { tipo: "recarga", linha: "(41) 99999-8888", plano: "1718", metodo: "LINK" };

  it("salva somente as condições, preserva a chave do envio e recusa troca de loja", async () => {
    const loja = "00000000-0000-4000-8000-000000000025";
    const f = { unidade: loja, plano: "1718", modalidade: "anual_avista", valor: "1.099,90", inicio: "2027-01-01",
      fim: "", chave: "00000000-0000-4000-8000-000000000007", motivo: "Tabela da loja" };
    await expect(enviar(definirCondicaoDoPlano, f)).rejects.toThrow("condicao=loja");
    cenario.loja = loja;
    await expect(enviar(definirCondicaoDoPlano, {...f, valor:"0,00"})).rejects.toThrow("condicao=dados");
    expect(cenario.rpc).toEqual([]);
    await expect(enviar(definirCondicaoDoPlano,f)).rejects.toThrow("condicao=salva");
    expect(cenario.rpc).toEqual([{ nome:"connect_definir_condicao", argumentos: {
      p_unidade:loja, p_plano:"1718", p_modalidade:"anual_avista", p_valor:109990, p_inicio:"2027-01-01", p_fim:null, p_chave:f.chave, p_motivo:f.motivo,
    }}]);
    cenario.erroDaRpc = {code:"42501"};
    await expect(enviar(definirCondicaoDoPlano,f)).rejects.toThrow("condicao=permissao");
  });

  it("o erro volta para a aba do formulário; a operação registrada vai para Operações do dia", async () => {
    await expect(enviar(registrarOperacao, { ...RECARGA, linha: "123" })).rejects.toThrow("redirecionou para /connect/recarga?erro=linha");
    await expect(enviar(registrarOperacao, { tipo: "portabilidade", linha: "41999998888", linha_doadora: "1", operadora: "1" })).rejects.toThrow("redirecionou para /connect/portabilidade?erro=linha");
    await expect(enviar(registrarOperacao, { tipo: "ativacao", plano: "1718", metodo: "LINK", ddd: "41", esim: "on", documento: "123", nome: "Cliente fictício" })).rejects.toThrow("redirecionou para /connect/ativar?erro=documento");
    await expect(enviar(registrarOperacao, { tipo: "outra" })).rejects.toThrow("redirecionou para /connect?erro=dados");
    expect(cenario.rpc).toEqual([]);
    cenario.erroDaRpc = { code: "OR012" };
    await expect(enviar(registrarOperacao, RECARGA)).rejects.toThrow("redirecionou para /connect/recarga?erro=nao_habilitada");
    cenario.erroDaRpc = null;
    await expect(enviar(registrarOperacao, RECARGA)).rejects.toThrow("redirecionou para /connect?ok=registrada");
    expect(cenario.rpc.at(-1)).toMatchObject({ nome: "connect_registrar", argumentos: { p_tipo: "recarga", p_pedido: { metodo: "LINK", plano: 1718, linha: "41999998888" } } });
  });

  it.each([
    { aba: "ativar", campos: ATIVACAO },
    { aba: "portabilidade", campos: { tipo: "portabilidade", linha: "41999998888", linha_doadora: "41999997777", operadora: "1", metodo: "LINK" } },
    { aba: "recarga", campos: RECARGA },
  ])("preserva a chave de $aba ao repetir o mesmo formulário após falha da RPC", async ({ aba, campos }) => {
    const chave = "00000000-0000-4000-8000-000000000008";
    const dados = { ...campos, chave } as Record<string, string>;

    cenario.erroDaRpc = { code: "08006" };
    await expect(enviar(registrarOperacao, dados)).rejects.toThrow(`redirecionou para /connect/${aba}?erro=falha`);
    cenario.erroDaRpc = null;
    await expect(enviar(registrarOperacao, dados)).rejects.toThrow("redirecionou para /connect?ok=registrada");

    expect(cenario.rpc).toHaveLength(2);
    expect(cenario.rpc[0]).toEqual(cenario.rpc[1]);
    expect(cenario.rpc[0]).toMatchObject({ nome: "connect_registrar", argumentos: { p_tipo: campos.tipo, p_chave: chave } });
    if (campos.tipo === "portabilidade") expect(cenario.rpc[0]?.argumentos.p_pedido).not.toHaveProperty("metodo");
  });

  it("T3e: as três operações voltam abertas com âncora apenas quando o banco devolve UUID", async () => {
    const id = "00000000-0000-4000-8000-0000000000c1";
    cenario.idRegistrado = id;
    const ativacao = ATIVACAO;
    const portabilidade = { tipo: "portabilidade", linha: "41999998888", linha_doadora: "41999997777", operadora: "1" };
    await expect(enviar(registrarOperacao, ativacao)).rejects.toThrow(`redirecionou para /connect?ok=registrada&op=${id}#op-${id}`);
    await expect(enviar(registrarOperacao, portabilidade)).rejects.toThrow(`redirecionou para /connect?ok=registrada&op=${id}#op-${id}`);
    const exato = async (campos: Record<string, string>) => {
      const falha = await enviar(registrarOperacao, campos).then(() => null, (e: Error) => e.message);
      expect(falha).toBe("redirecionou para /connect?ok=registrada");
    };
    await expect(enviar(registrarOperacao, RECARGA)).rejects.toThrow(`redirecionou para /connect?ok=registrada&op=${id}#op-${id}`);
    cenario.idRegistrado = "não é uuid";
    await exato(ativacao);
    cenario.idRegistrado = null;
    await exato(portabilidade);
    expect(cenario.rpc.map((r) => r.nome)).toEqual(Array(5).fill("connect_registrar"));
  });


  it("T4c: o encerramento pede o que foi conferido na Nogle (10 a 300 letras); cada recusa do banco tem o seu aviso", async () => {
    const campos = { operacao: "00000000-0000-4000-8000-000000000010", motivo: "  Conferi na Nogle: o Pix não foi pago (fictício)  " };
    await expect(enviar(encerrarRecargaNaoPaga, { ...campos, operacao: "op5" })).rejects.toThrow("redirecionou para /connect?erro=dados");
    for (const motivo of ["", "Não pagou", "x".repeat(301)]) {
      await expect(enviar(encerrarRecargaNaoPaga, { ...campos, motivo })).rejects.toThrow("redirecionou para /connect?erro=conferencia_na_nogle");
    }
    expect(cenario.rpc).toEqual([]);
    for (const [code, erro] of [["42501", "so_o_dono_encerra"], ["22023", "encerramento_nao_feito"], ["P0002", "nao_encontrado"], ["08006", "falha"]]) {
      cenario.erroDaRpc = { code: code as string };
      await expect(enviar(encerrarRecargaNaoPaga, campos)).rejects.toThrow(`redirecionou para /connect?erro=${erro}`);
    }
    cenario.erroDaRpc = null;
    await expect(enviar(encerrarRecargaNaoPaga, campos)).rejects.toThrow("redirecionou para /connect?ok=encerrada");
    expect(cenario.rpc).toHaveLength(5);
    expect(cenario.rpc.at(-1)).toEqual({ nome: "connect_encerrar_recarga_nao_paga", argumentos: { p_operacao: campos.operacao, p_motivo: "Conferi na Nogle: o Pix não foi pago (fictício)" } });
    expect(await pagina(Connect, { erro: "so_o_dono_encerra" })).toContain("Só o dono encerra a recarga pelo Pix da Nogle que não foi paga.");
    expect(await pagina(Connect, { erro: "encerramento_nao_feito" })).toContain("A recarga não foi encerrada: ela já não espera o Pix da Nogle");
    expect(await pagina(Connect, { erro: "conferencia_na_nogle" })).toContain("Escreva o que conferiu na Nogle, de 10 a 300 letras");
  });

  it("a liberação volta para a aba Integração Nogle", async () => {
    await expect(enviar(habilitarOperacao, { tipo: "recarga", habilitar: "sim", evidencia: "curta" })).rejects.toThrow("redirecionou para /connect/integracao?erro=evidencia");
    cenario.erroDaRpc = { code: "42501" };
    await expect(enviar(habilitarOperacao, { tipo: "recarga", habilitar: "sim", evidencia: "Conferido com a Nogle (fictício)" })).rejects.toThrow("redirecionou para /connect/integracao?erro=sem_permissao");
    cenario.erroDaRpc = null;
    await expect(enviar(habilitarOperacao, { tipo: "recarga", habilitar: "sim", evidencia: "Conferido com a Nogle (fictício)" })).rejects.toThrow("redirecionou para /connect/integracao?ok=habilitacao");
  });
});
