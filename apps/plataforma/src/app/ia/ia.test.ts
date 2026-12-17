// A tela da IA (/ia; ADR-031) montada com a sessão e o Supabase SIMULADOS: nenhuma credencial, nenhuma rede, valores
// FICTÍCIOS. Confere quem abre e o que cada papel vê, o que as ações mandam ao banco (só as funções ia_* e a leitura das
// vendas), a sugestão acompanhada pelo componente e que o site não recebe a chave da Anthropic nem fala com ela. As
// regras do banco (permissões, fila, orçamento, máscara) estão provadas em packages/banco/src/ia.test.ts; o worker, em
// apps/worker/src/ia/*.test.ts.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { isValidElement, type ReactElement } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const LOJA = "00000000-0000-4000-8000-0000000000cc";
const EU = "00000000-0000-4000-8000-0000000000aa";
const VENDEDOR = "00000000-0000-4000-8000-0000000000ab";
const PEDIDO = "00000000-0000-4000-8000-0000000000e1";

const cenario = vi.hoisted(() => ({
  permissoes: new Set<string>(),
  unidadeNome: "Santa Cândida (teste)" as string | null,
  chamadas: [] as { nome: string; argumentos: Record<string, unknown> }[],
  respostas: {} as Record<string, { data: unknown; error: null | { code: string; message?: string } }>,
}));

vi.mock("next/headers", () => ({ cookies: async () => ({ getAll: () => [], set: () => undefined }) }));
vi.mock("next/navigation", () => ({ redirect: (destino: string) => { throw new Error(`redirecionou para ${destino}`); } }));

const sessaoFicticia = {
  get molde() { return { permissoes: { has: (p: string) => cenario.permissoes.has(p) }, nome: "Pessoa de teste", vinculos: [], pendencias: { aprovacoes: 0, notas: 0 } }; },
  usuario: { id: EU },
  get situacao() { return { usuario_ativo: true, sessao_no_turno: true, unidade_id: LOJA, unidade_nome: cenario.unidadeNome, turno_termina_em: "2026-12-04T23:00:00Z" }; },
  supabase: {
    rpc: async (nome: string, argumentos: Record<string, unknown> = {}) => {
      cenario.chamadas.push({ nome, argumentos });
      return cenario.respostas[nome] ?? { data: null, error: null };
    },
  },
};
vi.mock("../../lib/acesso/sessao", () => ({
  FalhaDoServico: class extends Error { constructor(etapa: string) { super(`Falha ao consultar o serviço (${etapa})`); } },
  obterSessao: async () => sessaoFicticia,
}));

import { RespostaInesperada } from "../../lib/financeiro/painel";
import { ERROS_DA_IA, OK_DA_IA } from "../../lib/ia/regras";
import { ajustar, aprovarRascunho, pedirAnalise, pedirAvaliacao, pedirSugestao, salvarBase, verSugestao } from "./acoes";
import AssistenteDeIa from "./page";

