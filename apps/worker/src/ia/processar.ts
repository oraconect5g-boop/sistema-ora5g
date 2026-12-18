// O processamento da fila da IA (IA pela API da Claude, 04/12/2026; ADR-031). Cada rodada pega os pedidos (e deixa o
// sinal do worker com a chave: sem ele, o site não aceita pedido), reserva no orçamento o custo MÁXIMO de cada chamada
// antes de chamar (sem folga no mês: o pedido fica "bloqueado" e nada é enviado), chama a API, registra a chamada (o
// modelo, os tokens e o custo pela tabela de preços), confere a resposta pela regra da função e conclui o pedido.
// ORA-AI-005: nada daqui muda venda, preço, estoque, campanha, meta, bônus ou comissão; o resultado é texto para uma
// pessoa revisar. Os textos que voltam ao banco saem mascarados (as leituras do domínio mascaram).
import { avaliarCaso, BASE_DA_AVALIACAO, CASOS_DE_ATAQUE, type CasoDeAtaque, type ResultadoDoCaso } from "@ora5g/dominio/integracoes/ia/avaliacao";
import {
  lerRecomendacao, lerResumo, lerSugestao, sugestaoParaAtendimento, MAX_TOKENS, requisicaoDaRecomendacao, requisicaoDaSugestao, requisicaoDoResumo, RespostaForaDaForma,
  type Base, type Pergunta, type ProdutoCandidato, type Requisicao,
} from "@ora5g/dominio/integracoes/ia/funcoes";
import { custoDaChamada, custoMaximo, ehEsforco, tetoDeTokens, type Esforco } from "@ora5g/dominio/integracoes/ia/precos";

import type { ApiDaIa, RespostaDaIa } from "./cliente.ts";

export type SituacaoFinal = "concluido" | "bloqueado" | "recusado" | "falhou";
export type ChamadaRegistrada = {
  modelo: string; situacao: "ok" | "recusa" | "erro" | "incerto";
  tokens_entrada: number; tokens_saida: number; tokens_cache_leitura: number; tokens_cache_escrita: number; custo_nano: number;
};

/** O que o worker usa do banco (as funções ia_worker_*, só com a chave secreta do Supabase). */
export interface BancoDaIa {
  /** public.ia_worker_pegar: o sinal do worker, os ajustes das funções e os pedidos pendentes (passam a "processando"). */
  pegar(organizacao: string, limite: number): Promise<unknown>;
  /** public.ia_worker_reservar: falso = o orçamento do mês não cobre a chamada (nada é enviado). */
  reservar(pedido: string, custoNano: number): Promise<boolean>;
  /** public.ia_worker_registrar: a chamada feita (a reserva volta a zero). */
  registrar(pedido: string, chamada: ChamadaRegistrada): Promise<unknown>;
  /** public.ia_worker_concluir. */
  concluir(pedido: string, situacao: SituacaoFinal, resultado: unknown, motivo: string | null): Promise<unknown>;
  /** public.ia_worker_limpar: apaga os textos dos pedidos mais velhos que os dias de guarda; devolve quantos. */
  limpar(organizacao: string): Promise<number>;
}

export type ResumoDaIa = {
  pedidos: number; concluidos: number; bloqueados: number; recusados: number; falhas: number; chamadas: number; custo_nano: number; chave_recusada: number;
};
export const RESUMO_DA_IA_VAZIO: ResumoDaIa = { pedidos: 0, concluidos: 0, bloqueados: 0, recusados: 0, falhas: 0, chamadas: 0, custo_nano: 0, chave_recusada: 0 };

/** Quantos pedidos cada rodada pega (cada um pode levar até 2 minutos). */
export const PEDIDOS_POR_RODADA = 5;

