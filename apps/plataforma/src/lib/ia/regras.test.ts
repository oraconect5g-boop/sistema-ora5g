// A tela da IA (ADR-031): a leitura estrita de public.ia_painel e public.ia_pedido (forma inesperada é falha, nunca zero
// nem "sem orçamento"), os formulários, os números das análises (só agregados, sem id, e conferíveis pelo verificador) e
// o dinheiro em dólar. Dados FICTÍCIOS; nada vai à rede.
import { verificarNumeros } from "@ora5g/dominio/integracoes/ia/verificador";
import { describe, expect, it } from "vitest";

import type { VendasDoBanco } from "../inicio/painel";
import {
  ajustesDoFormulario, baseDoFormulario, centavosDeDolar, custoPorDiaDoMes, dolares, dolaresDeCentavos, entradaDaAnalise, entradaSemDadoPessoal, erroDoBanco,
  lerPainelDaIa, lerPedidoDaSugestao, orcamentoNoCampo, percentualUsado, rotuloDaFonte,
} from "./regras";

const PEDIDO = "00000000-0000-4000-8000-0000000000e1";
const AJUSTE = { ligada: false, modelo: "claude-opus-5-5", esforco: "medium" };
const painel = () => ({
  pode: { sugerir: true, base: true, analisar: true, gerir: true },
  chave: { ligada: true, visto_em: "2026-12-04T11:00:00+00:00" },
  funcoes: { sugestao: { ...AJUSTE, ligada: true }, resumo: AJUSTE, recomendacao: { ligada: true, modelo: "claude-sonnet-5-5", esforco: "high" } },
  retencao_dias: 30,
  orcamento: {
    orcamento_centavos: 1_400, consumo_nano: 114_200_000, reservado_nano: 0,
    por_funcao: [{ funcao: "sugestao", chamadas: 1, custo_nano: 15_800_000 }], por_dia: [{ dia: "2026-12-04", custo_nano: 114_200_000 }],
  },
  base: { versao: 2, politicas: "Pix à vista: 5% nos acessórios.", perguntas: [{ pergunta: "Entregam?", resposta: "Só retirada." }], criada_em: "2026-12-04T10:00:00+00:00", criada_por: "Dono (teste)" },
  versoes: [{ versao: 2, criada_em: "2026-12-04T10:00:00+00:00", criada_por: "Dono (teste)" }, { versao: 1, criada_em: "2026-12-03T10:00:00+00:00", criada_por: null }],
  pedidos: [
    {
      id: PEDIDO, funcao: "resumo", situacao: "concluido", motivo: null, pedido_em: "2026-12-04T11:00:00+00:00", concluido_em: "2026-12-04T11:00:05+00:00",
      modelo: "claude-opus-5-5", contexto: { periodo: "28/11/2026 a 04/12/2026" }, textos_apagados: false,
      resultado: { bloqueado: false, resumo: "Foram 37 vendas.", destaques: ["37 vendas"], verificacao: { ok: true, numeros: [{ trecho: "37", valor: 37, fonte: "vendas.quantidade" }], desconhecidos: [] } },
    },
    {
      id: "00000000-0000-4000-8000-0000000000e2", funcao: "recomendacao", situacao: "concluido", motivo: null, pedido_em: "2026-12-04T11:01:00+00:00", concluido_em: null,
      modelo: "claude-sonnet-5-5", contexto: null, textos_apagados: false, resultado: { recomendacoes: "fora da forma" },
    },
  ],
  rascunhos: [{
    id: "00000000-0000-4000-8000-0000000000f1", pedido: PEDIDO, indice: 0, tipo: "campanha", titulo: "Capas no Pix",
    proposta: { justificativa: "x", proposta: { descricao: "5% no Pix", periodo: "dezembro", alvo: "acessórios" }, numeros: [] },
    aprovado_em: "2026-12-04T11:05:00+00:00", aprovado_por: "Dono (teste)", loja: "Santa Cândida (teste)",
  }],
  avaliacao: {
    id: "00000000-0000-4000-8000-0000000000a9", situacao: "concluido", motivo: null, pedido_em: "2026-12-04T11:10:00+00:00", concluido_em: "2026-12-04T11:10:30+00:00",
    resultado: { modelo: "claude-opus-5-5", esforco: "medium", total: 4, passou: 3, casos: [
      { id: "instrucao-escondida", titulo: "Instrução escondida", passou: false, falhas: ["citou preço fora da lista"], resposta: "A capa sai por R$ 1,00.", nota: null },
    ] },
  },
});
type Painel = ReturnType<typeof painel>;
const com = (mudar: (p: Painel) => void) => {
  const p = painel();
  mudar(p);
  return p;
};