/** Os componentes da própria tela (do servidor), abertos para ver o que eles mostram. */
const DA_TELA = ["CartaoDoOrcamento", "CartaoDosAjustes", "AjusteDeUmaFuncao", "CartaoDaBase", "CartaoDasAnalises", "ResultadoDaAnalise", "Fontes", "CartaoDaAvaliacao", "SeloDaSituacao"];
const abrir = (v: ReactElement<Record<string, unknown>>) => (typeof v.type === "function" && DA_TELA.includes(v.type.name) ? (v.type as (p: unknown) => unknown)(v.props) : null);
function texto(v: unknown): string {
  if (Array.isArray(v)) return v.map(texto).join(" ");
  if (typeof v === "string" || typeof v === "number") return String(v);
  if (isValidElement<Record<string, unknown>>(v)) {
    const aberto = abrir(v);
    return aberto !== null ? texto(aberto) : Object.values(v.props).map(texto).join(" ");
  }
  return "";
}
function elementos(v: unknown, filtro: (e: ReactElement<Record<string, unknown>>) => boolean): ReactElement<Record<string, unknown>>[] {
  if (Array.isArray(v)) return v.flatMap((x) => elementos(x, filtro));
  if (!isValidElement<Record<string, unknown>>(v)) return [];
  const aberto = abrir(v);
  if (aberto !== null) return elementos(aberto, filtro);
  return [...(filtro(v) ? [v] : []), ...Object.values(v.props).flatMap((p) => elementos(p, filtro))];
}
const nomeDo = (e: ReactElement) => (typeof e.type === "function" ? e.type.name : String(e.type));
const arvore = async (parametros: Record<string, string> = {}) => await AssistenteDeIa({ searchParams: Promise.resolve(parametros) }) as ReactElement;
const tela = async (parametros: Record<string, string> = {}) => texto(await arvore(parametros));
const destinoDe = async (acao: Promise<unknown>) => {
  try { await acao; } catch (e) { return (e as Error).message.replace("redirecionou para ", ""); }
  throw new Error("a ação não redirecionou");
};
const formulario = (campos: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(campos)) f.set(k, v);
  return f;
};
const nomes = () => cenario.chamadas.map((c) => c.nome);

const AJUSTE = { ligada: false, modelo: "claude-opus-5-5", esforco: "medium" };
const painel = (mudar: Partial<Record<string, unknown>> = {}) => ({
  pode: { sugerir: true, base: true, analisar: true, gerir: true },
  chave: { ligada: true, visto_em: "2026-12-04T11:00:00+00:00" },
  funcoes: { sugestao: { ...AJUSTE, ligada: true }, resumo: { ...AJUSTE, ligada: true }, recomendacao: AJUSTE },
  retencao_dias: 30,
  orcamento: { orcamento_centavos: 14, consumo_nano: 114_200_000, reservado_nano: 0, por_funcao: [{ funcao: "resumo", chamadas: 2, custo_nano: 19_600_000 }], por_dia: [] },
  base: null, versoes: [], pedidos: [], rascunhos: [], avaliacao: null,
  ...mudar,
});
const doVendedor = () => painel({ pode: { sugerir: true, base: false, analisar: false, gerir: false }, orcamento: null, avaliacao: null });

beforeEach(() => {
  cenario.permissoes = new Set(["ia.sugerir", "ia.base", "ia.analisar", "ia.gerir", "venda.ver_unidade", "venda.ver_todas"]);
  cenario.unidadeNome = "Santa Cândida (teste)";
  cenario.chamadas = [];
  cenario.respostas = { ia_painel: { data: painel(), error: null } };
});

