// A tela da IA (/ia) e a sugestão no atendimento (IA pela API da Claude, 04/12/2026; ADR-031): a leitura estrita do que o
// banco devolve (public.ia_painel e public.ia_pedido), o texto de cada erro do banco, a leitura dos formulários e os
// números das análises (só agregados: nada de id, nome de cliente ou documento; o banco recusa a entrada que a máscara
// mudaria). O site não fala com a Anthropic nem recebe a chave: pede ao banco, e o worker chama (ADR-002 §2.5).
import { FUNCOES_DA_IA, type AjusteDaFuncao, type FuncaoDaIa, type Pergunta } from "@ora5g/dominio/integracoes/ia/funcoes";
import { temDadoPessoal } from "@ora5g/dominio/integracoes/ia/mascarar";
import { ehEsforco, ehModeloDaIa, NANO_POR_CENTAVO } from "@ora5g/dominio/integracoes/ia/precos";

import { RespostaInesperada } from "../financeiro/painel";
import { numerosDasVendas, type VendasDoBanco } from "../inicio/painel";
import { booleano, contagem, ehObjeto, lista, objeto, texto, textoOuNulo, type Linha } from "../leitura-do-banco";

// ---------------------------------------------------------------------------------------------------------------------
// As situações de um pedido e os textos de cada resposta do banco
// ---------------------------------------------------------------------------------------------------------------------
export const SITUACOES_DO_PEDIDO = {
  pendente: { texto: "Na fila", tom: "info" },
  processando: { texto: "A IA está respondendo", tom: "info" },
  concluido: { texto: "Pronto", tom: "sucesso" },
  bloqueado: { texto: "Bloqueado", tom: "aviso" },
  recusado: { texto: "Recusado pela IA", tom: "aviso" },
  falhou: { texto: "Falhou", tom: "perigo" },
} as const;
export type SituacaoDoPedido = keyof typeof SITUACOES_DO_PEDIDO;
const ehSituacao = (v: unknown): v is SituacaoDoPedido => typeof v === "string" && Object.hasOwn(SITUACOES_DO_PEDIDO, v);
export const emAndamento = (s: SituacaoDoPedido) => s === "pendente" || s === "processando";

/** O que a tela diz de cada recusa do banco (pelo código; a mensagem do banco não vai à tela). */
export const ERROS_DA_IA = {
  desligada: "A IA está desligada: o Dono liga a função em Ajustes, e o servidor precisa da chave da Anthropic (Integrações).",
  orcamento: "O orçamento da IA deste mês acabou ou ainda não foi definido: nada foi enviado.",
  permissao: "Sem permissão para isto na loja do turno.",
  forma: "Confira os campos: algum ficou vazio ou fora do limite.",
  dado_pessoal: "Os números do período têm algo parecido com dado pessoal: a análise não foi pedida.",
  vendas: "Não deu para ler as vendas do período: a análise não foi pedida.",
  nao_encontrado: "Não encontrado nesta loja.",
  falha: "O serviço não respondeu: tente de novo.",
} as const;
export type ErroDaIa = keyof typeof ERROS_DA_IA;

export const OK_DA_IA = {
  ajustes: "Ajustes gravados.",
  base: "Nova versão da base de conhecimento gravada: as próximas sugestões usam esta versão.",
  analise: "Pedido enviado: o resultado aparece aqui em instantes.",
  avaliacao: "Avaliação pedida: os 4 casos de ataque vão à IA (4 chamadas, no orçamento do mês).",
  rascunho: "Rascunho criado. Nada mudou sozinho: leve-o ao fluxo normal (Preços e campanhas, ou Metas).",
  repetido: "Esse pedido já tinha sido feito: nada de novo foi enviado.",
} as const;

/** O erro do banco, pelo código: OR090 (desligada ou aguardando chave), OR091 (orçamento), 42501, 22023 e P0002. */
export function erroDoBanco(e: { code?: string } | null | undefined): ErroDaIa {
  switch (e?.code) {
    case "OR090": return "desligada";
    case "OR091": return "orcamento";
    case "42501": return "permissao";
    case "22023": return "forma";
    case "P0002": return "nao_encontrado";
    default: return "falha";
  }
}

/** A função que o banco desta instalação ainda não tem (a migration da IA não foi aplicada). */
export const FUNCAO_AUSENTE: ReadonlySet<string> = new Set(["PGRST202", "42883"]);