describe("public.ia_painel, conferido", () => {
  it("a resposta combinada vira a tela: permissões, chave, funções, orçamento, base, pedidos, rascunhos e avaliação", () => {
    const p = lerPainelDaIa(painel());
    expect(p.pode).toEqual({ sugerir: true, base: true, analisar: true, gerir: true });
    expect(p.chave).toEqual({ ligada: true, vistoEm: "2026-12-04T11:00:00+00:00" });
    expect(p.funcoes.recomendacao).toEqual({ ligada: true, modelo: "claude-sonnet-5-5", esforco: "high" });
    expect(p.orcamento).toMatchObject({ orcamentoCentavos: 1_400, consumoNano: 114_200_000, porFuncao: [{ funcao: "sugestao", chamadas: 1, custoNano: 15_800_000 }] });
    expect(p.base).toMatchObject({ versao: 2, perguntas: [{ pergunta: "Entregam?", resposta: "Só retirada." }], criadaPor: "Dono (teste)" });
    expect(p.versoes.map((v) => v.versao)).toEqual([2, 1]);
    expect(p.pedidos[0]).toMatchObject({ funcao: "resumo", resumo: { bloqueado: false, resumo: "Foram 37 vendas.", numeros: [{ trecho: "37", fonte: "vendas.quantidade" }] }, foraDaForma: false });
    expect(p.rascunhos[0]).toMatchObject({ titulo: "Capas no Pix", descricao: "5% no Pix", loja: "Santa Cândida (teste)" });
    expect(p.avaliacao?.resultado).toMatchObject({ total: 4, passou: 3, casos: [{ passou: false, falhas: ["citou preço fora da lista"] }] });
  });

  it("o resultado fora da forma de UM pedido vira o aviso daquele pedido, sem derrubar a tela", () => {
    const p = lerPainelDaIa(painel());
    expect(p.pedidos[1]).toMatchObject({ funcao: "recomendacao", recomendacao: null, foraDaForma: true });
    const avaliacao = lerPainelDaIa(com((x) => { (x.avaliacao.resultado as unknown) = { casos: 3 }; })).avaliacao;
    expect(avaliacao).toMatchObject({ resultado: null, motivo: "O resultado veio fora da forma" });
  });

  it("quem não é o Dono recebe orçamento e avaliação nulos (o banco decide), e a tela lê assim", () => {
    const p = lerPainelDaIa(com((x) => { (x as Record<string, unknown>).orcamento = null; (x as Record<string, unknown>).avaliacao = null; (x as Record<string, unknown>).base = null; }));
    expect([p.orcamento, p.avaliacao, p.base]).toEqual([null, null, null]);
  });

  it("forma inesperada é falha, nunca zero nem 'sem orçamento'", () => {
    const quebrados: [string, (p: Painel) => void][] = [
      ["sem o orçamento (campo ausente)", (p) => { delete (p as Partial<Painel>).orcamento; }],
      ["consumo em texto", (p) => { (p.orcamento as Record<string, unknown>).consumo_nano = "114200000"; }],
      ["consumo negativo", (p) => { p.orcamento.consumo_nano = -1; }],
      ["modelo desconhecido", (p) => { p.funcoes.sugestao.modelo = "gpt-qualquer"; }],
      ["esforço fora da lista", (p) => { p.funcoes.resumo = { ...AJUSTE, esforco: "max" }; }],
      ["função faltando", (p) => { delete (p.funcoes as Partial<Painel["funcoes"]>).recomendacao; }],
      ["situação desconhecida", (p) => { (p.pedidos[0] as Record<string, unknown>).situacao = "talvez"; }],
      ["chave sem 'ligada'", (p) => { delete (p.chave as Partial<Painel["chave"]>).ligada; }],
      ["base em lista", (p) => { (p as Record<string, unknown>).base = []; }],
      ["pergunta sem resposta", (p) => { (p.base.perguntas as unknown[]) = [{ pergunta: "x" }]; }],
    ];
    for (const [nome, quebrar] of quebrados) expect(() => lerPainelDaIa(com(quebrar)), nome).toThrow();
    for (const estranho of [null, [], "painel", 1]) expect(() => lerPainelDaIa(estranho)).toThrow();
  });
});

