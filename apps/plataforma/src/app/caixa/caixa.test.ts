// /caixa, saída autorizada (lote L7c), com a sessão e o Supabase SIMULADOS: nenhuma credencial, dados
// fictícios. O que cada pessoa vê (quem pede, quem autoriza), o que a tela mostra em cada estado (sem a
// tabela no banco, falha de leitura, nomes não lidos) e o que as ações mandam ao banco. As regras do banco
// estão em packages/banco/src/caixa-saida.test.ts.
import { isValidElement, type ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const LOJA = "00000000-0000-4000-8000-0000000000cc";
const OUTRA = "00000000-0000-4000-8000-0000000000dd";
const ANA = "00000000-0000-4000-8000-0000000000a1";
const GERENTE = "00000000-0000-4000-8000-0000000000f0";
const CAIXA_DA_ANA = "00000000-0000-4000-9000-0000000000c1";
const CAIXA_DO_GERENTE = "00000000-0000-4000-9000-0000000000c2";
const CAIXA_DE_FORA = "00000000-0000-4000-9000-0000000000c3";
const S1 = "00000000-0000-4000-9000-0000000000e1";
const S2 = "00000000-0000-4000-9000-0000000000e2";
const S3 = "00000000-0000-4000-9000-0000000000e3";
const S4 = "00000000-0000-4000-9000-0000000000e4";

type Linha = Record<string, unknown>;
type Erro = { code: string; message?: string };
const cenario = vi.hoisted(() => ({
  usuario: "",
  confere: false,
  gereContas:false,
  tabelas: {} as Record<string, Record<string, unknown>[]>,
  errosDasTabelas: {} as Record<string, { code: string }>,
  /** Filtros de cada leitura: "tabela coluna=valor". */
  filtros: [] as string[],
  chamadas: [] as { nome: string; argumentos: Record<string, unknown> }[],
  respostas: {} as Record<string, { data: unknown; error: null | { code: string; message?: string } }>,
}));
vi.mock("next/headers", () => ({ cookies: async () => ({ getAll: () => [], set: () => undefined }) }));
vi.mock("next/navigation", () => ({ redirect: (destino: string) => { throw new Error(`redirecionou para ${destino}`); } }));

class Consulta {
  linhas: Linha[];
  erro: Erro | null;
  constructor(readonly tabela: string) {
    this.linhas = [...(cenario.tabelas[tabela] ?? [])];
    this.erro = cenario.errosDasTabelas[tabela] ?? null;
  }
  semCorpo = false;
  contar = false;
  inicio = 0;
  fim?: number;
  range(de: number, ate: number) {
    this.inicio = de;
    this.fim = ate + 1;
    return this;
  }
  select(_colunas?: string, opcoes?: { head?: boolean; count?: string }) {
    this.semCorpo = opcoes?.head === true;
    this.contar = opcoes?.count === "exact";
    return this;
  }
  eq(coluna: string, valor: unknown) {
    cenario.filtros.push(`${this.tabela} ${coluna}=${String(valor)}`);
    this.linhas = this.linhas.filter((l) => l[coluna] === valor);
    return this;
  }
  in(coluna: string, valores: unknown[]) {
    cenario.filtros.push(`${this.tabela} ${coluna} em ${valores.length}`);
    this.linhas = this.linhas.filter((l) => valores.includes(l[coluna]));
    return this;
  }
  order(coluna: string) {
    if (coluna === "id") this.linhas.sort((a, b) => Number(a.id) - Number(b.id));
    return this;
  }
  limit(n: number) { this.fim = this.inicio + n; return this; }
  maybeSingle() { return Promise.resolve(this.erro ? { data: null, error: this.erro } : { data: this.linhas.slice(this.inicio, this.fim)[0] ?? null, error: null }); }
  then(resolver: (r: { data: Linha[] | null; error: Erro | null; count?: number }) => unknown) {
    // HEAD não entrega o JSON do PostgREST. A contagem exata é de todas as linhas filtradas, antes do limite.
    if (this.erro) return Promise.resolve({ data: null, error: this.semCorpo ? { code: "" } : this.erro }).then(resolver);
    const data = this.semCorpo ? null : this.linhas.slice(this.inicio, this.fim);
    return Promise.resolve({ data, error: null, ...(this.contar ? { count: this.linhas.length } : {}) }).then(resolver);
  }
}
const supabase = {
  from: (tabela: string) => new Consulta(tabela),
  rpc: async (nome: string, argumentos: Record<string, unknown> = {}) => {
    if (nome === "tem_permissao") return { data: argumentos.p_permissao === "caixa.conferir" && cenario.confere, error: null };
    cenario.chamadas.push({ nome, argumentos });
    return cenario.respostas[nome] ?? { data: null, error: { code: "PGRST202" } };
  },
};
vi.mock("../../lib/acesso/sessao", () => ({
  FalhaDoServico: class FalhaDoServico extends Error {},
  obterSessao: async () => ({
    // VEL-b: as permissões vêm no molde da sessão, pela mesma regra do rpc simulado.
    molde: { permissoes: { has: (p: string) => Boolean((p === "caixa.conferir" && cenario.confere) || (p === "conta_pagar.gerir" && cenario.gereContas)) }, nome: null, vinculos: [], pendencias: { aprovacoes: 0, notas: 0 } },
    usuario: { id: cenario.usuario },
    situacao: { usuario_ativo: true, sessao_no_turno: true, unidade_id: LOJA, unidade_nome: "Santa Cândida (teste)", turno_termina_em: "2026-11-13T23:00:00Z" },
    supabase,
  }),
}));

import { ERROS_DA_SAIDA } from "../../lib/caixa/saidas";
import { cancelarSaida, decidirSaida, fecharCaixa, pedirSaida, quitarContaPelaSaida } from "./acoes";
import Caixa from "./page";

// ---------------------------------------------------------------------------------------------
// Leitura da árvore: só os quadros das saídas (componentes desta página) são executados.
// ---------------------------------------------------------------------------------------------
const LOCAIS = new Set(["MinhasSaidas", "SaidasParaAutorizar", "FormularioDoFechamento"]);
const executar = (x: ReactElement<Linha>) => (x.type as (p: unknown) => unknown)(x.props);
const local = (x: ReactElement<Linha>) => typeof x.type === "function" && LOCAIS.has(x.type.name);
function visivel(v: unknown): string {
  const pedacos: string[] = [];
  const andar = (x: unknown): void => {
    if (Array.isArray(x)) x.forEach(andar);
    else if (typeof x === "string" || typeof x === "number") pedacos.push(String(x));
    else if (isValidElement<Linha>(x)) {
      if (local(x)) andar(executar(x));
      else if (typeof x.type === "string") andar(x.props.children);
      else andar(typeof x.type === "function" && x.type.name === "MoldeReal" ? x.props.children : [x.props.titulo, x.props.subtitulo, x.props.children]);
    }
  };
  andar(v);
  return pedacos.join(" ").replace(/\s+/g, " ");
}
function percorrer(v: unknown, visitar: (x: ReactElement<Linha>) => void) {
  const andar = (x: unknown): void => {
    if (Array.isArray(x)) x.forEach(andar);
    else if (isValidElement<Linha>(x)) {
      visitar(x);
      if (local(x)) andar(executar(x));
      else andar(Object.values(x.props));
    }
  };
  andar(v);
}
/** Os cartões, na ordem da tela. */
function cartoes(v: unknown): string[] {
  const titulos: string[] = [];
  percorrer(v, (x) => { if (typeof x.type === "function" && x.type.name === "Cartao") titulos.push(String(x.props.titulo)); });
  return titulos;
}
/** Os formulários: nome da ação e campos escondidos. */
function formularios(v: unknown): { acao: string; campos: Record<string, string> }[] {
  const achados: { acao: string; campos: Record<string, string> }[] = [];
  percorrer(v, (x) => {
    if (x.type !== "form") return;
    const campos: Record<string, string> = {};
    percorrer(x.props.children, (y) => { if (y.type === "input" && y.props.type === "hidden") campos[String(y.props.name)] = String(y.props.value); });
    achados.push({ acao: (x.props.action as { name: string }).name, campos });
  });
  return achados;
}
const pagina = async (parametros: Record<string, string> = {}) => (await Caixa({ searchParams: Promise.resolve(parametros) })) as ReactElement;
const destinoDe = async (acao: Promise<unknown>) => {
  try { await acao; } catch (e) { return (e as Error).message.replace("redirecionou para ", ""); }
  throw new Error("a ação não redirecionou");
};
const formulario = (campos: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(campos)) f.set(k, v);
  return f;
};