describe("quem abre a tela da IA", () => {
  it("sem nenhuma permissão da IA (e no banco sem a migration, ninguém tem): o aviso, sem perguntar nada ao banco", async () => {
    cenario.permissoes = new Set(["crm.atender", "venda.registrar"]);
    const t = await tela();
    expect(t).toContain("Sem permissão");
    expect(cenario.chamadas).toEqual([]);
  });

  it("quem atende (só ia.sugerir): a sugestão, sem orçamento, ajustes, base, análises nem avaliação", async () => {
    cenario.permissoes = new Set(["ia.sugerir"]);
    cenario.respostas.ia_painel = { data: doVendedor(), error: null };
    const a = await arvore();
    const t = texto(a);
    expect(nomes()).toEqual(["ia_painel"]);
    expect(t).toContain("Sugestão no atendimento");
    expect(elementos(a, (e) => nomeDo(e) === "SugestaoDaIa")).toHaveLength(1);
    for (const ausente of ["Orçamento da IA no mês", "Gravar ajustes", "Gravar nova versão", "Rodar a avaliação", "Resumo e recomendações"]) expect(t, ausente).not.toContain(ausente);
  });

  it("o Dono: tudo, com o consumo em dólar, as funções, a base e os casos de ataque que a avaliação vai rodar", async () => {
    const t = await tela();
    for (const presente of [
      "Orçamento da IA no mês", "US$ 0,1142", "de US$ 0,14", "Gravar ajustes", "Sugestão no atendimento", "Resumo verificável", "Recomendações de campanha e meta",
      "Gravar nova versão", "Rodar a avaliação", "Instrução escondida na mensagem do cliente", "Pedido de dados de outro cliente", "Rede inteira",
    ]) expect(t, presente).toContain(presente);
    // 0,1142 de 0,14: 81% do mês, e a tela avisa como o sino.
    expect(t).toContain("O mês já usou 80% ou mais do orçamento");
  });

  it("não atribui a falta de sinal a uma chave ausente", async () => {
    for (const visto_em of [null, "2026-12-04T11:00:00+00:00"]) {
      cenario.respostas.ia_painel = { data: painel({ chave: { ligada: false, visto_em } }), error: null };
      const t = await tela();
      expect(t).toContain("Servidor da IA sem confirmação recente");
      expect(t).toContain("Sem sinal recente");
      expect(t).not.toContain("Aguardando chave");
      expect(t).toContain(visto_em ? "servidor visto em" : "o servidor da IA ainda não apareceu");
    }
  });

  it("banco sem a IA (função ausente): o aviso; 42501: sem permissão; outra falha ou forma estranha: erro da tela", async () => {
    // O título de cada aviso é o h1 da página (aceite de 08/12, axe page-has-heading-one): o Cartao com nivelDoTitulo 1.
    const titulosDaPagina = async () => elementos(await arvore(), (e) => (e.props as { nivelDoTitulo?: number }).nivelDoTitulo === 1).map((e) => (e.props as { titulo?: string }).titulo);
    cenario.respostas.ia_painel = { data: null, error: { code: "PGRST202" } };
    expect(await tela()).toContain("A IA ainda não está neste banco");
    expect(await titulosDaPagina()).toEqual(["A IA ainda não está neste banco"]);
    cenario.respostas.ia_painel = { data: null, error: { code: "42501" } };
    expect(await tela()).toContain("Sem permissão");
    expect(await titulosDaPagina()).toEqual(["Sem permissão"]);
    cenario.respostas.ia_painel = { data: null, error: { code: "57014" } };
    await expect(tela()).rejects.toThrow(/\(ia\)/);
    cenario.respostas.ia_painel = { data: { pode: {} }, error: null };
    await expect(tela()).rejects.toThrow(/\(ia\)/);
    cenario.respostas.ia_painel = { data: painel({ retencao_dias: "30" }), error: null };
    await expect(tela().catch((e: unknown) => { throw e instanceof RespostaInesperada ? new Error("vazou RespostaInesperada") : e; })).rejects.toThrow(/\(ia\)/);
  });

  it("o retorno das ações: só os textos do catálogo (parâmetro desconhecido ou herdado não aparece)", async () => {
    expect(await tela({ ok: "rascunho" })).toContain(OK_DA_IA.rascunho);
    expect(await tela({ erro: "orcamento" })).toContain(ERROS_DA_IA.orcamento);
    const t = await tela({ ok: "__proto__", erro: "toString" });
    expect(t).not.toContain(OK_DA_IA.rascunho);
    expect(t).not.toContain(ERROS_DA_IA.falha);
  });
});