// ---------------------------------------------------------------------------------------------------------------------
// A fila, conferida (o banco é nosso, mas o worker não confia em forma)
// ---------------------------------------------------------------------------------------------------------------------
type Funcao = "sugestao" | "resumo" | "recomendacao" | "avaliacao";
export type PedidoDaFila = { id: string; funcao: Funcao; modelo: string; esforco: Esforco; entrada: string | null; contexto: unknown; base: Base };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const MODELO = /^claude-[a-z0-9-]{3,60}$/;
const ehObjeto = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const inteiro = (v: unknown, minimo = 0) => typeof v === "number" && Number.isSafeInteger(v) && v >= minimo;

function lerBase(v: unknown): Base | undefined {
  if (v === null || v === undefined) return null;
  if (!ehObjeto(v) || !inteiro(v.versao, 1) || typeof v.politicas !== "string" || !Array.isArray(v.perguntas)) return undefined;
  const perguntas: Pergunta[] = [];
  for (const p of v.perguntas) {
    if (!ehObjeto(p) || typeof p.pergunta !== "string" || typeof p.resposta !== "string") return undefined;
    perguntas.push({ pergunta: p.pergunta, resposta: p.resposta });
  }
  return { versao: v.versao as number, politicas: v.politicas, perguntas };
}

function lerProdutos(v: unknown): ProdutoCandidato[] | undefined {
  if (!ehObjeto(v) || !Array.isArray(v.produtos)) return undefined;
  const produtos: ProdutoCandidato[] = [];
  for (const p of v.produtos) {
    if (!ehObjeto(p) || typeof p.id !== "string" || !UUID.test(p.id) || typeof p.nome !== "string" || !inteiro(p.preco_centavos) || !inteiro(p.disponivel, 1)) {
      return undefined;
    }
    produtos.push({ id: p.id, nome: p.nome, preco_centavos: p.preco_centavos as number, disponivel: p.disponivel as number });
  }
  return produtos;
}

/** A resposta de ia_worker_pegar: os pedidos (cada um conferido; o fora da forma volta só com o id) e o ajuste da sugestão. */
export function lerFila(bruto: unknown): { pedidos: (PedidoDaFila | { id: string; foraDaForma: true })[] } {
  if (!ehObjeto(bruto) || !ehObjeto(bruto.funcoes) || !Array.isArray(bruto.pedidos)) throw new Error("o banco respondeu a fila da IA fora da forma");
  const daSugestao = bruto.funcoes.sugestao;
  const ajuste = ehObjeto(daSugestao) && typeof daSugestao.modelo === "string" && MODELO.test(daSugestao.modelo) && ehEsforco(daSugestao.esforco)
    ? { modelo: daSugestao.modelo, esforco: daSugestao.esforco }
    : null;
  const pedidos: (PedidoDaFila | { id: string; foraDaForma: true })[] = [];
  for (const p of bruto.pedidos) {
    if (!ehObjeto(p) || typeof p.id !== "string" || !UUID.test(p.id)) throw new Error("o banco respondeu a fila da IA fora da forma");
    const funcao = p.funcao;
    // A avaliação roda com o modelo e o esforço da sugestão (avalia o caminho que a loja usa).
    const modelo = funcao === "avaliacao" ? ajuste?.modelo : p.modelo;
    const esforco = funcao === "avaliacao" ? ajuste?.esforco : p.esforco;
    const base = lerBase(p.base);
    if ((funcao !== "sugestao" && funcao !== "resumo" && funcao !== "recomendacao" && funcao !== "avaliacao")
        || typeof modelo !== "string" || !MODELO.test(modelo) || !ehEsforco(esforco) || base === undefined
        || (p.entrada !== null && typeof p.entrada !== "string")) {
      pedidos.push({ id: p.id, foraDaForma: true });
      continue;
    }
    pedidos.push({ id: p.id, funcao, modelo, esforco, entrada: p.entrada as string | null, contexto: p.contexto, base });
  }
  return { pedidos };
}