const saida = (id: string, caixa: string, pedidaPor: string, situacao: string, extra: Linha = {}) => ({
  id, caixa_id: caixa, unidade_id: LOJA, valor_centavos: 3_000, motivo: "Pagar o motoboy", pedida_por: pedidaPor,
  pedida_em: "2026-11-13T17:05:00Z", situacao, motivo_decisao: null, decidida_em: null, ...extra,
});

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  Object.assign(cenario, {
    usuario: ANA, confere: false, gereContas:false, errosDasTabelas: {}, filtros: [], chamadas: [], respostas: {},
    tabelas: {
      caixas: [
        { id: CAIXA_DA_ANA, operador_id: ANA, unidade_id: LOJA, situacao: "aberto", aberto_em: "2026-11-13T12:00:00Z", fundo_centavos: 10_000 },
        { id: CAIXA_DO_GERENTE, operador_id: GERENTE, unidade_id: LOJA, situacao: "aberto", aberto_em: "2026-11-13T12:00:00Z", fundo_centavos: 5_000 },
      ],
      caixa_movimentos: [
        { caixa_id: CAIXA_DA_ANA, tipo: "fundo", meio: "dinheiro", valor_centavos: 10_000 },
        { caixa_id: CAIXA_DA_ANA, tipo: "saida_autorizada", meio: "dinheiro", valor_centavos: -2_000 },
      ],
      caixa_saidas: [
        saida(S1, CAIXA_DA_ANA, ANA, "pendente"),
        saida(S2, CAIXA_DA_ANA, ANA, "negada", { valor_centavos: 1_500, motivo: "Lanche da equipe", motivo_decisao: "Não é despesa da loja", decidida_em: "2026-11-13T16:00:00Z" }),
        saida(S3, CAIXA_DO_GERENTE, GERENTE, "pendente", { valor_centavos: 4_000, motivo: "Compra de material de limpeza" }),
        { ...saida(S4, CAIXA_DE_FORA, ANA, "pendente"), unidade_id: OUTRA },
      ],
      perfis_usuario: [{ id: ANA, nome: "Ana Teste" }, { id: GERENTE, nome: "Gerente Teste" }],
    },
  });
});
afterEach(() => { vi.restoreAllMocks(); });