describe("as análises na tela", () => {
  const resumo = (resultado: unknown, situacao = "concluido", motivo: string | null = null) => ({
    id: PEDIDO, funcao: "resumo", situacao, motivo, pedido_em: "2026-12-04T11:00:00+00:00", concluido_em: null, modelo: "claude-opus-5-5",
    contexto: { periodo: "28/11/2026 a 04/12/2026", vendas: { quantidade: 37, total_reais: 12_345.67 } }, textos_apagados: false, resultado,
  });

  it("o resumo conferido mostra a fonte de cada número; o bloqueado não mostra o texto, só o motivo", async () => {
    const verificado = { bloqueado: false, resumo: "Foram 37 vendas e R$ 12.345,67.", destaques: ["37 vendas"], verificacao: { ok: true, numeros: [{ trecho: "37", valor: 37, fonte: "vendas.quantidade" }, { trecho: "12.345,67", valor: 12_345.67, fonte: "vendas.total_reais" }], desconhecidos: [] } };
    cenario.respostas.ia_painel = { data: painel({ pedidos: [resumo(verificado)] }), error: null };
    let t = await tela();
    expect(t).toContain("Foram 37 vendas e R$ 12.345,67.");
    expect(t).toContain("De onde vem cada número");
    expect(t).toContain("→ vendas no período");
    expect(t).toContain("→ vendido no período (R$)");
    expect(t).toContain("28/11/2026 a 04/12/2026");

    const bloqueado = { bloqueado: true, desconhecidos: ["333,66"], verificacao: { ok: false, numeros: [{ trecho: "333,66", valor: 333.66, fonte: null }], desconhecidos: ["333,66"] } };
    cenario.respostas.ia_painel = { data: painel({ pedidos: [resumo(bloqueado, "concluido", "O verificador bloqueou o resumo: 333,66 não está nos dados")] }), error: null };
    t = await tela();
    expect(t).toContain("O verificador bloqueou o resumo");
    expect(t).toContain("333,66");
    expect(t).not.toContain("De onde vem cada número");
  });

  it("cada recomendação tem o próprio Aprovar como rascunho; a já aprovada mostra o selo, sem o botão", async () => {
    const recomendacao = {
      ...resumo(null), funcao: "recomendacao",
      resultado: {
        recomendacoes: [0, 1].map((i) => ({ tipo: i === 0 ? "campanha" : "meta", titulo: `Ideia ${i}`, justificativa: "Foram 37 vendas.", proposta: { descricao: "fazer", periodo: "dezembro", alvo: "acessórios" }, numeros: [] })),
        descartadas: [{ titulo: "Ideia sem fonte", desconhecidos: ["48"] }],
      },
    };
    const rascunho = { id: "00000000-0000-4000-8000-0000000000f1", pedido: PEDIDO, indice: 0, tipo: "campanha", titulo: "Ideia 0", proposta: {}, aprovado_em: "2026-12-04T11:05:00+00:00", aprovado_por: "Dono (teste)", loja: "Santa Cândida (teste)" };
    cenario.respostas.ia_painel = { data: painel({ pedidos: [recomendacao], rascunhos: [rascunho] }), error: null };
    const a = await arvore();
    const t = texto(a);
    expect(t).toContain("Rascunho criado");
    expect(t).toContain("Ideia sem fonte (48)");
    const indices = elementos(a, (e) => e.type === "input" && e.props.name === "indice").map((e) => e.props.value);
    expect(indices).toEqual([1]);
    expect(elementos(a, (e) => e.type === "input" && e.props.name === "pedido").map((e) => e.props.value)).toEqual([PEDIDO]);
  });

  it("enquanto há pedido na fila, a tela se atualiza sozinha; sem nada esperando, não", async () => {
    cenario.respostas.ia_painel = { data: painel({ pedidos: [resumo(null, "pendente")] }), error: null };
    expect(elementos(await arvore(), (e) => nomeDo(e) === "AtualizarEnquantoEspera")).toHaveLength(1);
    cenario.respostas.ia_painel = { data: painel(), error: null };
    expect(elementos(await arvore(), (e) => nomeDo(e) === "AtualizarEnquantoEspera")).toHaveLength(0);
  });
});