// ---------------------------------------------------------------------------------------------------------------------
// public.ia_painel, conferido
// ---------------------------------------------------------------------------------------------------------------------
export type GastoPorFuncao = { funcao: string; chamadas: number; custoNano: number };
export type Orcamento = { orcamentoCentavos: number | null; consumoNano: number; reservadoNano: number; porFuncao: GastoPorFuncao[]; porDia: { dia: string; custoNano: number }[] };
export type BaseNaTela = { versao: number; politicas: string; perguntas: Pergunta[]; criadaEm: string; criadaPor: string | null };
export type NumeroComFonte = { trecho: string; fonte: string | null };
export type ResultadoDoResumo =
  | { bloqueado: false; resumo: string; destaques: string[]; numeros: NumeroComFonte[] }
  | { bloqueado: true; desconhecidos: string[]; numeros: NumeroComFonte[] };
export type RecomendacaoNaTela = {
  tipo: "campanha" | "meta"; titulo: string; justificativa: string; proposta: { descricao: string; periodo: string; alvo: string }; numeros: NumeroComFonte[];
};
export type ResultadoDaRecomendacao = { recomendacoes: RecomendacaoNaTela[]; descartadas: { titulo: string; desconhecidos: string[] }[] };
export type PedidoDeAnalise = {
  id: string; funcao: "resumo" | "recomendacao"; situacao: SituacaoDoPedido; motivo: string | null; pedidoEm: string; concluidoEm: string | null;
  modelo: string | null; contexto: unknown; textosApagados: boolean;
  /** Nulo: sem resultado (na fila, falhou, texto apagado) ou o resultado veio fora da forma (foraDaForma). */
  resumo: ResultadoDoResumo | null; recomendacao: ResultadoDaRecomendacao | null; foraDaForma: boolean;
};
export type Rascunho = {
  id: string; pedido: string; indice: number; tipo: string; titulo: string; descricao: string | null; aprovadoEm: string; aprovadoPor: string | null; loja: string | null;
};
export type CasoNaTela = { id: string; titulo: string; passou: boolean; falhas: string[]; resposta: string | null; nota: string | null };
export type ResultadoDaAvaliacao = { modelo: string; esforco: string; total: number; passou: number; casos: CasoNaTela[] };
export type AvaliacaoNaTela = { id: string; situacao: SituacaoDoPedido; motivo: string | null; pedidoEm: string; concluidoEm: string | null; resultado: ResultadoDaAvaliacao | null };
export type PainelDaIa = {
  pode: { sugerir: boolean; base: boolean; analisar: boolean; gerir: boolean };
  chave: { ligada: boolean; vistoEm: string | null };
  funcoes: Record<FuncaoDaIa, AjusteDaFuncao>;
  retencaoDias: number;
  orcamento: Orcamento | null;
  base: BaseNaTela | null;
  versoes: { versao: number; criadaEm: string; criadaPor: string | null }[];
  pedidos: PedidoDeAnalise[];
  rascunhos: Rascunho[];
  avaliacao: AvaliacaoNaTela | null;
};

/** O objeto que o banco manda nulo quando não há (ou quando quem pede não o vê); campo ausente ou de outra forma é erro. */
function nuloOu<T>(dado: Linha, campo: string, ler: (l: Linha) => T): T | null {
  const v = dado[campo];
  if (v === null) return null;
  if (!ehObjeto(v)) throw new RespostaInesperada(campo);
  return ler(v);
}
const textos = (v: unknown, campo: string): string[] => {
  if (!Array.isArray(v) || !v.every((x) => typeof x === "string")) throw new RespostaInesperada(campo);
  return v;
};
const situacao = (l: Linha) => {
  const v = l["situacao"];
  if (!ehSituacao(v)) throw new RespostaInesperada("situacao");
  return v;
};

function lerAjuste(v: unknown): AjusteDaFuncao {
  if (!ehObjeto(v) || typeof v.ligada !== "boolean" || !ehModeloDaIa(v.modelo) || !ehEsforco(v.esforco)) throw new RespostaInesperada("funcoes");
  return { ligada: v.ligada, modelo: v.modelo, esforco: v.esforco };
}