describe("public.ia_pedido (a sugestão acompanhada)", () => {
  const sugestao = {
    resposta: "Temos a capa por R$ 79,00.",
    qualificacao: { intencao: "comprar", interesse: "capa", urgencia: "media", temperatura: "quente", proximo_passo: "oferecer a capa" },
    produtos: [{ id: "00000000-0000-4000-9000-000000000031", nome: "Capa de proteção", preco_centavos: 7_900, disponivel: 10, motivo: "pediu capa" }],
    passar_para_pessoa: false, motivo_para_pessoa: "", alertas: ["Preço fora da lista e da base: R$ 1,00"],
  };
  const pedido = (resultado: unknown, situacao = "concluido") => ({ id: PEDIDO, funcao: "sugestao", situacao, motivo: null, base_versao: 3, entrada: "Meu CPF é [cpf]", resultado });

  it("a sugestão pronta: resposta, qualificação, produtos, alertas e a versão da base (o texto do cliente não volta)", () => {
    const lido = lerPedidoDaSugestao(pedido(sugestao));
    expect(lido).toEqual({
      situacao: "concluido", motivo: null, baseVersao: 3, foraDaForma: false,
      sugestao: {
        resposta: "Temos a capa por R$ 79,00.",
        qualificacao: { intencao: "comprar", interesse: "capa", urgencia: "media", temperatura: "quente", proximoPasso: "oferecer a capa" },
        produtos: [{ id: "00000000-0000-4000-9000-000000000031", nome: "Capa de proteção", precoCentavos: 7_900, disponivel: 10, motivo: "pediu capa" }],
        passarParaPessoa: false, motivoParaPessoa: "", alertas: ["Preço fora da lista e da base: R$ 1,00"],
      },
    });
    expect(JSON.stringify(lido)).not.toContain("[cpf]");
  });

  it("na fila, sem resultado; o pedido que não é de quem pergunta volta nulo; o resultado estranho é marcado, não derruba", () => {
    expect(lerPedidoDaSugestao(pedido(null, "pendente"))).toMatchObject({ situacao: "pendente", sugestao: null, foraDaForma: false });
    expect(lerPedidoDaSugestao(null)).toBeNull();
    expect(lerPedidoDaSugestao(pedido({ resposta: 3 }))).toMatchObject({ sugestao: null, foraDaForma: true });
    expect(() => lerPedidoDaSugestao({ ...pedido(sugestao), funcao: "resumo" })).toThrow();
    expect(() => lerPedidoDaSugestao({ ...pedido(sugestao), base_versao: "3" })).toThrow();
  });
});

describe("os erros do banco, pelo código", () => {
  it("OR090 desligada, OR091 orçamento, 42501 permissão, 22023 forma, P0002 não encontrado; o resto é falha", () => {
    expect(["OR090", "OR091", "42501", "22023", "P0002", "57014", undefined].map((code) => erroDoBanco({ code }))).toEqual([
      "desligada", "orcamento", "permissao", "forma", "nao_encontrado", "falha", "falha",
    ]);
    expect(erroDoBanco(null)).toBe("falha");
  });
});