describe("/caixa: quem está com o caixa aberto pede a saída (L7c)", () => {
  it("separa a gaveta do cartão ao conferir a venda", async () => {
    (cenario.tabelas.caixa_movimentos ??= []).push({ caixa_id: CAIXA_DA_ANA, tipo: "recebimento", meio: "cartao_picpay", valor_centavos: 5_000 });
    const t = visivel(await pagina());
    expect(t).toContain("Dinheiro esperado na gaveta R$ 80,00");
    expect(t).toContain("Cartão na maquininha PicPay R$ 50,00");
    // Quando o caixa abriu (no fuso de São Paulo): um caixa esquecido aberto de outro dia aparece.
    expect(t).toContain("Meu caixa aberto Aberto em 13/11, 09:00");
  });

  it("pede com valor e motivo e acompanha os pedidos deste caixa: o pendente pode ser cancelado, o negado mostra o motivo", async () => {
    const tela = await pagina();
    const t = visivel(tela);
    expect(t).toContain("Saída de dinheiro");
    expect(t).toContain("O gerente ou o dono autoriza.");
    expect(t).toContain("Retire o dinheiro da gaveta só depois de autorizado");
    expect(t).toContain("R$ 30,00 · Pagar o motoboy aguardando autorização Cancelar");
    expect(t).toContain("R$ 15,00 · Lanche da equipe Motivo de negar: Não é despesa da loja negada");
    // A gaveta já desconta a saída autorizada e não soma cartão.
    expect(t).toContain("Dinheiro esperado na gaveta R$ 80,00");
    expect(t).toContain("− saídas autorizadas");
    // O pedido pendente avisa no fechamento.
    expect(t).toContain("Há 1 pedido de saída aguardando autorização: depois de fechar o caixa, ele não pode mais ser autorizado.");
    expect(formularios(tela).map((f) => f.acao)).toEqual(["movimentarCaixa", "pedirSaida", "cancelarSaida", "fecharCaixa"]);
    expect(formularios(tela).find((f) => f.acao === "cancelarSaida")?.campos).toEqual({ saida: S1 });
    // T3c: o formulário de fechar é o mesmo do Vender; daqui, ele volta ao /caixa.
    expect(formularios(tela).find((f) => f.acao === "fecharCaixa")?.campos).toEqual({ voltar: "/caixa" });
    // A vendedora não autoriza: o quadro de autorizar nem é lido.
    expect(cartoes(tela)).toEqual(["Meu caixa aberto", "Suprimento ou sangria", "Saída de dinheiro", "Fechar caixa"]);
    expect(cenario.filtros.filter((f) => f.startsWith("caixa_saidas"))).toEqual([
      `caixa_saidas caixa_id=${CAIXA_DA_ANA}`, `caixa_saidas caixa_id=${CAIXA_DA_ANA}`, "caixa_saidas situacao=pendente",
    ]);
  });

  it("o resumo por meio inclui o dinheiro após a primeira página e exclui o outro caixa", async () => {
    cenario.tabelas.caixa_movimentos = [
      ...Array.from({ length: 501 }, (_, i) => ({ id: i + 1, caixa_id: CAIXA_DA_ANA, meio: "cartao_picpay", valor_centavos: 100 })),
      { id: 502, caixa_id: CAIXA_DA_ANA, meio: "dinheiro", valor_centavos: "1500" },
      { id: 503, caixa_id: CAIXA_DO_GERENTE, meio: "dinheiro", valor_centavos: 7000 },
    ];
    const t = visivel(await pagina());
    expect(t).toContain("Dinheiro esperado na gaveta R$ 15,00");
    expect(t).toContain("R$ 501,00");
  });

  it("o fechamento conta pedidos pendentes deste caixa além dos 20 exibidos", async () => {
    const selecionar = vi.spyOn(Consulta.prototype, "select");
    const limitar = vi.spyOn(Consulta.prototype, "limit");
    cenario.tabelas.caixa_saidas = [
      ...Array.from({ length: 21 }, () => saida(S1, CAIXA_DA_ANA, ANA, "negada")),
      saida(S2, CAIXA_DA_ANA, ANA, "pendente"), saida(S3, CAIXA_DO_GERENTE, GERENTE, "pendente"),
    ];
    expect(visivel(await pagina())).toContain("Há 1 pedido de saída aguardando autorização");
    const contagem = selecionar.mock.calls.findIndex(([colunas, opcoes]) => colunas === "id" && opcoes?.count === "exact" && !opcoes.head);
    expect(contagem).toBeGreaterThanOrEqual(0);
    const consulta = selecionar.mock.contexts[contagem];
    expect(limitar.mock.calls.filter((_, i) => limitar.mock.contexts[i] === consulta)).toEqual([[1]]);
  });

  it("as mensagens das ações aparecem no topo; parâmetro desconhecido não mostra nada", async () => {
    expect(visivel(await pagina({ saida: "pedida" }))).toContain("Pedido de saída enviado: o gerente ou o dono autoriza.");
    expect(visivel(await pagina({ erro_saida: "acima" }))).toContain("A saída passa do dinheiro que há no caixa.");
    const t = visivel(await pagina({ saida: "__proto__", erro_saida: "toString" }));
    expect(t).not.toContain("Pedido de saída enviado");
    expect(t).not.toContain("Confira os dados");
  });
});