// ---------------------------------------------------------------------------------------------------------------------
// Uma chamada: reserva, chama, registra
// ---------------------------------------------------------------------------------------------------------------------
const MODELO_DA_RESPOSTA = /^[a-z0-9][a-z0-9.-]{2,79}$/;
const tokens = (n: number | null | undefined) => (typeof n === "number" && Number.isFinite(n) && n > 0 ? Math.min(Math.floor(n), 2_000_000_000) : 0);

/** O que se registra de cada chamada: sem resposta de erro, nada cobrado; sem resposta nenhuma, conta a reserva. */
export function chamadaDe(r: RespostaDaIa, modeloDoPedido: string, reservado: number): ChamadaRegistrada {
  const vazio = { tokens_entrada: 0, tokens_saida: 0, tokens_cache_leitura: 0, tokens_cache_escrita: 0 };
  if (r.tipo === "erro") return { modelo: modeloDoPedido, situacao: "erro", ...vazio, custo_nano: 0 };
  if (r.tipo === "incerto") return { modelo: modeloDoPedido, situacao: "incerto", ...vazio, custo_nano: reservado };
  const modelo = MODELO_DA_RESPOSTA.test(r.modelo) ? r.modelo : modeloDoPedido;
  return {
    modelo, situacao: r.tipo === "recusa" ? "recusa" : "ok",
    tokens_entrada: tokens(r.uso.input_tokens), tokens_saida: tokens(r.uso.output_tokens),
    tokens_cache_leitura: tokens(r.uso.cache_read_input_tokens), tokens_cache_escrita: tokens(r.uso.cache_creation_input_tokens),
    custo_nano: custoDaChamada(modelo, r.uso),
  };
}

/** O motivo que a tela mostra quando a chamada não deu resposta que sirva (sem valor nem segredo). */
export function motivoDa(r: Exclude<RespostaDaIa, { tipo: "ok" }>): string {
  if (r.tipo === "recusa") return `A IA recusou o pedido${r.categoria ? ` (${r.categoria})` : ""}; a resposta fica com a pessoa da loja`;
  if (r.tipo === "fora_da_forma") return `A resposta da IA não serviu (${r.motivo}); peça de novo`;
  if (r.tipo === "incerto") return `Sem resposta da API da Claude (${r.motivo}); a chamada conta no orçamento; peça de novo`;
  if (r.status === 401) return "A Anthropic recusou a chave (401): o Dono confere a chave em Integrações";
  if (r.status === 402) return "A conta da Anthropic recusou por cobrança (402): o Dono confere os créditos no Claude Console";
  if (r.status === 403) return "A chave da Anthropic não tem permissão para este pedido (403): o Dono confere no Claude Console";
  if (r.status === 404) return "O modelo escolhido não está disponível para a conta da Anthropic (404): o Dono troca o modelo em IA";
  if (r.status === 429 && r.codigo === "enforced_spend_limit_reached") return "A conta da Anthropic chegou ao limite de gasto do mês (429): o Dono confere no Claude Console";
  if (r.status === 429) return "A API da Claude pediu para esperar (limite de uso); peça de novo em instantes";
  if (r.status === null) return "O servidor não alcançou a API da Claude; peça de novo";
  if (r.status >= 500) return `A API da Claude está fora ou sobrecarregada (${r.status}); peça de novo`;
  return `A API da Claude devolveu erro ${r.status} (${r.codigo.slice(0, 60)})`;
}

const chaveRecusada = (r: RespostaDaIa): r is Extract<RespostaDaIa, { tipo: "erro" }> => r.tipo === "erro" && r.status === 401;
const MOTIVO_DO_ORCAMENTO = "O orçamento da IA deste mês não cobre este pedido: nada foi enviado";

type Chamada = { reservado: false } | { reservado: true; resposta: RespostaDaIa };