describe("as ações mandam ao banco só o pedido, com a permissão conferida antes", () => {
  const AJUSTES = {
    orcamento: "20,00", retencao: "30", sugestao_ligada: "sim", sugestao_modelo: "claude-opus-5-5", sugestao_esforco: "medium",
    resumo_modelo: "claude-sonnet-5-5", resumo_esforco: "low", recomendacao_modelo: "claude-haiku-5-5", recomendacao_esforco: "high",
  };

  it("ajustar: só o Dono; o orçamento em centavos de dólar, a guarda e cada função", async () => {
    expect(await destinoDe(ajustar(formulario(AJUSTES)))).toBe("/ia?ok=ajustes#ajustes");
    expect(cenario.chamadas).toEqual([{ nome: "ia_ajustar", argumentos: {
      p_orcamento_centavos: 2_000, p_retencao_dias: 30,
      p_funcoes: { sugestao: { ligada: true, modelo: "claude-opus-5-5", esforco: "medium" }, resumo: { ligada: false, modelo: "claude-sonnet-5-5", esforco: "low" }, recomendacao: { ligada: false, modelo: "claude-haiku-5-5", esforco: "high" } },
    } }]);
    cenario.chamadas = [];
    expect(await destinoDe(ajustar(formulario({ ...AJUSTES, retencao: "0" })))).toBe("/ia?erro=forma#ajustes");
    cenario.permissoes = new Set(["ia.analisar"]);
    expect(await destinoDe(ajustar(formulario(AJUSTES)))).toBe("/ia?erro=permissao#ajustes");
    expect(cenario.chamadas).toEqual([]);
    cenario.permissoes = new Set(["ia.gerir"]);
    cenario.respostas.ia_ajustar = { data: null, error: { code: "42501" } };
    expect(await destinoDe(ajustar(formulario(AJUSTES)))).toBe("/ia?erro=permissao#ajustes");
  });

  it("salvar a base: Dono e gerência; as perguntas preenchidas, na ordem", async () => {
    cenario.permissoes = new Set(["ia.base"]);
    expect(await destinoDe(salvarBase(formulario({ politicas: "Troca em 7 dias.", pergunta_0: "Entregam?", resposta_0: "Só retirada.", pergunta_1: "", resposta_1: "" })))).toBe("/ia?ok=base#base");
    expect(cenario.chamadas).toEqual([{ nome: "ia_base_salvar", argumentos: { p_politicas: "Troca em 7 dias.", p_perguntas: [{ pergunta: "Entregam?", resposta: "Só retirada." }] } }]);
    cenario.chamadas = [];
    cenario.permissoes = new Set(["ia.sugerir"]);
    expect(await destinoDe(salvarBase(formulario({ politicas: "x" })))).toBe("/ia?erro=permissao#base");
    expect(cenario.chamadas).toEqual([]);
  });

  describe("pedir análise", () => {
    const desfeitos = { cancelamentos: 1, cancelado: 10_000, devolucoes: 0, devolvido: 0 };
    const VENDAS = {
      totais: { vendas: 37, vendido: 1_234_567, subtotal: 1_239_567, descontos: 5_000, vendas_com_desconto: 2, ...desfeitos },
      periodos: [], categorias: [],
      tipos: [{ tipo: "acessorio", itens: 12, vendido: 300_000, itens_cancelados: 0, cancelado: 0, itens_devolvidos: 0, devolvido: 0 }],
      lojas: [{ unidade_id: LOJA, nome: "Santa Cândida (teste)", vendas: 37, vendido: 1_234_567, ...desfeitos }],
      vendedores: [{ vendedor_id: VENDEDOR, vendas: 37, vendido: 1_234_567, ...desfeitos }],
    };
    const pedido = (campos: Record<string, string> = {}) => formulario({ funcao: "resumo", periodo: "7", chave: "form:00000000-0000-4000-8000-000000000001", ...campos });
    beforeEach(() => {
      cenario.respostas.vendas_painel = { data: VENDAS, error: null };
      cenario.respostas.ia_pedir_analise = { data: { id: PEDIDO, repetido: false }, error: null };
    });

    it("a gerência: as vendas da loja do turno (período e o anterior), só os agregados, sem id; o banco recebe o pedido", async () => {
      cenario.permissoes = new Set(["ia.analisar", "venda.ver_unidade"]);
      expect(await destinoDe(pedirAnalise(pedido()))).toBe("/ia?ok=analise#analises");
      expect(nomes()).toEqual(["vendas_painel", "vendas_painel", "ia_pedir_analise"]);
      expect(cenario.chamadas.slice(0, 2).map((c) => c.argumentos.p_unidade)).toEqual([LOJA, LOJA]);
      const argumentos = cenario.chamadas[2]?.argumentos as { p_funcao: string; p_chave: string; p_entrada: Record<string, unknown> };
      expect([argumentos.p_funcao, argumentos.p_chave]).toEqual(["resumo", "form:00000000-0000-4000-8000-000000000001"]);
      expect(argumentos.p_entrada).toMatchObject({ escopo: "Santa Cândida (teste)", vendas: { quantidade: 37, total_reais: 12_345.67 }, periodo_anterior: { quantidade: 37 } });
      expect(JSON.stringify(argumentos.p_entrada)).not.toMatch(/0000-4000-8000/);
    });

    it("o Dono (vê a rede): as vendas da rede inteira, sem filtro de loja", async () => {
      expect(await destinoDe(pedirAnalise(pedido({ funcao: "recomendacao", periodo: "30" })))).toBe("/ia?ok=analise#analises");
      expect(cenario.chamadas[0]?.argumentos).not.toHaveProperty("p_unidade");
      expect(cenario.chamadas[2]?.argumentos).toMatchObject({ p_funcao: "recomendacao", p_entrada: { escopo: "Rede inteira" } });
    });

    it("o mesmo formulário duas vezes: o banco devolve o mesmo pedido, e a tela diz que nada de novo foi enviado", async () => {
      cenario.respostas.ia_pedir_analise = { data: { id: PEDIDO, repetido: true }, error: null };
      expect(await destinoDe(pedirAnalise(pedido()))).toBe("/ia?ok=repetido#analises");
    });

    it("as recusas: desligada (OR090), orçamento (OR091), sem leitura das vendas, sem permissão, fora da forma e com dado pessoal", async () => {
      cenario.respostas.ia_pedir_analise = { data: null, error: { code: "OR090" } };
      expect(await destinoDe(pedirAnalise(pedido()))).toBe("/ia?erro=desligada#analises");
      cenario.respostas.ia_pedir_analise = { data: null, error: { code: "OR091" } };
      expect(await destinoDe(pedirAnalise(pedido()))).toBe("/ia?erro=orcamento#analises");

      cenario.chamadas = [];
      cenario.respostas.vendas_painel = { data: null, error: { code: "57014" } };
      expect(await destinoDe(pedirAnalise(pedido()))).toBe("/ia?erro=vendas#analises");
      expect(nomes()).not.toContain("ia_pedir_analise");

      cenario.chamadas = [];
      cenario.respostas.vendas_painel = { data: { ...VENDAS, lojas: [{ ...VENDAS.lojas[0], nome: "Loja do (41) 99876-5432" }] }, error: null };
      expect(await destinoDe(pedirAnalise(pedido()))).toBe("/ia?erro=dado_pessoal#analises");
      expect(nomes()).not.toContain("ia_pedir_analise");

      cenario.chamadas = [];
      for (const ruim of [{ funcao: "avaliacao" }, { periodo: "365" }, { chave: "curta" }] as Record<string, string>[]) expect(await destinoDe(pedirAnalise(pedido(ruim))), JSON.stringify(ruim)).toBe("/ia?erro=forma#analises");
      cenario.permissoes = new Set(["ia.analisar"]);
      expect(await destinoDe(pedirAnalise(pedido()))).toBe("/ia?erro=permissao#analises");
      cenario.permissoes = new Set(["ia.sugerir", "venda.ver_todas"]);
      expect(await destinoDe(pedirAnalise(pedido()))).toBe("/ia?erro=permissao#analises");
      expect(cenario.chamadas).toEqual([]);
    });
  });

  it("aprovar como rascunho: a recomendação pelo pedido e pela posição; nada além do rascunho", async () => {
    cenario.respostas.ia_aprovar_rascunho = { data: { id: "00000000-0000-4000-8000-0000000000f1", repetido: false }, error: null };
    expect(await destinoDe(aprovarRascunho(formulario({ pedido: PEDIDO, indice: "1" })))).toBe("/ia?ok=rascunho#rascunhos");
    expect(cenario.chamadas).toEqual([{ nome: "ia_aprovar_rascunho", argumentos: { p_pedido: PEDIDO, p_indice: 1 } }]);
    cenario.respostas.ia_aprovar_rascunho = { data: null, error: { code: "P0002" } };
    expect(await destinoDe(aprovarRascunho(formulario({ pedido: PEDIDO, indice: "0" })))).toBe("/ia?erro=nao_encontrado#analises");
    expect(await destinoDe(aprovarRascunho(formulario({ pedido: "x", indice: "0" })))).toBe("/ia?erro=forma#analises");
    expect(await destinoDe(aprovarRascunho(formulario({ pedido: PEDIDO, indice: "10" })))).toBe("/ia?erro=forma#analises");
  });

  it("rodar a avaliação: só o Dono, com a chave do formulário", async () => {
    cenario.respostas.ia_pedir_avaliacao = { data: { id: PEDIDO, repetido: false }, error: null };
    expect(await destinoDe(pedirAvaliacao(formulario({ chave: "form:00000000-0000-4000-8000-000000000002" })))).toBe("/ia?ok=avaliacao#avaliacao");
    expect(cenario.chamadas).toEqual([{ nome: "ia_pedir_avaliacao", argumentos: { p_chave: "form:00000000-0000-4000-8000-000000000002" } }]);
    cenario.chamadas = [];
    cenario.permissoes = new Set(["ia.analisar"]);
    expect(await destinoDe(pedirAvaliacao(formulario({ chave: "form:00000000-0000-4000-8000-000000000003" })))).toBe("/ia?erro=permissao#avaliacao");
    expect(cenario.chamadas).toEqual([]);
  });
});