describe("/caixa: o gerente ou o dono autoriza (L7c)", () => {
  beforeEach(() => {
    cenario.usuario = GERENTE;
    cenario.confere = true;
  });

  it("vê os pendentes da loja com quem pediu e quando; autoriza ou nega com motivo; no próprio pedido não há botão", async () => {
    cenario.tabelas.caixas = cenario.tabelas.caixas?.filter((c) => c.operador_id !== GERENTE) ?? [];
    const tela = await pagina();
    const t = visivel(tela);
    expect(t).toContain("Saídas para autorizar");
    expect(t).toContain("R$ 30,00 Ana Teste · 13/11, 14:05 Pagar o motoboy Autorizar Motivo para negar Negar");
    expect(t).toContain("R$ 40,00 Gerente Teste · 13/11, 14:05 Compra de material de limpeza Seu pedido: outra pessoa (gerente ou dono) autoriza.");
    // Só os pendentes desta loja: o da outra loja e o negado não aparecem.
    expect(t).not.toContain("Lanche da equipe");
    expect(cenario.filtros).toEqual(expect.arrayContaining([`caixa_saidas unidade_id=${LOJA}`, "caixa_saidas situacao=pendente", "perfis_usuario id em 2"]));
    expect(formularios(tela).filter((f) => f.acao === "decidirSaida").map((f) => f.campos)).toEqual([
      { saida: S1, decisao: "autorizar" }, { saida: S1, decisao: "negar" },
    ]);
    // Alguém espera no balcão: o quadro de autorizar vem antes de tudo.
    expect(cartoes(tela)).toEqual(["Saídas para autorizar", "Abrir caixa", "Outros caixas abertos nesta loja", "Caixas fechados para conferir"]);
  });

  it("só o próprio pedido pendente: o quadro fica no lugar de sempre, depois do caixa", async () => {
    cenario.tabelas.caixa_saidas = cenario.tabelas.caixa_saidas?.filter((s) => s.pedida_por === GERENTE) ?? [];
    const tela = await pagina();
    expect(cartoes(tela)).toEqual(["Meu caixa aberto", "Suprimento ou sangria", "Saída de dinheiro", "Fechar caixa", "Saídas para autorizar", "Outros caixas abertos nesta loja", "Caixas fechados para conferir"]);
    expect(formularios(tela).filter((f) => f.acao === "decidirSaida")).toEqual([]);
  });

  it("vê os caixas que outras pessoas deixaram abertos na loja (quem, desde quando, o fundo), sem botão; os fechados dizem de quem são e quando fecharam", async () => {
    (cenario.tabelas.caixas ??= []).push(
      { id: CAIXA_DE_FORA, operador_id: ANA, unidade_id: OUTRA, situacao: "aberto", aberto_em: "2026-11-10T12:00:00Z", fundo_centavos: 7_000 },
      { id: "00000000-0000-4000-9000-0000000000c4", operador_id: ANA, unidade_id: LOJA, situacao: "fechado", aberto_em: "2026-11-12T11:00:00Z", fundo_centavos: 10_000,
        fechado_em: "2026-11-12T21:30:00Z", esperado_centavos: 15_000, contado_centavos: 15_000, diferenca_centavos: 0, observacao_fechamento: null },
    );
    const tela = await pagina();
    const t = visivel(tela);
    expect(t).toContain("Outros caixas abertos nesta loja Cada pessoa fecha o próprio caixa. Os valores abaixo são do livro, não uma contagem física. Ana Teste · aberto em 13/11/2026, 09:00 Fundo inicial (não é receita) R$ 100,00 Ver livro deste caixa");
    // O próprio caixa fica no quadro de sempre; o da outra loja não aparece.
    expect(t).not.toContain("Gerente Teste · aberto em");
    expect(t).not.toContain("R$ 70,00");
    expect(t).toContain("Ana Teste · fechado em 12/11, 18:30 Esperado R$ 150,00 · contado R$ 150,00 · sem diferença");
    // Ler não muda nada: o único formulário a mais é o de conferir o fechado.
    expect(formularios(tela).map((f) => f.acao)).toEqual(["decidirSaida", "decidirSaida", "movimentarCaixa", "pedirSaida", "cancelarSaida", "fecharCaixa", "conferirCaixa"]);
    expect(cenario.filtros).toEqual(expect.arrayContaining([`caixas unidade_id=${LOJA}`, "caixas situacao=aberto", "caixas situacao=fechado"]));
  });

  it("gestão confere livro do outro caixa, não confunde fundo, dinheiro e cartão nem lê outra loja", async () => {
    (cenario.tabelas.caixas ??= []).push({id:CAIXA_DE_FORA,operador_id:ANA,unidade_id:OUTRA,situacao:"aberto",aberto_em:"2026-11-10T12:00:00Z",fundo_centavos:7000});
    (cenario.tabelas.caixa_movimentos ??= []).push(
      {id:3,caixa_id:CAIXA_DA_ANA,meio:"dinheiro",valor_centavos:1500},
      {id:4,caixa_id:CAIXA_DA_ANA,meio:"cartao_picpay",valor_centavos:5000},
      {id:5,caixa_id:CAIXA_DE_FORA,meio:"dinheiro",valor_centavos:7000},
    );
    const semEscolha=visivel(await pagina());
    expect(semEscolha).toContain("Ver livro deste caixa");
    expect(cenario.filtros).not.toContain(`caixa_movimentos caixa_id=${CAIXA_DA_ANA}`);
    cenario.filtros=[];
    const t=visivel(await pagina({caixa_aberto:CAIXA_DA_ANA}));
    expect(t).toContain("Fundo inicial (não é receita) R$ 100,00 Dinheiro esperado na gaveta R$ 95,00");
    // O cartão do livro aparece fora da gaveta, sem alterar o caixa próprio ou as ações.
    expect(t).toContain("Cartão na maquininha PicPay (fora da gaveta) R$ 50,00");
    expect(t).not.toContain("R$ 70,00");
    expect(cenario.filtros).toContain(`caixa_movimentos caixa_id=${CAIXA_DA_ANA}`);
    expect(cenario.filtros).not.toContain(`caixa_movimentos caixa_id=${CAIXA_DE_FORA}`);
    cenario.filtros=[];
    expect(visivel(await pagina({caixa_aberto:CAIXA_DE_FORA}))).not.toContain("Fechar resumo");
    expect(cenario.filtros).not.toContain(`caixa_movimentos caixa_id=${CAIXA_DE_FORA}`);
  });

  it("gestão distingue zero apurado, livro sem lançamento e leitura indisponível", async () => {
    // Sem caixa próprio, uma falha no outro livro não impede a página e não inventa zero.
    cenario.tabelas.caixas = cenario.tabelas.caixas?.filter(c=>c.operador_id!==GERENTE) ?? [];
    cenario.tabelas.caixa_movimentos = [{id:1,caixa_id:CAIXA_DA_ANA,meio:"dinheiro",valor_centavos:10000},{id:2,caixa_id:CAIXA_DA_ANA,meio:"dinheiro",valor_centavos:-10000}];
    expect(visivel(await pagina({caixa_aberto:CAIXA_DA_ANA}))).toContain("Fundo inicial (não é receita) R$ 100,00 Dinheiro esperado na gaveta R$ 0,00");
    cenario.tabelas.caixa_movimentos=[];
    expect(visivel(await pagina({caixa_aberto:CAIXA_DA_ANA}))).toContain("Dinheiro esperado na gaveta Sem lançamento");
    cenario.errosDasTabelas.caixa_movimentos={code:"57014"};
    expect(visivel(await pagina({caixa_aberto:CAIXA_DA_ANA}))).toContain("Dinheiro esperado na gaveta Indisponível");
  });

  it("a vendedora não vê o caixa de outra pessoa: a loja inteira nem é lida", async () => {
    cenario.usuario = ANA;
    cenario.confere = false;
    const tela = await pagina({caixa_aberto:CAIXA_DO_GERENTE});
    expect(cartoes(tela)).not.toContain("Outros caixas abertos nesta loja");
    expect(cenario.filtros).not.toContain(`caixa_movimentos caixa_id=${CAIXA_DO_GERENTE}`);
    expect(cenario.filtros.filter((f) => f.startsWith("caixas "))).toEqual([`caixas operador_id=${ANA}`, `caixas unidade_id=${LOJA}`, "caixas situacao=aberto"]);
  });

  it("achado 18 (06/12): o nome da equipe vem da nomes_da_equipe (só id e nome), sem ler o perfil dos colegas; falha dela não inventa nome", async () => {
    // A perfis_ler dá ao gerente só o próprio perfil; a função dá o nome de quem é da loja.
    cenario.tabelas.perfis_usuario = [{ id: GERENTE, nome: "Gerente Teste" }];
    cenario.respostas.nomes_da_equipe = { data: [{ id: ANA, nome: "Ana Teste" }, { id: GERENTE, nome: "Gerente Teste" }], error: null };
    const t = visivel(await pagina());
    expect(t).toContain("R$ 30,00 Ana Teste · 13/11, 14:05 Pagar o motoboy");
    expect(t).toContain("Ana Teste · aberto em 13/11/2026, 09:00");
    expect(t).not.toContain("nome indisponível");
    expect(cenario.chamadas.filter((c) => c.nome === "nomes_da_equipe").map((c) => [...(c.argumentos.p_pessoas as string[])].sort())).toEqual([[ANA, GERENTE].sort()]);
    expect(cenario.filtros.filter((f) => f.startsWith("perfis_usuario"))).toEqual([]);
    cenario.respostas.nomes_da_equipe = { data: null, error: { code: "57014" } };
    expect(visivel(await pagina())).toContain("R$ 30,00 nome indisponível · 13/11, 14:05");
    expect(vi.mocked(console.error).mock.calls).toContainEqual(["caixa: falha ao ler os nomes de quem pediu saída", { codigo: "57014" }]);
  });

  it("nome de quem pediu não lido: o pedido aparece sem nome inventado", async () => {
    cenario.errosDasTabelas.perfis_usuario = { code: "57014" };
    const t = visivel(await pagina());
    expect(t).toContain("R$ 30,00 nome indisponível · 13/11, 14:05");
    expect(vi.mocked(console.error).mock.calls).toContainEqual(["caixa: falha ao ler os nomes de quem pediu saída", { codigo: "57014" }]);
  });
});

