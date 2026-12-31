"use server";

import { randomUUID } from "node:crypto";

import { redirect } from "next/navigation";

import { ehUuid } from "../../lib/acesso/regras";
import { enderecoDaConfirmacao, precisaConfirmar } from "../../lib/acesso/confirmacao";
import { obterSessao } from "../../lib/acesso/sessao";
import { erroDaSaida, lerContaDaSaida, lerDecisaoDeSaida, lerPedidoDeSaida, type OkDaSaida } from "../../lib/caixa/saidas";
import { erroDaVenda, lerValor } from "../../lib/vendas/regras";

// ORG-006b: conferir o caixa e decidir a saída de dinheiro pedem a senha digitada há pouco (OR033): a confirmação, e volta.
const voltar = (erro: { code?: string } | null, ok: string): never =>
  redirect(precisaConfirmar(erro) ? enderecoDaConfirmacao("/caixa") : erro ? `/caixa?erro=${erroDaVenda(erro)}` : `/caixa?ok=${ok}`);

export async function movimentarCaixa(dados: FormData) {
  const tipo = dados.get("tipo");
  const valor = lerValor(dados.get("valor"));
  const motivo = String(dados.get("motivo") ?? "").trim();
  const chave = String(dados.get("chave") ?? "");
  if ((tipo !== "suprimento" && tipo !== "sangria") || valor === null || valor <= 0) redirect("/caixa?erro=valor");
  if (motivo.length < 3) redirect("/caixa?erro=motivo");
  const { supabase } = await obterSessao({ exigirLoja: true });
  const { error } = await supabase.rpc("movimentar_caixa", { p_tipo: tipo, p_valor: valor, p_motivo: motivo, p_chave: /^[0-9a-f-]{36}$/.test(chave) ? chave : randomUUID() });
  voltar(error, tipo);
}

// T3c (ORA-PAY-006): o Vender fecha o caixa com o mesmo formulário (voltar=/vender); qualquer outro valor volta ao /caixa, como
// sempre. No Vender, o erro reabre o cartão de fechar (fechar=1) e desce até ele; o sucesso volta com o aviso "Caixa fechado.".
export async function fecharCaixa(dados: FormData) {
  const doVender = dados.get("voltar") === "/vender";
  const comErro = (erro: string) => (doVender ? `/vender?erro=${erro}&fechar=1#fechar-caixa` : `/caixa?erro=${erro}`);
  const contado = lerValor(dados.get("contado"));
  if (contado === null || contado < 0) redirect(comErro("valor"));
  const observacao = String(dados.get("observacao") ?? "").trim();
  const { supabase } = await obterSessao({ exigirLoja: true });
  // Sem observação vai null: o banco exige explicação quando há diferença.
  const { error } = await supabase.rpc("fechar_caixa", { p_contado: contado, p_observacao: (observacao || null) as string });
  if (!doVender) voltar(error, "fechado");
  // A confirmação da senha (OR033; hoje o banco não a pede para fechar) só volta para as telas da lista dela: do Vender, ela
  // volta ao /caixa, que tem o mesmo cartão de fechar.
  redirect(precisaConfirmar(error) ? enderecoDaConfirmacao("/caixa") : error ? comErro(erroDaVenda(error)) : "/vender?caixa=fechado");
}

export async function conferirCaixa(dados: FormData) {
  const caixa = dados.get("caixa");
  if (!ehUuid(caixa)) redirect("/caixa?erro=dados");
  const observacao = String(dados.get("observacao") ?? "").trim();
  const { supabase } = await obterSessao({ exigirLoja: true });
  const { error } = await supabase.rpc("conferir_caixa", { p_caixa: caixa, p_observacao: (observacao || null) as string });
  voltar(error, "conferido");
}