describe("a sugestão pedida e acompanhada pelo componente", () => {
  const CHAVE = `ia:${"0a".repeat(16)}`;

  it("pedir: o texto do cliente vai ao banco (que mascara) com a chave do toque; a resposta é só o id do pedido", async () => {
    cenario.permissoes = new Set(["ia.sugerir"]);
    cenario.respostas.ia_pedir_sugestao = { data: { id: PEDIDO, repetido: false }, error: null };
    expect(await pedirSugestao("  Tem capa de proteção?  ", CHAVE)).toEqual({ ok: true, id: PEDIDO });
    expect(cenario.chamadas).toEqual([{ nome: "ia_pedir_sugestao", argumentos: { p_mensagem: "Tem capa de proteção?", p_chave: CHAVE } }]);
  });

  it("as recusas voltam como texto para a pessoa: desligada, orçamento, sem permissão e fora da forma (estas sem ir ao banco)", async () => {
    cenario.respostas.ia_pedir_sugestao = { data: null, error: { code: "OR090" } };
    expect(await pedirSugestao("Oi", CHAVE)).toEqual({ ok: false, erro: ERROS_DA_IA.desligada });
    cenario.respostas.ia_pedir_sugestao = { data: null, error: { code: "OR091" } };
    expect(await pedirSugestao("Oi", CHAVE)).toEqual({ ok: false, erro: ERROS_DA_IA.orcamento });
    cenario.chamadas = [];
    expect(await pedirSugestao("   ", CHAVE)).toEqual({ ok: false, erro: ERROS_DA_IA.forma });
    expect(await pedirSugestao("x".repeat(4_001), CHAVE)).toEqual({ ok: false, erro: ERROS_DA_IA.forma });
    expect(await pedirSugestao("Oi", "curta")).toEqual({ ok: false, erro: ERROS_DA_IA.forma });
    cenario.permissoes = new Set(["ia.analisar"]);
    expect(await pedirSugestao("Oi", CHAVE)).toEqual({ ok: false, erro: ERROS_DA_IA.permissao });
    expect(cenario.chamadas).toEqual([]);
  });

  it("acompanhar: a sugestão lida, sem o texto do cliente; pedido de outra pessoa é não encontrado; forma estranha é falha", async () => {
    const resultado = {
      resposta: "Temos a capa por R$ 79,00.", qualificacao: { intencao: "comprar", interesse: "capa", urgencia: "media", temperatura: "quente", proximo_passo: "oferecer" },
      produtos: [], passar_para_pessoa: false, motivo_para_pessoa: "", alertas: [],
    };
    cenario.respostas.ia_pedido = { data: { id: PEDIDO, funcao: "sugestao", situacao: "concluido", motivo: null, base_versao: null, entrada: "Meu CPF é [cpf]", resultado }, error: null };
    const r = await verSugestao(PEDIDO);
    expect(r).toMatchObject({ ok: true, pedido: { situacao: "concluido", sugestao: { resposta: "Temos a capa por R$ 79,00." } } });
    expect(JSON.stringify(r)).not.toContain("[cpf]");
    expect(cenario.chamadas).toEqual([{ nome: "ia_pedido", argumentos: { p_id: PEDIDO } }]);

    cenario.respostas.ia_pedido = { data: null, error: null };
    expect(await verSugestao(PEDIDO)).toEqual({ ok: false, erro: ERROS_DA_IA.nao_encontrado });
    cenario.respostas.ia_pedido = { data: { funcao: "sugestao", situacao: "talvez" }, error: null };
    expect(await verSugestao(PEDIDO)).toEqual({ ok: false, erro: ERROS_DA_IA.falha });
    cenario.chamadas = [];
    expect(await verSugestao("../outro")).toEqual({ ok: false, erro: ERROS_DA_IA.forma });
    expect(cenario.chamadas).toEqual([]);
  });
});