describe("/caixa: banco sem a saída autorizada ou com falha", () => {
  it("tabela ausente (migration do L7c não aplicada): o caixa segue igual e os quadros dizem que a função não está disponível", async () => {
    cenario.usuario = GERENTE;
    cenario.confere = true;
    cenario.errosDasTabelas.caixa_saidas = { code: "PGRST205" };
    const tela = await pagina();
    const t = visivel(tela);
    expect(t.split(ERROS_DA_SAIDA.indisponivel).length - 1).toBe(2);
    expect(t).toContain("A consulta de saídas pendentes ainda não está disponível");
    expect(t).toContain("Meu caixa aberto");
    expect(formularios(tela).map((f) => f.acao)).toEqual(["movimentarCaixa", "fecharCaixa"]);
    expect(vi.mocked(console.error)).not.toHaveBeenCalled();
  });

  it("falha de leitura: aviso no lugar da lista, nunca lista vazia, e o registro leva só o código", async () => {
    cenario.usuario = GERENTE;
    cenario.confere = true;
    cenario.errosDasTabelas.caixa_saidas = { code: "57014" };
    const tela = await pagina();
    const t = visivel(tela);
    expect(t.split("Não deu para ler os pedidos de saída agora").length - 1).toBe(2);
    expect(t).not.toContain("Nenhum pedido de saída esperando autorização");
    expect(t).toContain("Não foi possível conferir as saídas pendentes");
    expect(formularios(tela).map((f) => f.acao)).toContain("fecharCaixa");
    // Pedir continua possível: a leitura falhou, a função existe.
    expect(formularios(tela).map((f) => f.acao)).toContain("pedirSaida");
    expect(vi.mocked(console.error).mock.calls).toContainEqual(["caixa: falha ao ler os pedidos de saída", { codigo: "57014" }]);
  });

  it("pedido em forma inesperada é falha, não lista vazia", async () => {
    cenario.tabelas.caixa_saidas = [{ ...saida(S1, CAIXA_DA_ANA, ANA, "pendente"), situacao: "aprovada" }];
    expect(visivel(await pagina())).toContain("Não deu para ler os pedidos de saída agora");
    cenario.tabelas.caixa_saidas = [{ ...saida(S1, CAIXA_DA_ANA, ANA, "pendente"), valor_centavos: 1.5 }];
    expect(visivel(await pagina())).toContain("Não deu para ler os pedidos de saída agora");
  });
});