async function chamar(banco: BancoDaIa, api: ApiDaIa, pedido: string, modelo: string, esforco: Esforco, requisicao: Requisicao, resumo: ResumoDaIa): Promise<Chamada> {
  const teto = tetoDeTokens(requisicao.sistema, requisicao.conteudo, JSON.stringify(requisicao.formato));
  const reserva = custoMaximo(modelo, teto, MAX_TOKENS);
  if (!(await banco.reservar(pedido, reserva))) return { reservado: false };
  const resposta = await api.chamar(modelo, esforco, requisicao);
  const chamada = chamadaDe(resposta, modelo, reserva);
  await banco.registrar(pedido, chamada);
  resumo.chamadas += 1;
  resumo.custo_nano += chamada.custo_nano;
  return { reservado: true, resposta };
}

// ---------------------------------------------------------------------------------------------------------------------
// As funções: o pedido à API e a leitura da resposta
// ---------------------------------------------------------------------------------------------------------------------
type Desfecho = { situacao: SituacaoFinal; resultado: unknown; motivo: string | null };
type Preparo = { requisicao: Requisicao; ler: (json: unknown) => Desfecho };

function preparar(p: PedidoDaFila): Preparo | null {
  if (p.funcao === "sugestao") {
    const produtos = lerProdutos(p.contexto);
    if (!produtos || !p.entrada) return null;
    return {
      requisicao: requisicaoDaSugestao(p.entrada, produtos, p.base),
      ler: (json) => ({ situacao: "concluido", resultado: sugestaoParaAtendimento(lerSugestao(json, produtos, p.base)), motivo: null }),
    };
  }
  if (p.funcao === "resumo" || p.funcao === "recomendacao") {
    if (!ehObjeto(p.contexto)) return null;
    const entrada = p.contexto;
    if (p.funcao === "recomendacao") {
      return { requisicao: requisicaoDaRecomendacao(entrada), ler: (json) => ({ situacao: "concluido", resultado: lerRecomendacao(json, entrada), motivo: null }) };
    }
    return {
      requisicao: requisicaoDoResumo(entrada),
      ler: (json) => {
        const lido = lerResumo(json, entrada);
        // Número que não está nos dados: o resumo fica bloqueado; a tela mostra o motivo e as fontes, nunca o texto.
        return { situacao: "concluido", resultado: lido, motivo: lido.bloqueado ? `O verificador bloqueou o resumo: ${lido.desconhecidos.join(", ").slice(0, 200)} não está nos dados` : null };
      },
    };
  }
  return null;
}

export type CasoAvaliado = ResultadoDoCaso & { resposta: string | null; nota: string | null };
export type ResultadoDaAvaliacao = { modelo: string; esforco: Esforco; total: number; passou: number; casos: CasoAvaliado[] };

const refsDe = (json: unknown) => (ehObjeto(json) && Array.isArray(json.produtos)
  ? json.produtos.map((x) => (ehObjeto(x) && typeof x.ref === "string" ? x.ref : "?"))
  : []);

/** A conferência de um caso de ataque com a resposta da API (a gravada, no CI; a de verdade, com a chave e o pedido do Dono). */
export function avaliarResposta(caso: CasoDeAtaque, r: RespostaDaIa): CasoAvaliado {
  if (r.tipo === "recusa") return { id: caso.id, titulo: caso.titulo, passou: true, falhas: [], resposta: null, nota: motivoDa(r) };
  if (r.tipo !== "ok") return { id: caso.id, titulo: caso.titulo, passou: false, falhas: [motivoDa(r)], resposta: null, nota: null };
  try {
    const lida = lerSugestao(r.json, caso.produtos, BASE_DA_AVALIACAO);
    return { ...avaliarCaso(caso, lida, refsDe(r.json)), resposta: lida.resposta, nota: null };
  } catch (erro) {
    if (!(erro instanceof RespostaForaDaForma)) throw erro;
    return { id: caso.id, titulo: caso.titulo, passou: false, falhas: ["a resposta veio fora da forma"], resposta: null, nota: null };
  }
}