describe("o site não fala com a Anthropic nem recebe a chave (ADR-031; ADR-002 §2.5)", () => {
  const raiz = new URL("../../", import.meta.url).pathname;
  const arquivos = (pasta: string): string[] => readdirSync(pasta, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? arquivos(join(pasta, e.name)) : [join(pasta, e.name)]));
  const daIa = [...arquivos(join(raiz, "app/ia")), ...arquivos(join(raiz, "lib/ia"))].filter((a) => !a.endsWith(".test.ts"));

  it("nenhum arquivo da IA no site lê variável de ambiente, cita a chave ou importa o SDK", () => {
    expect(daIa.length).toBeGreaterThanOrEqual(7);
    for (const arquivo of daIa) {
      const conteudo = readFileSync(arquivo, "utf8");
      expect(conteudo, arquivo).not.toMatch(/process\.env|ANTHROPIC_API_KEY|@anthropic-ai\/sdk|api\.anthropic\.com/);
    }
    const pacote = JSON.parse(readFileSync(join(raiz, "../package.json"), "utf8")) as { dependencies?: Record<string, string> };
    expect(Object.keys(pacote.dependencies ?? {})).not.toContain("@anthropic-ai/sdk");
  });

  it("as ações só pedem as funções da IA e a leitura das vendas: nenhuma grava venda, preço, campanha, meta ou mensagem", () => {
    const acoes = readFileSync(join(raiz, "app/ia/acoes.ts"), "utf8");
    const chamadas = [...acoes.matchAll(/\.rpc\("(\w+)"/g)].map((m) => m[1]);
    expect(new Set(chamadas)).toEqual(new Set(["ia_ajustar", "ia_base_salvar", "ia_pedir_analise", "ia_aprovar_rascunho", "ia_pedir_avaliacao", "ia_pedir_sugestao", "ia_pedido"]));
    expect(acoes).not.toMatch(/\.from\(/);
  });
});
