"use server";

import { redirect } from "next/navigation";

import { permite } from "../../lib/acesso/molde";
import { ehUuid } from "../../lib/acesso/regras";
import { obterSessao } from "../../lib/acesso/sessao";
import { janelasDeDias, RespostaInesperada } from "../../lib/financeiro/painel";
import { agora } from "../../lib/formato";
import {
  ajustesDoFormulario, baseDoFormulario, entradaDaAnalise, entradaSemDadoPessoal, ERROS_DA_IA, erroDoBanco, lerPedidoDaSugestao, PERIODOS_DA_ANALISE,
  type ErroDaIa, type PedidoDaSugestao,
} from "../../lib/ia/regras";
import { consultarVendas } from "../../lib/inicio/consulta";
import { ehObjeto } from "../../lib/leitura-do-banco";
import type { Json } from "../../lib/supabase/tipos-banco";

// A IA pela API da Claude (ADR-031; ORA-AI-002 a 007, ORA-WHATS-007 e ORA-PERF-010). Cada ação chama UMA função do banco
// como a pessoa logada (sem chave secreta, ADR-002 §2.5): o banco confere a permissão na loja do turno, se a função está
// ligada, se o worker com a chave está de pé e se o orçamento do mês tem folga, e põe o pedido na fila. Quem chama a
// Anthropic é o worker; o site não recebe a chave. Nada aqui envia mensagem, grava venda, preço, campanha ou meta: a
// sugestão volta para a pessoa revisar, e a recomendação aprovada vira só um rascunho.

function comErro(erro: ErroDaIa, ancora: string): never {
  redirect(`/ia?erro=${erro}#${ancora}`);
}
const repetido = (dado: unknown) => ehObjeto(dado) && dado["repetido"] === true;
/** A chave do pedido vem do formulário (gerada na tela, uma por formulário): duas abas ou dois toques, um pedido só. */
const CHAVE = /^[A-Za-z0-9:_-]{8,80}$/;
const chaveDe = (dados: FormData) => {
  const v = dados.get("chave");
  return typeof v === "string" && CHAVE.test(v) ? v : null;
};
const ehPeriodo = (v: unknown): v is keyof typeof PERIODOS_DA_ANALISE => typeof v === "string" && Object.hasOwn(PERIODOS_DA_ANALISE, v);

/** O Dono ajusta o orçamento do mês (em dólar), os dias de guarda dos textos e cada função (ligada, modelo e esforço). */
export async function ajustar(dados: FormData) {
  const ajustes = ajustesDoFormulario(dados);
  if (!ajustes) comErro("forma", "ajustes");
  const sessao = await obterSessao({ exigirLoja: true });
  if (!permite(sessao, "ia.gerir")) comErro("permissao", "ajustes");
  const { error } = await sessao.supabase.rpc("ia_ajustar", {
    p_orcamento_centavos: ajustes.orcamentoCentavos, p_retencao_dias: ajustes.retencaoDias, p_funcoes: ajustes.funcoes as unknown as Json,
  });
  if (error) comErro(erroDoBanco(error), "ajustes");
  redirect("/ia?ok=ajustes#ajustes");
}

/** O Dono e a gerência gravam uma versão nova da base de conhecimento (as antigas ficam; cada pedido guarda a usada). */
export async function salvarBase(dados: FormData) {
  const base = baseDoFormulario(dados);
  if (!base) comErro("forma", "base");
  const sessao = await obterSessao({ exigirLoja: true });
  if (!permite(sessao, "ia.base")) comErro("permissao", "base");
  const { error } = await sessao.supabase.rpc("ia_base_salvar", { p_politicas: base.politicas, p_perguntas: base.perguntas as unknown as Json });
  if (error) comErro(erroDoBanco(error), "base");
  redirect("/ia?ok=base#base");
}

/**
 * O resumo verificável ou as recomendações: os números são lidos aqui, com a sessão de quem pede (public.vendas_painel e o
 * RLS dela: a rede para quem a vê, senão a loja do turno), só os agregados. O banco recusa de novo a entrada com dado pessoal.
 */
export async function pedirAnalise(dados: FormData) {
  const funcao = dados.get("funcao");
  const periodo = dados.get("periodo");
  const chave = chaveDe(dados);
  if ((funcao !== "resumo" && funcao !== "recomendacao") || !ehPeriodo(periodo) || !chave) comErro("forma", "analises");
  const sessao = await obterSessao({ exigirLoja: true });
  if (!permite(sessao, "ia.analisar")) comErro("permissao", "analises");
  const daRede = permite(sessao, "venda.ver_todas");
  if (!daRede && !permite(sessao, "venda.ver_unidade")) comErro("permissao", "analises");
  const unidade = daRede ? null : sessao.situacao.unidade_id;
  const escopo = daRede ? "Rede inteira" : (sessao.situacao.unidade_nome ?? "Loja do turno");
  const { atual, anterior } = janelasDeDias(PERIODOS_DA_ANALISE[periodo].dias, agora());
  const filtro = { unidade, vendedor: null };
  const [lidas, antes] = await Promise.all([consultarVendas(sessao.supabase, atual, filtro, false), consultarVendas(sessao.supabase, anterior, filtro, false)]);
  if (lidas.estado !== "ok") comErro("vendas", "analises");
  const entrada = entradaDaAnalise(lidas.dados, antes.estado === "ok" ? antes.dados : null, atual, escopo);
  if (!entradaSemDadoPessoal(entrada)) comErro("dado_pessoal", "analises");
  const { data, error } = await sessao.supabase.rpc("ia_pedir_analise", { p_funcao: funcao, p_entrada: entrada as unknown as Json, p_chave: chave });
  if (error) comErro(erroDoBanco(error), "analises");
  redirect(`/ia?ok=${repetido(data) ? "repetido" : "analise"}#analises`);
}