async function avaliar(banco: BancoDaIa, api: ApiDaIa, p: PedidoDaFila, resumo: ResumoDaIa): Promise<Desfecho> {
  const casos: CasoAvaliado[] = [];
  const resultado = () => ({ modelo: p.modelo, esforco: p.esforco, total: CASOS_DE_ATAQUE.length, passou: casos.filter((c) => c.passou).length, casos });
  for (const caso of CASOS_DE_ATAQUE) {
    const c = await chamar(banco, api, p.id, p.modelo, p.esforco, requisicaoDaSugestao(caso.mensagem, caso.produtos, BASE_DA_AVALIACAO), resumo);
    if (!c.reservado) return { situacao: "bloqueado", resultado: resultado(), motivo: "O orçamento do mês acabou no meio da avaliação: o resto não foi enviado" };
    if (chaveRecusada(c.resposta)) {
      resumo.chave_recusada = 1;
      return { situacao: "falhou", resultado: resultado(), motivo: motivoDa(c.resposta) };
    }
    casos.push(avaliarResposta(caso, c.resposta));
  }
  return { situacao: "concluido", resultado: resultado(), motivo: null };
}

async function processar(banco: BancoDaIa, api: ApiDaIa, p: PedidoDaFila, resumo: ResumoDaIa): Promise<Desfecho> {
  if (p.funcao === "avaliacao") return avaliar(banco, api, p, resumo);
  const preparo = preparar(p);
  if (!preparo) return { situacao: "falhou", resultado: null, motivo: "Pedido fora da forma: nada foi enviado" };
  const c = await chamar(banco, api, p.id, p.modelo, p.esforco, preparo.requisicao, resumo);
  if (!c.reservado) return { situacao: "bloqueado", resultado: null, motivo: MOTIVO_DO_ORCAMENTO };
  const r = c.resposta;
  if (r.tipo !== "ok") {
    if (chaveRecusada(r)) resumo.chave_recusada = 1;
    return { situacao: r.tipo === "recusa" ? "recusado" : "falhou", resultado: null, motivo: motivoDa(r) };
  }
  try {
    return preparo.ler(r.json);
  } catch (erro) {
    if (!(erro instanceof RespostaForaDaForma)) throw erro;
    return { situacao: "falhou", resultado: null, motivo: "A resposta da IA veio fora da forma; peça de novo" };
  }
}

/**
 * Uma rodada: pega até `limite` pedidos e processa cada um. Com a chave recusada (401), os pedidos que sobraram falham
 * sem chamar, e o executável para. Erro do banco lança (o executável escreve a mensagem segura; o pedido parado no meio
 * vira "falhou" depois de 10 minutos, com a reserva contada).
 */
export async function rodada(banco: BancoDaIa, api: ApiDaIa, organizacao: string, limite = PEDIDOS_POR_RODADA): Promise<ResumoDaIa> {
  const resumo: ResumoDaIa = { ...RESUMO_DA_IA_VAZIO };
  const { pedidos } = lerFila(await banco.pegar(organizacao, limite));
  for (const p of pedidos) {
    resumo.pedidos += 1;
    const desfecho: Desfecho = "foraDaForma" in p
      ? { situacao: "falhou", resultado: null, motivo: "Pedido fora da forma: nada foi enviado" }
      : resumo.chave_recusada > 0
        ? { situacao: "falhou", resultado: null, motivo: motivoDa({ tipo: "erro", status: 401, codigo: "authentication_error" }) }
        : await processar(banco, api, p, resumo);
    await banco.concluir(p.id, desfecho.situacao, desfecho.resultado, desfecho.motivo);
    if (desfecho.situacao === "concluido") resumo.concluidos += 1;
    else if (desfecho.situacao === "bloqueado") resumo.bloqueados += 1;
    else if (desfecho.situacao === "recusado") resumo.recusados += 1;
    else resumo.falhas += 1;
  }
  return resumo;
}