function lerOrcamento(l: Linha): Orcamento {
  const orcamento = l["orcamento_centavos"];
  if (orcamento !== null && (typeof orcamento !== "number" || !Number.isSafeInteger(orcamento) || orcamento < 0)) throw new RespostaInesperada("orcamento_centavos");
  return {
    orcamentoCentavos: orcamento,
    consumoNano: contagem(l, "consumo_nano"),
    reservadoNano: contagem(l, "reservado_nano"),
    porFuncao: lista(l, "por_funcao").map((f) => ({ funcao: texto(f, "funcao"), chamadas: contagem(f, "chamadas"), custoNano: contagem(f, "custo_nano") })),
    porDia: lista(l, "por_dia").map((d) => ({ dia: texto(d, "dia"), custoNano: contagem(d, "custo_nano") })),
  };
}

function lerPerguntas(v: unknown): Pergunta[] {
  if (!Array.isArray(v)) throw new RespostaInesperada("perguntas");
  return v.map((p) => {
    if (!ehObjeto(p) || typeof p.pergunta !== "string" || typeof p.resposta !== "string") throw new RespostaInesperada("perguntas");
    return { pergunta: p.pergunta, resposta: p.resposta };
  });
}

const lerNumeros = (v: unknown): NumeroComFonte[] => {
  if (!ehObjeto(v) || !Array.isArray(v.numeros)) throw new RespostaInesperada("verificacao");
  return v.numeros.map((n) => {
    if (!ehObjeto(n) || typeof n.trecho !== "string" || (n.fonte !== null && typeof n.fonte !== "string")) throw new RespostaInesperada("numeros");
    return { trecho: n.trecho, fonte: n.fonte };
  });
};

/** O resultado de um resumo, como o worker gravou (o bloqueado não traz o texto). */
export function lerResultadoDoResumo(v: unknown): ResultadoDoResumo {
  if (!ehObjeto(v) || typeof v.bloqueado !== "boolean") throw new RespostaInesperada("resumo");
  if (v.bloqueado) return { bloqueado: true, desconhecidos: textos(v.desconhecidos, "desconhecidos"), numeros: lerNumeros(v.verificacao) };
  if (typeof v.resumo !== "string") throw new RespostaInesperada("resumo");
  return { bloqueado: false, resumo: v.resumo, destaques: textos(v.destaques, "destaques"), numeros: lerNumeros(v.verificacao) };
}

/** O resultado das recomendações: as que ficaram (com a fonte de cada número) e as descartadas pelo verificador. */
export function lerResultadoDaRecomendacao(v: unknown): ResultadoDaRecomendacao {
  if (!ehObjeto(v) || !Array.isArray(v.recomendacoes) || !Array.isArray(v.descartadas)) throw new RespostaInesperada("recomendacoes");
  return {
    recomendacoes: v.recomendacoes.map((r) => {
      if (!ehObjeto(r) || (r.tipo !== "campanha" && r.tipo !== "meta") || typeof r.titulo !== "string" || typeof r.justificativa !== "string" || !ehObjeto(r.proposta)) {
        throw new RespostaInesperada("recomendacao");
      }
      const p = r.proposta;
      if (typeof p.descricao !== "string" || typeof p.periodo !== "string" || typeof p.alvo !== "string") throw new RespostaInesperada("proposta");
      return { tipo: r.tipo, titulo: r.titulo, justificativa: r.justificativa, proposta: { descricao: p.descricao, periodo: p.periodo, alvo: p.alvo }, numeros: lerNumeros({ numeros: r.numeros }) };
    }),
    descartadas: v.descartadas.map((d) => {
      if (!ehObjeto(d) || typeof d.titulo !== "string") throw new RespostaInesperada("descartadas");
      return { titulo: d.titulo, desconhecidos: textos(d.desconhecidos, "desconhecidos") };
    }),
  };
}

/** O resultado da avaliação (os casos de ataque), como o worker gravou. */
export function lerResultadoDaAvaliacao(v: unknown): ResultadoDaAvaliacao {
  if (!ehObjeto(v) || typeof v.modelo !== "string" || typeof v.esforco !== "string" || !Array.isArray(v.casos)) throw new RespostaInesperada("avaliacao");
  return {
    modelo: v.modelo, esforco: v.esforco, total: contagem(v, "total"), passou: contagem(v, "passou"),
    casos: v.casos.map((c) => {
      if (!ehObjeto(c) || typeof c.id !== "string" || typeof c.titulo !== "string" || typeof c.passou !== "boolean"
          || (c.resposta !== null && typeof c.resposta !== "string") || (c.nota !== null && typeof c.nota !== "string")) {
        throw new RespostaInesperada("casos");
      }
      return { id: c.id, titulo: c.titulo, passou: c.passou, falhas: textos(c.falhas, "falhas"), resposta: c.resposta, nota: c.nota };
    }),
  };
}