export async function decidirAprovacao(dados: FormData) {
  const pedido = dados.get("pedido");
  const decisao = dados.get("decisao");
  if (!ehUuid(pedido) || (decisao !== "aprovar" && decisao !== "negar")) redirect("/aprovacoes?erro=dados");
  const observacao = String(dados.get("observacao") ?? "").trim();
  const { supabase } = await obterSessao({ exigirLoja: true });
  const { data, error } = await supabase.rpc("decidir_aprovacao", { p_aprovacao: pedido, p_aprovar: decisao === "aprovar", p_observacao: (observacao || null) as string });
  if (precisaConfirmar(error)) redirect(enderecoDaConfirmacao("/aprovacoes"));
  if (error) redirect(`/aprovacoes?erro=${erroDaVenda(error)}`);
  redirect(`/aprovacoes?ok=${data ? decisao : "vencido"}`);
}

// Saída autorizada (L7c): quem está com o caixa aberto pede; o gerente ou o dono autoriza ou nega.
const voltarDaSaida = (erro: { code?: string; message?: string } | null, ok: OkDaSaida): never =>
  redirect(precisaConfirmar(erro) ? enderecoDaConfirmacao("/caixa") : erro ? `/caixa?erro_saida=${erroDaSaida(erro)}` : `/caixa?saida=${ok}`);

export async function pedirSaida(dados: FormData) {
  const pedido = lerPedidoDeSaida(dados);
  if (!pedido.ok) redirect(`/caixa?erro_saida=${pedido.erro}`);
  const chave = dados.get("chave");
  const { supabase,situacao } = await obterSessao({ exigirLoja: true });
  const finalidade = dados.get("finalidade"), unidade = dados.get("unidade_esperada");
  if (finalidade !== null && (dados.getAll("finalidade").length !== 1 || (finalidade !== "conta" && finalidade !== "avulsa"))) redirect("/caixa?erro_saida=dados");
  if (finalidade!==null && (!ehUuid(unidade) || dados.getAll("unidade_esperada").length!==1 || situacao.unidade_id!==unidade)) redirect("/caixa?erro_saida=dados");
  const args = { p_valor: pedido.valor, p_motivo: pedido.motivo, p_chave: ehUuid(chave) ? chave : randomUUID() };
  const { error } = finalidade === null ? await supabase.rpc("caixa_pedir_saida",args) : await supabase.rpc("caixa_pedir_saida_classificada",{...args,p_finalidade:finalidade as string,p_unidade_esperada:unidade as string});
  voltarDaSaida(error, "pedida");
}

export async function decidirSaida(dados: FormData) {
  const decisao = lerDecisaoDeSaida(dados);
  if (!decisao.ok) redirect(`/caixa?erro_saida=${decisao.erro}`);
  const { supabase } = await obterSessao({ exigirLoja: true });
  const { data, error } = await supabase.rpc("caixa_decidir_saida", { p_saida: decisao.saida, p_autorizar: decisao.autorizar, p_motivo: decisao.motivo as string });
  voltarDaSaida(error, data === "negada" ? "negada" : "autorizada");
}

export async function cancelarSaida(dados: FormData) {
  const saida = dados.get("saida");
  if (!ehUuid(saida)) redirect("/caixa?erro_saida=dados");
  const { supabase } = await obterSessao({ exigirLoja: true });
  const { data, error } = await supabase.rpc("caixa_cancelar_saida", { p_saida: saida });
  // false: o pedido já tinha sido decidido (autorizado, negado ou cancelado antes).
  if (!error && data === false) redirect("/caixa?erro_saida=decidida");
  voltarDaSaida(error, "cancelada");
}

export async function quitarContaPelaSaida(dados: FormData) {
  const saida = dados.get("saida"), unidade = dados.get("unidade_esperada"), conta = lerContaDaSaida(dados.get("conta"));
  if (!ehUuid(saida) || !ehUuid(unidade) || !conta || ["saida","unidade_esperada","conta"].some(c=>dados.getAll(c).length!==1)) redirect("/caixa?erro_saida=conta");
  const {supabase,situacao}=await obterSessao({exigirLoja:true});
  if (situacao.unidade_id!==unidade) redirect("/caixa?erro_saida=conta");
  const {data,error}=await supabase.rpc("caixa_quitar_conta",{p_saida:saida,p_conta:conta.id,p_valor:conta.valor,p_vencimento:conta.vencimento,p_versao:conta.versao,p_unidade_esperada:unidade});
  if (!error && data!=="autorizada") redirect("/caixa?erro_saida=conta");
  voltarDaSaida(error,"quitada");
}