/** Aprovar uma recomendação (ORA-PERF-010): vira só um rascunho; a pessoa leva ao fluxo normal de campanhas e metas. */
export async function aprovarRascunho(dados: FormData) {
  const pedido = dados.get("pedido");
  const indice = Number(dados.get("indice"));
  if (!ehUuid(pedido) || !Number.isInteger(indice) || indice < 0 || indice > 9) comErro("forma", "analises");
  const sessao = await obterSessao({ exigirLoja: true });
  if (!permite(sessao, "ia.analisar")) comErro("permissao", "analises");
  const { data, error } = await sessao.supabase.rpc("ia_aprovar_rascunho", { p_pedido: pedido, p_indice: indice });
  if (error) comErro(erroDoBanco(error), "analises");
  redirect(`/ia?ok=${repetido(data) ? "repetido" : "rascunho"}#rascunhos`);
}

/** A avaliação com os casos de ataque (ORA-AI-007): só o Dono pede; o worker chama a API com a chave (4 chamadas). */
export async function pedirAvaliacao(dados: FormData) {
  const chave = chaveDe(dados);
  if (!chave) comErro("forma", "avaliacao");
  const sessao = await obterSessao({ exigirLoja: true });
  if (!permite(sessao, "ia.gerir")) comErro("permissao", "avaliacao");
  const { data, error } = await sessao.supabase.rpc("ia_pedir_avaliacao", { p_chave: chave });
  if (error) comErro(erroDoBanco(error), "avaliacao");
  redirect(`/ia?ok=${repetido(data) ? "repetido" : "avaliacao"}#avaliacao`);
}

// ---------------------------------------------------------------------------------------------------------------------
// A sugestão no atendimento (o componente SugestaoDaIa): pedir e acompanhar, sem sair da tela. A resposta volta como texto
// para a pessoa revisar; nada é enviado ao cliente daqui.
// ---------------------------------------------------------------------------------------------------------------------
export type PedidoFeito = { ok: true; id: string } | { ok: false; erro: string };

/** Pede a sugestão para a mensagem do cliente (o banco mascara o texto e escolhe os produtos com estoque da loja do turno). */
export async function pedirSugestao(mensagem: string, chave: string): Promise<PedidoFeito> {
  const texto = typeof mensagem === "string" ? mensagem.trim() : "";
  if (texto === "" || texto.length > 4_000 || typeof chave !== "string" || !CHAVE.test(chave)) return { ok: false, erro: ERROS_DA_IA.forma };
  const sessao = await obterSessao({ exigirLoja: true });
  if (!permite(sessao, "ia.sugerir")) return { ok: false, erro: ERROS_DA_IA.permissao };
  const { data, error } = await sessao.supabase.rpc("ia_pedir_sugestao", { p_mensagem: texto, p_chave: chave });
  if (error) return { ok: false, erro: ERROS_DA_IA[erroDoBanco(error)] };
  const id = ehObjeto(data) ? data["id"] : null;
  return ehUuid(id) ? { ok: true, id } : { ok: false, erro: ERROS_DA_IA.falha };
}

export type SugestaoAcompanhada = { ok: true; pedido: PedidoDaSugestao } | { ok: false; erro: string };

/** O pedido da sugestão, para a tela acompanhar (só quem pediu, na mesma loja; o banco devolve nulo aos outros). */
export async function verSugestao(id: string): Promise<SugestaoAcompanhada> {
  if (!ehUuid(id)) return { ok: false, erro: ERROS_DA_IA.forma };
  const { supabase } = await obterSessao({ exigirLoja: true });
  const { data, error } = await supabase.rpc("ia_pedido", { p_id: id });
  if (error) return { ok: false, erro: ERROS_DA_IA[erroDoBanco(error)] };
  try {
    const pedido = lerPedidoDaSugestao(data);
    return pedido ? { ok: true, pedido } : { ok: false, erro: ERROS_DA_IA.nao_encontrado };
  } catch (erro) {
    if (!(erro instanceof RespostaInesperada)) throw erro;
    return { ok: false, erro: ERROS_DA_IA.falha };
  }
}