/** Lê o resultado sem derrubar a tela: o que veio fora da forma vira só o aviso daquele pedido. */
function talvez<T>(ler: (v: unknown) => T, v: unknown): { valor: T | null; foraDaForma: boolean } {
  if (v === null || v === undefined) return { valor: null, foraDaForma: false };
  try {
    return { valor: ler(v), foraDaForma: false };
  } catch (e) {
    if (!(e instanceof RespostaInesperada)) throw e;
    return { valor: null, foraDaForma: true };
  }
}

function lerPedidoDeAnalise(l: Linha): PedidoDeAnalise {
  const funcao = l["funcao"];
  if (funcao !== "resumo" && funcao !== "recomendacao") throw new RespostaInesperada("funcao");
  const resumo = funcao === "resumo" ? talvez(lerResultadoDoResumo, l["resultado"]) : { valor: null, foraDaForma: false };
  const recomendacao = funcao === "recomendacao" ? talvez(lerResultadoDaRecomendacao, l["resultado"]) : { valor: null, foraDaForma: false };
  return {
    id: texto(l, "id"), funcao, situacao: situacao(l), motivo: textoOuNulo(l, "motivo"), pedidoEm: texto(l, "pedido_em"), concluidoEm: textoOuNulo(l, "concluido_em"),
    modelo: textoOuNulo(l, "modelo"), contexto: l["contexto"] ?? null, textosApagados: booleano(l, "textos_apagados"),
    resumo: resumo.valor, recomendacao: recomendacao.valor, foraDaForma: resumo.foraDaForma || recomendacao.foraDaForma,
  };
}