describe("ações da saída autorizada", () => {
  it("pedir: valor e motivo conferidos antes do banco; a chave do formulário vai junto", async () => {
    const chave = "3f2b8a4e-1c2d-4e5f-8a9b-0c1d2e3f4a5b";
    cenario.respostas.caixa_pedir_saida = { data: S1, error: null };
    expect(await destinoDe(pedirSaida(formulario({ valor: "30,00", motivo: "  Pagar   o motoboy ", chave })))).toBe("/caixa?saida=pedida");
    expect(cenario.chamadas).toEqual([{ nome: "caixa_pedir_saida", argumentos: { p_valor: 3_000, p_motivo: "Pagar o motoboy", p_chave: chave } }]);
    cenario.chamadas = [];
    expect(await destinoDe(pedirSaida(formulario({ valor: "0", motivo: "Pagar o motoboy", chave })))).toBe("/caixa?erro_saida=valor");
    expect(await destinoDe(pedirSaida(formulario({ valor: "trinta", motivo: "Pagar o motoboy", chave })))).toBe("/caixa?erro_saida=valor");
    expect(await destinoDe(pedirSaida(formulario({ valor: "30,00", motivo: "ok", chave })))).toBe("/caixa?erro_saida=motivo");
    expect(await destinoDe(pedirSaida(formulario({ valor: "30,00", motivo: "x".repeat(201), chave })))).toBe("/caixa?erro_saida=motivo");
    expect(cenario.chamadas).toEqual([]);
  });

  it("pedir: chave inválida no formulário vira uma nova; os erros do banco viram mensagem", async () => {
    cenario.respostas.caixa_pedir_saida = { data: S1, error: null };
    await destinoDe(pedirSaida(formulario({ valor: "30", motivo: "Pagar o motoboy", chave: "repetida" })));
    expect(String(cenario.chamadas[0]?.argumentos.p_chave)).toMatch(/^[0-9a-f-]{36}$/);
    const casos: [Erro, string][] = [
      [{ code: "23514", message: "A saída passa do dinheiro que há no caixa" }, "acima"],
      [{ code: "OR008", message: "Nenhum caixa aberto" }, "sem_caixa"],
      [{ code: "42501", message: "Sem permissão para mexer em caixa nesta loja" }, "permissao"],
      [{ code: "OR004", message: "Chave de idempotência já usada em outra operação" }, "dados"],
      [{ code: "PGRST202" }, "indisponivel"],
      [{ code: "57014" }, "falha"],
    ];
    for (const [erro, chave] of casos) {
      cenario.respostas.caixa_pedir_saida = { data: null, error: erro };
      expect(await destinoDe(pedirSaida(formulario({ valor: "30", motivo: "Pagar o motoboy" })))).toBe(`/caixa?erro_saida=${chave}`);
    }
  });

  it("decidir: autorizar vai sem motivo; negar exige motivo antes do banco; a resposta do banco escolhe a mensagem", async () => {
    cenario.respostas.caixa_decidir_saida = { data: "autorizada", error: null };
    expect(await destinoDe(decidirSaida(formulario({ saida: S1, decisao: "autorizar" })))).toBe("/caixa?saida=autorizada");
    expect(cenario.chamadas).toEqual([{ nome: "caixa_decidir_saida", argumentos: { p_saida: S1, p_autorizar: true, p_motivo: null } }]);
    cenario.chamadas = [];
    expect(await destinoDe(decidirSaida(formulario({ saida: S1, decisao: "negar", motivo: " " })))).toBe("/caixa?erro_saida=motivo_negar");
    expect(await destinoDe(decidirSaida(formulario({ saida: "1", decisao: "autorizar" })))).toBe("/caixa?erro_saida=dados");
    expect(await destinoDe(decidirSaida(formulario({ saida: S1, decisao: "aprovar" })))).toBe("/caixa?erro_saida=dados");
    expect(cenario.chamadas).toEqual([]);
    cenario.respostas.caixa_decidir_saida = { data: "negada", error: null };
    expect(await destinoDe(decidirSaida(formulario({ saida: S1, decisao: "negar", motivo: "Não é despesa da loja" })))).toBe("/caixa?saida=negada");
    expect(cenario.chamadas).toEqual([{ nome: "caixa_decidir_saida", argumentos: { p_saida: S1, p_autorizar: false, p_motivo: "Não é despesa da loja" } }]);
    const casos: [Erro, string][] = [
      [{ code: "42501", message: "Quem pediu a saída não autoriza a própria saída" }, "propria"],
      [{ code: "P0002", message: "Pedido de saída não encontrado para você" }, "nao_encontrado"],
      [{ code: "22023", message: "Pedido de saída já decidido" }, "decidida"],
      [{ code: "22023", message: "O caixa já foi fechado: negue o pedido ou peça de novo num caixa aberto" }, "fechado"],
      [{ code: "22023", message: "Diga o motivo de negar a saída" }, "motivo_negar"],
      [{ code: "23514", message: "A saída passa do dinheiro que há no caixa" }, "acima"],
    ];
    for (const [erro, chave] of casos) {
      cenario.respostas.caixa_decidir_saida = { data: null, error: erro };
      expect(await destinoDe(decidirSaida(formulario({ saida: S1, decisao: "autorizar" })))).toBe(`/caixa?erro_saida=${chave}`);
    }
  });

  it("cancelar: só o pedido ainda pendente; o já decidido avisa", async () => {
    cenario.respostas.caixa_cancelar_saida = { data: true, error: null };
    expect(await destinoDe(cancelarSaida(formulario({ saida: S1 })))).toBe("/caixa?saida=cancelada");
    expect(cenario.chamadas).toEqual([{ nome: "caixa_cancelar_saida", argumentos: { p_saida: S1 } }]);
    cenario.respostas.caixa_cancelar_saida = { data: false, error: null };
    expect(await destinoDe(cancelarSaida(formulario({ saida: S1 })))).toBe("/caixa?erro_saida=decidida");
    cenario.respostas.caixa_cancelar_saida = { data: null, error: { code: "P0002", message: "Pedido de saída não encontrado para você" } };
    expect(await destinoDe(cancelarSaida(formulario({ saida: S1 })))).toBe("/caixa?erro_saida=nao_encontrado");
    cenario.chamadas = [];
    expect(await destinoDe(cancelarSaida(formulario({ saida: "x" })))).toBe("/caixa?erro_saida=dados");
    expect(cenario.chamadas).toEqual([]);
  });
});