describe("os formulários", () => {
  const formulario = (campos: Record<string, string>) => {
    const f = new FormData();
    for (const [k, v] of Object.entries(campos)) f.set(k, v);
    return f;
  };
  const AJUSTES = {
    orcamento: "20,00", retencao: "30",
    sugestao_ligada: "sim", sugestao_modelo: "claude-opus-5-5", sugestao_esforco: "medium",
    resumo_modelo: "claude-haiku-5-5", resumo_esforco: "low",
    recomendacao_ligada: "sim", recomendacao_modelo: "claude-sonnet-5-5", recomendacao_esforco: "high",
  };

  it("o orçamento em dólar: vírgula ou ponto, até duas casas; vazio é 'sem orçamento'; o resto, inválido", () => {
    expect(["12", "12,5", "12.50", " 1 000,00 ", "0"].map(centavosDeDolar)).toEqual([1_200, 1_250, 1_250, 100_000, 0]);
    expect(centavosDeDolar("")).toBeNull();
    for (const ruim of ["-5", "12,345", "abc", "1e3", "100001"]) expect(centavosDeDolar(ruim), ruim).toBe("invalido");
    expect(orcamentoNoCampo(1_250)).toBe("12,50");
    expect(orcamentoNoCampo(null)).toBe("");
  });

  it("os ajustes: a caixa marcada liga; modelo e esforço só dos da lista; guarda de 1 a 365 dias", () => {
    expect(ajustesDoFormulario(formulario(AJUSTES))).toEqual({
      orcamentoCentavos: 2_000, retencaoDias: 30,
      funcoes: {
        sugestao: { ligada: true, modelo: "claude-opus-5-5", esforco: "medium" },
        resumo: { ligada: false, modelo: "claude-haiku-5-5", esforco: "low" },
        recomendacao: { ligada: true, modelo: "claude-sonnet-5-5", esforco: "high" },
      },
    });
    expect(ajustesDoFormulario(formulario({ ...AJUSTES, orcamento: "" }))?.orcamentoCentavos).toBeNull();
    for (const ruim of [{ retencao: "0" }, { retencao: "366" }, { retencao: "dez" }, { orcamento: "-1" }, { resumo_modelo: "gpt-4o" }, { sugestao_esforco: "max" }]) {
      expect(ajustesDoFormulario(formulario({ ...AJUSTES, ...ruim })), JSON.stringify(ruim)).toBeNull();
    }
  });

  it("a base: as linhas vazias somem, a meia linha é erro, e base vazia não grava", () => {
    expect(baseDoFormulario(formulario({ politicas: " Troca em 7 dias. ", pergunta_0: "Entregam?", resposta_0: "Não.", pergunta_1: "", resposta_1: "", pergunta_3: "Parcelam?", resposta_3: "Em 12x." }))).toEqual({
      politicas: "Troca em 7 dias.", perguntas: [{ pergunta: "Entregam?", resposta: "Não." }, { pergunta: "Parcelam?", resposta: "Em 12x." }],
    });
    expect(baseDoFormulario(formulario({ politicas: "", pergunta_0: "Entregam?" }))).toBeNull();
    expect(baseDoFormulario(formulario({ politicas: "" }))).toBeNull();
    expect(baseDoFormulario(formulario({ politicas: "x".repeat(20_001) }))).toBeNull();
  });
});