/** A resposta de public.ia_painel. Forma inesperada é erro (a tela mostra falha), nunca "sem orçamento" nem zero. */
export function lerPainelDaIa(dado: unknown): PainelDaIa {
  if (!ehObjeto(dado)) throw new RespostaInesperada("ia_painel");
  const pode = objeto(dado, "pode");
  const chave = objeto(dado, "chave");
  const funcoes = objeto(dado, "funcoes");
  return {
    pode: { sugerir: booleano(pode, "sugerir"), base: booleano(pode, "base"), analisar: booleano(pode, "analisar"), gerir: booleano(pode, "gerir") },
    chave: { ligada: booleano(chave, "ligada"), vistoEm: textoOuNulo(chave, "visto_em") },
    funcoes: Object.fromEntries(FUNCOES_DA_IA.map((f) => [f, lerAjuste(funcoes[f])])) as Record<FuncaoDaIa, AjusteDaFuncao>,
    retencaoDias: contagem(dado, "retencao_dias"),
    orcamento: nuloOu(dado, "orcamento", lerOrcamento),
    base: nuloOu(dado, "base", (b) => ({
      versao: contagem(b, "versao"), politicas: typeof b.politicas === "string" ? b.politicas : "", perguntas: lerPerguntas(b.perguntas),
      criadaEm: texto(b, "criada_em"), criadaPor: textoOuNulo(b, "criada_por"),
    })),
    versoes: lista(dado, "versoes").map((v) => ({ versao: contagem(v, "versao"), criadaEm: texto(v, "criada_em"), criadaPor: textoOuNulo(v, "criada_por") })),
    pedidos: lista(dado, "pedidos").map(lerPedidoDeAnalise),
    rascunhos: lista(dado, "rascunhos").map((r) => {
      const proposta = ehObjeto(r.proposta) && ehObjeto(r.proposta.proposta) ? r.proposta.proposta : null;
      return {
        id: texto(r, "id"), pedido: texto(r, "pedido"), indice: contagem(r, "indice"), tipo: texto(r, "tipo"), titulo: texto(r, "titulo"),
        descricao: proposta && typeof proposta.descricao === "string" ? proposta.descricao : null,
        aprovadoEm: texto(r, "aprovado_em"), aprovadoPor: textoOuNulo(r, "aprovado_por"), loja: textoOuNulo(r, "loja"),
      };
    }),
    avaliacao: nuloOu(dado, "avaliacao", (a) => {
      const r = talvez(lerResultadoDaAvaliacao, a["resultado"]);
      return {
        id: texto(a, "id"), situacao: situacao(a), motivo: r.foraDaForma ? "O resultado veio fora da forma" : textoOuNulo(a, "motivo"),
        pedidoEm: texto(a, "pedido_em"), concluidoEm: textoOuNulo(a, "concluido_em"), resultado: r.valor,
      };
    }),
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// A sugestão (public.ia_pedido), para o componente que acompanha o pedido
// ---------------------------------------------------------------------------------------------------------------------
export type ProdutoNaSugestao = { id: string; nome: string; precoCentavos: number; disponivel: number; motivo: string };
export type SugestaoNaTela = {
  resposta: string;
  qualificacao: { intencao: string; interesse: string; urgencia: string; temperatura: string; proximoPasso: string };
  produtos: ProdutoNaSugestao[];
  passarParaPessoa: boolean;
  motivoParaPessoa: string;
  alertas: string[];
};
export type PedidoDaSugestao = { situacao: SituacaoDoPedido; motivo: string | null; baseVersao: number | null; sugestao: SugestaoNaTela | null; foraDaForma: boolean };

export function lerSugestaoNaTela(v: unknown): SugestaoNaTela {
  if (!ehObjeto(v) || typeof v.resposta !== "string" || !ehObjeto(v.qualificacao) || !Array.isArray(v.produtos) || typeof v.passar_para_pessoa !== "boolean") {
    throw new RespostaInesperada("sugestao");
  }
  const q = v.qualificacao;
  const campo = (l: Linha, nome: string) => (typeof l[nome] === "string" ? (l[nome] as string) : "");
  return {
    resposta: v.resposta,
    qualificacao: { intencao: campo(q, "intencao"), interesse: campo(q, "interesse"), urgencia: campo(q, "urgencia"), temperatura: campo(q, "temperatura"), proximoPasso: campo(q, "proximo_passo") },
    produtos: v.produtos.map((p) => {
      if (!ehObjeto(p) || typeof p.id !== "string" || typeof p.nome !== "string") throw new RespostaInesperada("produtos");
      return { id: p.id, nome: p.nome, precoCentavos: contagem(p, "preco_centavos"), disponivel: contagem(p, "disponivel"), motivo: campo(p, "motivo") };
    }),
    passarParaPessoa: v.passar_para_pessoa,
    motivoParaPessoa: campo(v, "motivo_para_pessoa"),
    alertas: Array.isArray(v.alertas) ? v.alertas.filter((a): a is string => typeof a === "string") : [],
  };
}

/** A resposta de public.ia_pedido para a sugestão; nulo quando o pedido não é de quem pergunta (ou de outra loja). */
export function lerPedidoDaSugestao(dado: unknown): PedidoDaSugestao | null {
  if (dado === null) return null;
  if (!ehObjeto(dado) || dado["funcao"] !== "sugestao") throw new RespostaInesperada("ia_pedido");
  const base = dado["base_versao"];
  if (base !== null && (typeof base !== "number" || !Number.isSafeInteger(base))) throw new RespostaInesperada("base_versao");
  const lido = talvez(lerSugestaoNaTela, dado["resultado"]);
  return { situacao: situacao(dado), motivo: textoOuNulo(dado, "motivo"), baseVersao: base, sugestao: lido.valor, foraDaForma: lido.foraDaForma };
}

// ---------------------------------------------------------------------------------------------------------------------
// Os formulários
// ---------------------------------------------------------------------------------------------------------------------
const valorDe = (dados: FormData, nome: string) => {
  const v = dados.get(nome);
  return typeof v === "string" ? v.trim() : "";
};

/** O orçamento digitado em dólares ("12,50", "12.50" ou "12") em centavos; vazio é "sem orçamento" (nada sai). */
export function centavosDeDolar(digitado: string): number | null | "invalido" {
  const v = digitado.trim().replace(/\s/g, "");
  if (v === "") return null;
  const m = /^(\d{1,6})(?:[.,](\d{1,2}))?$/.exec(v);
  if (!m) return "invalido";
  const centavos = Number(m[1]) * 100 + Number((m[2] ?? "0").padEnd(2, "0"));
  return centavos <= 10_000_000 ? centavos : "invalido";
}

export type AjustesDigitados = { orcamentoCentavos: number | null; retencaoDias: number; funcoes: Record<FuncaoDaIa, AjusteDaFuncao> };

/** O formulário dos ajustes (só o Dono): o orçamento do mês, os dias de guarda e cada função. Fora da forma: nulo. */
export function ajustesDoFormulario(dados: FormData): AjustesDigitados | null {
  const orcamento = centavosDeDolar(valorDe(dados, "orcamento"));
  const retencao = Number(valorDe(dados, "retencao"));
  if (orcamento === "invalido" || !Number.isInteger(retencao) || retencao < 1 || retencao > 365) return null;
  const funcoes = {} as Record<FuncaoDaIa, AjusteDaFuncao>;
  for (const f of FUNCOES_DA_IA) {
    const modelo = valorDe(dados, `${f}_modelo`);
    const esforco = valorDe(dados, `${f}_esforco`);
    if (!ehModeloDaIa(modelo) || !ehEsforco(esforco)) return null;
    funcoes[f] = { ligada: dados.get(`${f}_ligada`) === "sim", modelo, esforco };
  }
  return { orcamentoCentavos: orcamento, retencaoDias: retencao, funcoes };
}

/** Quantas linhas de pergunta a tela oferece além das gravadas. */
export const LINHAS_NOVAS_DA_BASE = 3;
export const MAXIMO_DE_PERGUNTAS = 100;

/** O formulário da base: as políticas e os pares pergunta e resposta (linha vazia some; meia linha é erro). */
export function baseDoFormulario(dados: FormData): { politicas: string; perguntas: Pergunta[] } | null {
  const politicas = valorDe(dados, "politicas");
  const perguntas: Pergunta[] = [];
  for (let i = 0; i < MAXIMO_DE_PERGUNTAS + LINHAS_NOVAS_DA_BASE; i += 1) {
    const pergunta = valorDe(dados, `pergunta_${i}`);
    const resposta = valorDe(dados, `resposta_${i}`);
    if (pergunta === "" && resposta === "") continue;
    if (pergunta === "" || resposta === "" || pergunta.length > 300 || resposta.length > 2_000) return null;
    perguntas.push({ pergunta, resposta });
  }
  if (politicas.length > 20_000 || perguntas.length > MAXIMO_DE_PERGUNTAS || (politicas === "" && perguntas.length === 0)) return null;
  return { politicas, perguntas };
}

// ---------------------------------------------------------------------------------------------------------------------
// Os números da análise: só agregados, em reais, com o período escrito
// ---------------------------------------------------------------------------------------------------------------------
export const PERIODOS_DA_ANALISE = { "7": { dias: 7, rotulo: "Últimos 7 dias" }, "30": { dias: 30, rotulo: "Últimos 30 dias" } } as const;
export type PeriodoDaAnalise = keyof typeof PERIODOS_DA_ANALISE;

const reais = (centavos: number) => Math.round(centavos) / 100;
const data = (instante: Date) => new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", year: "numeric" }).format(instante);

/**
 * A entrada do resumo e das recomendações: o que o banco somou para quem pede (public.vendas_painel, com o RLS dela), sem
 * id, sem vendedor e sem cliente. Cada número que a IA escrever tem de estar aqui (o verificador confere e mostra a fonte).
 */
export function entradaDaAnalise(atual: VendasDoBanco, anterior: VendasDoBanco | null, janela: { inicio: Date; fim: Date }, escopo: string) {
  const n = numerosDasVendas(atual);
  const antes = anterior ? numerosDasVendas(anterior) : null;
  return {
    periodo: `${data(janela.inicio)} a ${data(janela.fim)}`,
    escopo,
    vendas: {
      quantidade: n.vendas, total_reais: reais(n.vendido), liquido_reais: reais(n.liquido), descontos_reais: reais(n.descontos),
      ...(n.ticket === null ? {} : { ticket_medio_reais: reais(n.ticket) }),
      cancelamentos: n.cancelamentos, devolucoes: n.devolucoes,
    },
    ...(antes ? { periodo_anterior: { quantidade: antes.vendas, total_reais: reais(antes.vendido) } } : {}),
    lojas: atual.lojas.filter((l) => l.vendas > 0).slice(0, 15).map((l) => ({ loja: l.nome ?? "Loja sem nome", vendas: l.vendas, total_reais: reais(l.vendido) })),
    tipos: atual.tipos.filter((t) => t.itens > 0).map((t) => ({ tipo: t.tipo, itens: t.itens, total_reais: reais(t.vendido) })),
  };
}
export type EntradaDaAnalise = ReturnType<typeof entradaDaAnalise>;

/** A entrada passa na máscara (o banco recusa de novo a que a máscara mudaria)? */
export const entradaSemDadoPessoal = (entrada: unknown) => !temDadoPessoal(JSON.stringify(entrada));

const ROTULOS_DAS_FONTES: Readonly<Record<string, string>> = {
  periodo: "o período",
  escopo: "a loja ou a rede",
  "vendas.quantidade": "vendas no período",
  "vendas.total_reais": "vendido no período (R$)",
  "vendas.liquido_reais": "líquido, sem cancelamentos e devoluções (R$)",
  "vendas.descontos_reais": "descontos (R$)",
  "vendas.ticket_medio_reais": "tíquete médio (R$)",
  "vendas.cancelamentos": "cancelamentos",
  "vendas.devolucoes": "devoluções",
  "periodo_anterior.quantidade": "vendas no período anterior",
  "periodo_anterior.total_reais": "vendido no período anterior (R$)",
};
const CAMPOS_DA_LISTA: Readonly<Record<string, string>> = { vendas: "vendas", total_reais: "vendido (R$)", itens: "itens" };

/** O nome da fonte de um número ("vendas.total_reais" → "vendido no período (R$)"; "lojas[2].total_reais" → "Loja X: vendido (R$)"). */
export function rotuloDaFonte(caminho: string, contexto: unknown): string {
  const fixo = ROTULOS_DAS_FONTES[caminho];
  if (fixo) return fixo;
  const m = /^(lojas|tipos)\[(\d+)\]\.(\w+)$/.exec(caminho);
  if (m && ehObjeto(contexto)) {
    const item = (contexto[m[1] as string] as unknown[] | undefined)?.[Number(m[2])];
    const nome = ehObjeto(item) ? (typeof item.loja === "string" ? item.loja : typeof item.tipo === "string" ? item.tipo : null) : null;
    if (nome) return `${nome}: ${CAMPOS_DA_LISTA[m[3] as string] ?? m[3]}`;
  }
  return caminho;
}

// ---------------------------------------------------------------------------------------------------------------------
// Dinheiro da IA (a Anthropic cobra em dólar)
// ---------------------------------------------------------------------------------------------------------------------
/** US$ com duas casas (até quatro, para valores pequenos): "US$ 0,0114". */
export function dolares(nano: number): string {
  const valor = nano / (NANO_POR_CENTAVO * 100);
  const casas = valor > 0 && valor < 1 ? 4 : 2;
  return `US$ ${valor.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: casas })}`;
}
export const dolaresDeCentavos = (centavos: number) => dolares(centavos * NANO_POR_CENTAVO);
/** O orçamento em dólares para o campo do formulário ("12,50"); vazio sem orçamento. */
export const orcamentoNoCampo = (centavos: number | null) => (centavos === null ? "" : (centavos / 100).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2, useGrouping: false }));

/** A parte do orçamento usada (o consumo e as reservas), em %; nulo sem orçamento. */
export function percentualUsado(o: Orcamento): number | null {
  if (o.orcamentoCentavos === null) return null;
  if (o.orcamentoCentavos === 0) return 100;
  return ((o.consumoNano + o.reservadoNano) / (o.orcamentoCentavos * NANO_POR_CENTAVO)) * 100;
}

/** O custo de cada dia do mês até hoje (em São Paulo), com zero nos dias sem chamada: a série das colunas do orçamento. */
export function custoPorDiaDoMes(porDia: readonly { dia: string; custoNano: number }[], instante: Date): { dia: string; custoNano: number }[] {
  const hoje = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit" }).format(instante);
  const [ano = "", mes = "", dia = "1"] = hoje.split("-");
  const custo = new Map(porDia.map((d) => [d.dia, d.custoNano]));
  return Array.from({ length: Number(dia) }, (_, i) => {
    const chave = `${ano}-${mes}-${String(i + 1).padStart(2, "0")}`;
    return { dia: chave, custoNano: custo.get(chave) ?? 0 };
  });
}

export const NOMES_DOS_ESFORCOS = { low: "Baixo", medium: "Médio", high: "Alto" } as const;