// T3c (ORA-PAY-006): o mesmo fechamento serve ao /caixa e ao Vender; a regra é do banco (public.fechar_caixa: o caixa aberto de
// quem pede; com diferença, pede a explicação).
describe("fechar o caixa: a volta para o /caixa ou para o Vender", () => {
  const FECHADO = { data: [{ esperado: 8_000, contado: 8_000, diferenca: 0 }], error: null };

  it("do /caixa (sem voltar, ou com um valor que não é do Vender): como sempre, de volta ao /caixa", async () => {
    cenario.respostas.fechar_caixa = FECHADO;
    expect(await destinoDe(fecharCaixa(formulario({ contado: "80,00" })))).toBe("/caixa?ok=fechado");
    expect(cenario.chamadas).toEqual([{ nome: "fechar_caixa", argumentos: { p_contado: 8_000, p_observacao: null } }]);
    for (const voltar of ["/caixa", "https://fora.invalid/vender", "/vender?x=1", "/vender#fechar-caixa"]) {
      expect(await destinoDe(fecharCaixa(formulario({ contado: "80,00", voltar })))).toBe("/caixa?ok=fechado");
    }
    expect(await destinoDe(fecharCaixa(formulario({ contado: "oitenta" })))).toBe("/caixa?erro=valor");
    cenario.respostas.fechar_caixa = { data: null, error: { code: "22023", message: "Explique a diferença do caixa" } };
    expect(await destinoDe(fecharCaixa(formulario({ contado: "70,00" })))).toBe("/caixa?erro=dados");
  });

  it("do Vender: fechado, volta ao Vender com o aviso; valor inválido ou recusa do banco reabrem o cartão de fechar e descem até ele", async () => {
    cenario.respostas.fechar_caixa = FECHADO;
    expect(await destinoDe(fecharCaixa(formulario({ contado: "70,00", observacao: "  Troco a mais para um cliente ", voltar: "/vender" })))).toBe("/vender?caixa=fechado");
    expect(cenario.chamadas).toEqual([{ nome: "fechar_caixa", argumentos: { p_contado: 7_000, p_observacao: "Troco a mais para um cliente" } }]);
    cenario.chamadas = [];
    for (const contado of ["", "-1", "oitenta"]) {
      expect(await destinoDe(fecharCaixa(formulario({ contado, voltar: "/vender" })))).toBe("/vender?erro=valor&fechar=1#fechar-caixa");
    }
    expect(cenario.chamadas).toEqual([]);
    const casos: [Erro, string][] = [
      [{ code: "22023", message: "Explique a diferença do caixa" }, "dados"],
      [{ code: "OR008", message: "Nenhum caixa aberto" }, "sem_caixa"],
      [{ code: "42501", message: "Sem permissão para mexer em caixa nesta loja" }, "sem_permissao"],
      [{ code: "57014" }, "falha"],
    ];
    for (const [erro, chave] of casos) {
      cenario.respostas.fechar_caixa = { data: null, error: erro };
      expect(await destinoDe(fecharCaixa(formulario({ contado: "80,00", voltar: "/vender" })))).toBe(`/vender?erro=${chave}&fechar=1#fechar-caixa`);
    }
    // A confirmação da senha só volta para as telas da lista dela: do Vender, volta ao /caixa, que tem o mesmo cartão.
    cenario.respostas.fechar_caixa = { data: null, error: { code: "OR033" } };
    expect(await destinoDe(fecharCaixa(formulario({ contado: "80,00", voltar: "/vender" })))).toBe("/conta/confirmar?volta=%2Fcaixa");
  });
});