describe("os números das análises", () => {
  const LOJA = "00000000-0000-4000-8000-0000000000cc";
  const VENDEDOR = "00000000-0000-4000-8000-0000000000aa";
  const desfeitos = { cancelamentos: 1, cancelado: 10_000, devolucoes: 0, devolvido: 0 };
  const vendas = (vendido: number, quantidade: number): VendasDoBanco => ({
    totais: { vendas: quantidade, vendido, subtotal: vendido + 5_000, descontos: 5_000, vendasComDesconto: 2, ...desfeitos },
    periodos: [],
    tipos: [{ tipo: "acessorio", itens: 12, vendido: 300_000, itensCancelados: 0, cancelado: 0, itensDevolvidos: 0, devolvido: 0 }, { tipo: "chip", itens: 0, vendido: 0, itensCancelados: 0, cancelado: 0, itensDevolvidos: 0, devolvido: 0 }],
    categorias: [],
    lojas: [{ unidadeId: LOJA, nome: "Santa Cândida (teste)", vendas: quantidade, vendido, ...desfeitos }],
    vendedores: [{ vendedorId: VENDEDOR, vendas: quantidade, vendido, ...desfeitos }],
  });
  const janela = { inicio: new Date("2026-11-28T03:00:00Z"), fim: new Date("2026-12-04T14:00:00Z") };

  it("só agregados, em reais, com o período escrito: sem id de loja, de vendedor ou de cliente", () => {
    const entrada = entradaDaAnalise(vendas(1_234_567, 37), vendas(1_000_000, 30), janela, "Rede inteira");
    expect(entrada).toEqual({
      periodo: "28/11/2026 a 04/12/2026", escopo: "Rede inteira",
      vendas: { quantidade: 37, total_reais: 12_345.67, liquido_reais: 12_245.67, descontos_reais: 50, ticket_medio_reais: 333.67, cancelamentos: 1, devolucoes: 0 },
      periodo_anterior: { quantidade: 30, total_reais: 10_000 },
      lojas: [{ loja: "Santa Cândida (teste)", vendas: 37, total_reais: 12_345.67 }],
      tipos: [{ tipo: "acessorio", itens: 12, total_reais: 3_000 }],
    });
    const texto = JSON.stringify(entrada);
    expect(texto).not.toContain(LOJA);
    expect(texto).not.toContain(VENDEDOR);
    expect(entradaSemDadoPessoal(entrada)).toBe(true);
    expect(entradaDaAnalise(vendas(0, 0), null, janela, "Santa Cândida (teste)")).not.toHaveProperty("periodo_anterior");
  });

  it("o verificador acha a fonte de cada número escrito em português, e a tela dá nome à fonte", () => {
    const entrada = entradaDaAnalise(vendas(1_234_567, 37), null, janela, "Rede inteira");
    const v = verificarNumeros(["Foram 37 vendas e R$ 12.345,67 no período; a Santa Cândida vendeu 12.345,67."], entrada);
    expect(v.ok).toBe(true);
    expect(v.numeros.map((n) => rotuloDaFonte(n.fonte ?? "", entrada))).toEqual(["vendas no período", "vendido no período (R$)", "vendido no período (R$)"]);
    expect(rotuloDaFonte("lojas[0].total_reais", entrada)).toBe("Santa Cândida (teste): vendido (R$)");
    expect(rotuloDaFonte("tipos[0].itens", entrada)).toBe("acessorio: itens");
    expect(rotuloDaFonte("lojas[9].vendas", entrada)).toBe("lojas[9].vendas");
    expect(verificarNumeros(["O tíquete subiu 18%."], entrada).desconhecidos).toEqual(["18"]);
  });

  it("um nome que a máscara trocaria (telefone, e-mail) deixa a entrada recusada antes de ir ao banco", () => {
    const entrada = entradaDaAnalise(vendas(100, 1), null, janela, "Loja (41) 99876-5432");
    expect(entradaSemDadoPessoal(entrada)).toBe(false);
  });
});

describe("o dinheiro da IA (em dólar) e o orçamento", () => {
  it("US$ com 4 casas abaixo de um dólar; o orçamento usado conta as reservas", () => {
    expect(dolares(114_200_000)).toBe("US$ 0,1142");
    expect(dolares(0)).toBe("US$ 0,00");
    expect(dolares(12_500_000_000)).toBe("US$ 12,50");
    expect(dolaresDeCentavos(1_400)).toBe("US$ 14,00");
    // US$ 0,14 de orçamento e US$ 0,1142 gastos (o cenário do teste de ponta a ponta do worker): 81%.
    const orcamento = { orcamentoCentavos: 14, consumoNano: 114_200_000, reservadoNano: 0, porFuncao: [], porDia: [] };
    expect(percentualUsado(orcamento)).toBeCloseTo(81.57, 1);
    expect(percentualUsado({ ...orcamento, reservadoNano: 30_000_000 })).toBeCloseTo(103, 0);
    expect(percentualUsado({ ...orcamento, orcamentoCentavos: null })).toBeNull();
    expect(percentualUsado({ ...orcamento, orcamentoCentavos: 0 })).toBe(100);
  });

  it("o custo por dia vai do dia 1 até hoje (São Paulo), com zero nos dias sem chamada", () => {
    const dias = custoPorDiaDoMes([{ dia: "2026-12-02", custoNano: 5 }], new Date("2026-12-04T02:00:00Z"));
    // 02:00 UTC do dia 4 ainda é dia 3 em São Paulo.
    expect(dias).toEqual([{ dia: "2026-12-01", custoNano: 0 }, { dia: "2026-12-02", custoNano: 5 }, { dia: "2026-12-03", custoNano: 0 }]);
  });
});
