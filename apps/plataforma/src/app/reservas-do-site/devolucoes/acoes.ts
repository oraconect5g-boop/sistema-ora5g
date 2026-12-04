"use server";

import { redirect } from "next/navigation";

import { enderecoDaConfirmacao, precisaConfirmar } from "../../../lib/acesso/confirmacao";
import { ehUuid } from "../../../lib/acesso/regras";
import { obterSessao } from "../../../lib/acesso/sessao";
import { erroDaDevolucaoDoSite } from "../../../lib/loja/devolucoes-do-site";

// A fila "Devoluções do site" (ORA-ONLINE-005; ADR-032). Cada ação chama UMA função do banco como a pessoa logada; o
// banco confere a loja do turno, quem vende nela (a conferência), o gerente (a recusa e a aprovação, com a senha
// digitada há pouco: OR033, a confirmação, e volta para cá) e o Dono (o estorno de novo). Tudo vai para a auditoria.

const VOLTA = "/reservas-do-site/devolucoes";
const CONDICOES = ["novo", "seminovo", "avariado"];
const textoDe = (dados: FormData, nome: string) => {
  const v = dados.get(nome);
  return typeof v === "string" ? v.replace(/\s+/g, " ").trim() : "";
};

/** Quem vende na loja confere a unidade trazida: o IMEI/ICCID (o do item vendido) e a condição. Nada volta ao estoque aqui. */
export async function conferirUnidade(dados: FormData) {
  const devolucao = dados.get("devolucao");
  const unidade = dados.get("unidade");
  const condicao = textoDe(dados, "condicao");
  if (!ehUuid(devolucao) || !ehUuid(unidade)) redirect(`${VOLTA}?erro=nao_encontrada`);
  if (!CONDICOES.includes(condicao)) redirect(`${VOLTA}?erro=condicao`);
  const { supabase } = await obterSessao({ exigirLoja: true });
  const { data, error } = await supabase.rpc("loja_devolucao_conferir", {
    p_devolucao: devolucao, p_unidade: unidade, p_identificador: textoDe(dados, "identificador").slice(0, 40), p_condicao: condicao,
  });
  if (error) redirect(`${VOLTA}?erro=${erroDaDevolucaoDoSite(error)}`);
  redirect(`${VOLTA}?ok=${data === "recebida" ? "recebida" : data === "ja_conferida" ? "ja_conferida" : "conferida"}`);
}

/** O gerente recusa (a unidade trazida não é a vendida), com o motivo, que o cliente vê. Nada some. */
export async function recusarDevolucao(dados: FormData) {
  const devolucao = dados.get("devolucao");
  const motivo = textoDe(dados, "motivo");
  if (!ehUuid(devolucao)) redirect(`${VOLTA}?erro=nao_encontrada`);
  if (motivo.length < 3 || motivo.length > 200) redirect(`${VOLTA}?erro=motivo`);
  const { supabase } = await obterSessao({ exigirLoja: true });
  const { data, error } = await supabase.rpc("loja_devolucao_recusar", { p_devolucao: devolucao, p_explicacao: motivo });
  if (error) redirect(`${VOLTA}?erro=${erroDaDevolucaoDoSite(error)}`);
  redirect(`${VOLTA}?ok=${data === false ? "ja_recusada" : "recusada"}`);
}

/**
 * O gerente aprova o reembolso integral: as unidades voltam ao estoque (ou, antes da retirada, o pedido se cancela) e o
 * estorno sai pelo provedor do pagamento. Dois cliques ou duas abas: um reembolso só ("repetida").
 */
export async function aprovarReembolso(dados: FormData) {
  const devolucao = dados.get("devolucao");
  if (!ehUuid(devolucao)) redirect(`${VOLTA}?erro=nao_encontrada`);
  const { supabase } = await obterSessao({ exigirLoja: true });
  const { data, error } = await supabase.rpc("loja_devolucao_aprovar", { p_devolucao: devolucao });
  if (precisaConfirmar(error)) redirect(enderecoDaConfirmacao(VOLTA));
  if (error) redirect(`${VOLTA}?erro=${erroDaDevolucaoDoSite(error)}`);
  const r = (data ?? {}) as { situacao?: string; repetida?: boolean; venda_devolucao?: number | null };
  redirect(`${VOLTA}?ok=${r.repetida ? "ja_aprovada" : r.situacao === "reembolsada" ? "reembolsada" : r.venda_devolucao ? "aprovada" : "aprovada_pedido"}`);
}

/** O Dono pede o estorno de novo (o incerto, depois de conferir no painel do provedor, ou o recusado), com o motivo. */
export async function pedirEstornoDeNovo(dados: FormData) {
  const devolucao = dados.get("devolucao");
  const motivo = textoDe(dados, "motivo");
  if (!ehUuid(devolucao)) redirect(`${VOLTA}?erro=nao_encontrada`);
  if (motivo.length < 3 || motivo.length > 200) redirect(`${VOLTA}?erro=motivo`);
  const { supabase } = await obterSessao({ exigirLoja: true });
  const { data, error } = await supabase.rpc("loja_devolucao_estorno_de_novo", { p_devolucao: devolucao, p_motivo: motivo });
  if (precisaConfirmar(error)) redirect(enderecoDaConfirmacao(VOLTA));
  if (error) redirect(`${VOLTA}?erro=${erroDaDevolucaoDoSite(error)}`);
  redirect(`${VOLTA}?ok=${data === "ja_pedido" ? "estorno_ja_pedido" : "estorno_de_novo"}`);
}