it("D037 quitação escolhida só pela gerência da loja; vendedor não lê contas e formulário conserva snapshot",async()=>{
  const id="00000000-0000-4000-9000-0000000000b1", versao="2026-11-13T14:00:00Z", vencimento="2026-11-20";
  cenario.tabelas.caixa_saidas=[saida(S1,CAIXA_DA_ANA,ANA,"pendente",{finalidade:"conta"})];
  cenario.tabelas.contas_a_pagar=[{id,unidade_id:LOJA,situacao:"aberta",descricao:"Motoboy da conta",valor_centavos:3000,vencimento,atualizada_em:versao,parcela:1,parcelas:1},{id:S2,unidade_id:OUTRA,situacao:"aberta",descricao:"Outra loja",valor_centavos:3000,vencimento,atualizada_em:versao,parcela:1,parcelas:1}];
  expect(visivel(await pagina())).toContain("Quitar parcela de conta já lançada");
  expect(cenario.filtros.some(f=>f.startsWith("contas_a_pagar"))).toBe(false);
  cenario.usuario=GERENTE;cenario.confere=true;cenario.gereContas=true;
  const gerencia=await pagina();
  expect(visivel(gerencia)).toContain("Motoboy da conta");expect(visivel(gerencia)).not.toContain("Outra loja");
  expect(formularios(gerencia).filter(f=>f.acao==="quitarContaPelaSaida")).toEqual([{acao:"quitarContaPelaSaida",campos:{saida:S1,unidade_esperada:LOJA}}]);
  cenario.respostas.caixa_pedir_saida_classificada={data:S1,error:null};
  expect(await destinoDe(pedirSaida(formulario({valor:"30",motivo:"Motoboy",chave:S1,finalidade:"conta",unidade_esperada:LOJA})))).toBe("/caixa?saida=pedida");
  expect(cenario.chamadas.at(-1)?.argumentos).toMatchObject({p_finalidade:"conta"});
  const conta=JSON.stringify({id,valor:3000,vencimento,versao});
  cenario.respostas.caixa_quitar_conta={data:"autorizada",error:null};
  expect(await destinoDe(quitarContaPelaSaida(formulario({saida:S1,unidade_esperada:LOJA,conta})))).toBe("/caixa?saida=quitada");
  expect(cenario.chamadas.at(-1)).toEqual({nome:"caixa_quitar_conta",argumentos:{p_saida:S1,p_unidade_esperada:LOJA,p_conta:id,p_valor:3000,p_vencimento:vencimento,p_versao:versao}});
  const antes=cenario.chamadas.length;
  expect(await destinoDe(quitarContaPelaSaida(formulario({saida:S1,unidade_esperada:OUTRA,conta})))).toBe("/caixa?erro_saida=conta");
  expect(cenario.chamadas.length).toBe(antes);
  cenario.gereContas=false;expect(formularios(await pagina()).filter(f=>f.acao==="quitarContaPelaSaida")).toHaveLength(0);
});
