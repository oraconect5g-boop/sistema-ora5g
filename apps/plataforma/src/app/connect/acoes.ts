"use server";

import { randomUUID } from "node:crypto";

import { redirect } from "next/navigation";

import { ehTipoOperacao, type TipoOperacao } from "@ora5g/dominio/nogle";

import { ehUuid } from "../../lib/acesso/regras";
import { obterSessao } from "../../lib/acesso/sessao";
import { documentoParaBuscar, erroDoCadastro, lerRespostaDoCadastro, type ErroDoCadastro, type EstadoDoCadastro } from "../../lib/connect/cadastro-da-nogle";
import { cepParaBuscar, erroDoCep, lerRespostaDoCep, type ErroDoCep, type EstadoDoCep } from "../../lib/connect/cep";
import { modalidadesConnect } from "../../lib/connect/preco-da-ora";
import { ehInstantePix, TERMOS_PIX_MENSAL } from "../../lib/connect/pix-mensal";
import { chaveDoCatalogo } from "../../lib/parametros";
import { centavosDoTexto } from "../../lib/vendas/formas-de-pagamento";
import { erroDoConnect, lerPedido } from "../../lib/connect/regras";
import type { Json } from "../../lib/supabase/tipos-banco";

// Cada ação chama UMA função do banco como a pessoa logada (ADR-005). O servidor web não fala
// com a Nogle: a operação fica registrada e o worker do servidor envia e consulta.
const chaveDe = (dados: FormData) => {
  const chave = dados.get("chave");
  return typeof chave === "string" && /^[0-9a-f-]{36}$/.test(chave) ? chave : randomUUID();
};
// CONNECT-m (as abas da demonstração): o erro volta para a aba do formulário, com o que foi recusado; o que deu certo vai
// para a aba Operações do dia (a operação registrada aparece lá) ou fica na aba Integração Nogle (a liberação).
const TELA_DO_TIPO: Record<TipoOperacao, string> = { ativacao: "/connect/ativar", recarga: "/connect/recarga", portabilidade: "/connect/portabilidade" };
const voltar = (erro: { code?: string } | null, ok: string, tela = "/connect", telaDoOk = "/connect"): never =>
  redirect(erro ? `${tela}?erro=${erroDoConnect(erro)}` : `${telaDoOk}?ok=${ok}`);


export async function definirCondicaoDoPlano(dados: FormData) {
  const plano = String(dados.get("plano") ?? "");
  const modalidade = chaveDoCatalogo(modalidadesConnect, String(dados.get("modalidade") ?? ""));
  if (!modalidade || !/^\d{1,9}$/.test(plano)) redirect("/connect/recarga?erro=dados");
  const voltarPara = "/connect/recarga?" + new URLSearchParams({ planoConsulta: plano, modalidade });
  const valor = centavosDoTexto(String(dados.get("valor") ?? ""));
  const inicio = String(dados.get("inicio") ?? "");
  const fim = String(dados.get("fim") ?? "") || null;
  const motivo = String(dados.get("motivo") ?? "").trim();
  const chave = dados.get("chave");
  const unidade = dados.get("unidade");
  if (!ehUuid(chave) || !ehUuid(unidade) || !valor || valor > 100_000_000 || !/^\d{4}-\d{2}-\d{2}$/.test(inicio)
    || (fim && (!/^\d{4}-\d{2}-\d{2}$/.test(fim) || fim < inicio)) || motivo.length < 5 || motivo.length > 300) {
    redirect(voltarPara + "&condicao=dados#conferencia-plano");
  }
  const sessao = await obterSessao({ exigirLoja: true });
  if (sessao.situacao.unidade_id !== unidade) redirect(voltarPara + "&condicao=loja#conferencia-plano");
  const { data, error } = await sessao.supabase.rpc("connect_definir_condicao", {
    p_unidade: unidade, p_plano: plano, p_modalidade: modalidade, p_valor: valor, p_inicio: inicio,
    p_fim: fim, p_motivo: motivo, p_chave: chave,
  });
  let estado = "falha";
  if (!error && data === chave) estado = "salva";
  if (error?.code === "42501") estado = "permissao";
  if (error && ["22023", "22007", "22008"].includes(error.code)) estado = "dados";
  redirect(voltarPara + "&condicao=" + estado + "#conferencia-plano");
}

// O pedido local não autoriza pagamentos. A habilitação do ambiente e a conta da loja são verificadas de novo no banco.
export async function pedirPixMensal(dados: FormData) {
  const plano=String(dados.get("plano")??""),unidade=dados.get("unidade"),cliente=dados.get("cliente_id"),chave=dados.get("chave");
  const voltarPix="/connect/recarga?"+new URLSearchParams({planoConsulta:plano,modalidade:"mensal"});
  if(process.env.ORA_CONNECT_PIX_AUTOMATICO_HOMOLOGADO!=="1")redirect(voltarPix+"&pix=desligado#minhas-adesoes");
  const linha=String(dados.get("linha")??"").replace(/\D/g,""),valor=Number(dados.get("valor_centavos"));
  if(!/^\d{1,9}$/.test(plano)||!ehUuid(unidade)||!ehUuid(cliente)||!ehUuid(chave)||!(/^[1-9]{2}9?\d{8}$/.test(linha))||!Number.isSafeInteger(valor)||valor<=0||dados.get("termos")!==TERMOS_PIX_MENSAL)
    redirect(voltarPix+"&pix=dados#minhas-adesoes");
  const sessao=await obterSessao({exigirLoja:true});
  if(sessao.situacao.unidade_id!==unidade)redirect(voltarPix+"&pix=dados#minhas-adesoes");
  const {data,error}=await sessao.supabase.rpc("connect_pix_mensal_pedir",{p_unidade:unidade,p_plano:plano,p_cliente:cliente,p_linha:linha,p_valor:valor,p_termos:TERMOS_PIX_MENSAL,p_chave:chave});
  if(error||!ehUuid(data))redirect(voltarPix+"&pix=falha#minhas-adesoes");
  redirect(voltarPix+"&pixAdesao="+data+"#minhas-adesoes");
}

export async function cancelarPixMensal(dados:FormData){
  const id=dados.get("adesao"),plano=String(dados.get("plano")??"");
  const params=new URLSearchParams({planoConsulta:plano,modalidade:"mensal"});
  const cursorEm=dados.get("pixAntesEm"),cursorId=dados.get("pixAntesId");
  if(ehInstantePix(cursorEm)&&ehUuid(cursorId)){params.set("pixAntesEm",cursorEm);params.set("pixAntesId",cursorId);}
  const voltarPix="/connect/recarga?"+params;
  if(!ehUuid(id))redirect(voltarPix+"&pix=dados#minhas-adesoes");
  const sessao=await obterSessao({exigirLoja:true});
  const {data,error}=await sessao.supabase.rpc("connect_pix_mensal_cancelar",{p_id:id});
  redirect(voltarPix+"&pixAdesao="+id+(error||data!==true?"&pix=falha":"")+"#minhas-adesoes");
}

export async function registrarOperacao(dados: FormData) {
  const tipo = dados.get("tipo");
  if (!ehTipoOperacao(tipo)) redirect("/connect?erro=dados");
  const lido = lerPedido(tipo, dados);
  if (!lido.ok) redirect(`${TELA_DO_TIPO[tipo]}?erro=${lido.erro}`);
  const { supabase } = await obterSessao({ exigirLoja: true });
  const { data, error } = await supabase.rpc("connect_registrar", { p_tipo: tipo, p_pedido: lido.pedido as Json, p_chave: chaveDe(dados) });
  if (error) voltar(error, "registrada", TELA_DO_TIPO[tipo]);
  // A operação recém-registrada abre na lista enquanto o servidor consulta a Nogle.
  redirect(ehUuid(data) ? `/connect?ok=registrada&op=${data}#op-${data}` : "/connect?ok=registrada");
}


// T4c (ORA-CONNECT-003; a decisão do dono de 15/12/2026): o dono encerra a recarga pelo Pix da Nogle (LINK) que a Nogle
// aceitou e o cliente não pagou, com o que conferiu na Nogle. Nada encerra sozinho, sem prazo; o banco confere de novo quem
// pede, a operação e o motivo (connect_encerrar_recarga_nao_paga, migration 20261218101642).
export async function encerrarRecargaNaoPaga(dados: FormData) {
  const operacao = dados.get("operacao");
  const motivo = dados.get("motivo");
  if (!ehUuid(operacao)) redirect("/connect?erro=dados");
  if (typeof motivo !== "string" || motivo.trim().length < 10 || motivo.trim().length > 300) redirect("/connect?erro=conferencia_na_nogle");
  const { supabase } = await obterSessao({ exigirLoja: true });
  const { error } = await supabase.rpc("connect_encerrar_recarga_nao_paga", { p_operacao: operacao, p_motivo: motivo.trim() });
  if (error?.code === "42501") redirect("/connect?erro=so_o_dono_encerra");
  if (error?.code === "22023") redirect("/connect?erro=encerramento_nao_feito");
  voltar(error, "encerrada");
}

export async function resolverOperacao(dados: FormData) {
  const operacao = dados.get("operacao");
  const resultado = dados.get("resultado");
  const motivo = dados.get("motivo");
  if (!ehUuid(operacao) || (resultado !== "confirmada" && resultado !== "nao_recebida" && resultado !== "recusada")) redirect("/connect?erro=dados");
  if (typeof motivo !== "string" || motivo.trim().length < 10) redirect("/connect?erro=evidencia");
  const { supabase } = await obterSessao({ exigirLoja: true });
  const { error } = await supabase.rpc("connect_resolver", { p_operacao: operacao, p_resultado: resultado, p_motivo: motivo.trim() });
  voltar(error, "resolvida");
}

export async function habilitarOperacao(dados: FormData) {
  const tipo = dados.get("tipo");
  const habilitar = dados.get("habilitar");
  const evidencia = dados.get("evidencia");
  if (!ehTipoOperacao(tipo) || (habilitar !== "sim" && habilitar !== "nao")) redirect("/connect/integracao?erro=dados");
  if (typeof evidencia !== "string" || evidencia.trim().length < 10) redirect("/connect/integracao?erro=evidencia");
  const { supabase } = await obterSessao({ exigirLoja: true });
  const { error } = await supabase.rpc("connect_habilitar", { p_tipo: tipo, p_habilitar: habilitar === "sim", p_evidencia: evidencia.trim() });
  voltar(error, "habilitacao", "/connect/integracao", "/connect/integracao");
}

// AUD-f (auditoria de e7f55b2), item 1: a busca do cadastro do cliente na Nogle para preencher, chamada pelo componente da tela
// (BuscaNoCadastroDaNogle), não por formulário. O banco confere tudo (quem pede, a loja e a sessão do turno, o documento, o
// limite) e só devolve a resposta a quem pediu, na mesma loja e sessão, para o mesmo documento e por 15 minutos; o worker do
// servidor é quem fala com a Nogle. Nada aqui grava no cadastro de clientes do sistema.
export async function pedirCadastroDaNogle(documento: string, chave: string): Promise<{ ok: true; consulta: string } | { ok: false; erro: ErroDoCadastro }> {
  const d = documentoParaBuscar(documento);
  if (!d) return { ok: false, erro: "documento" };
  if (!ehUuid(String(chave))) return { ok: false, erro: "falha" };
  const { supabase } = await obterSessao({ exigirLoja: true });
  const { data, error } = await supabase.rpc("connect_consultar", { p_tipo: "cliente_cadastro", p_chave: chave, p_parametro: d });
  if (error || typeof data !== "string") return { ok: false, erro: erroDoCadastro(error) };
  return { ok: true, consulta: data };
}

export async function lerCadastroDaNogle(consulta: string, documento: string): Promise<EstadoDoCadastro> {
  const d = documentoParaBuscar(documento);
  if (!ehUuid(String(consulta)) || !d) return { estado: "descartada" };
  const { supabase } = await obterSessao({ exigirLoja: true });
  const { data, error } = await supabase.rpc("connect_cadastro_da_nogle", { p_consulta: consulta, p_documento: d });
  if (error) return { estado: "falhou", mensagem: "Não foi possível ler a busca agora: tente de novo." };
  return lerRespostaDoCadastro(data);
}

// Descarta a resposta e o documento no banco (ao usar a resposta, ao mudar o documento ou ao sair da tela). Sem resposta útil.
export async function descartarCadastroDaNogle(consulta: string): Promise<void> {
  if (!ehUuid(String(consulta))) return;
  const { supabase } = await obterSessao({ exigirLoja: true });
  await supabase.rpc("connect_cadastro_da_nogle_descartar", { p_consulta: consulta });
}

// T3d (ORA-CONNECT-007): a conferência do CEP no passo do cliente da ativação, chamada pelo assistente (não por formulário). É a
// consulta validar_cep do "Consultar linha": o banco (connect_consultar) confere quem pede, a loja, os 8 dígitos e o limite de
// consultas por hora; o worker do servidor pergunta à Nogle e grava a resposta, que só quem pediu lê (a política de
// connect_consultas). A resposta traz o nome da cidade e a UF; o código da cidade sai da lista oficial, na tela.
export async function pedirConferenciaDoCep(cep: string, chave: string): Promise<{ ok: true; consulta: string } | { ok: false; erro: ErroDoCep }> {
  const c = cepParaBuscar(cep);
  if (!c) return { ok: false, erro: "cep" };
  if (!ehUuid(String(chave))) return { ok: false, erro: "falha" };
  const { supabase } = await obterSessao({ exigirLoja: true });
  const { data, error } = await supabase.rpc("connect_consultar", { p_tipo: "validar_cep", p_chave: chave, p_parametro: c });
  if (error || typeof data !== "string") return { ok: false, erro: erroDoCep(error) };
  return { ok: true, consulta: data };
}

export async function lerConferenciaDoCep(consulta: string): Promise<EstadoDoCep> {
  if (!ehUuid(String(consulta))) return { estado: "falhou", mensagem: "Não foi possível conferir o CEP agora." };
  const { supabase } = await obterSessao({ exigirLoja: true });
  const { data, error } = await supabase.from("connect_consultas").select("situacao, resposta, mensagem")
    .eq("id", consulta).eq("tipo", "validar_cep").maybeSingle();
  if (error) return { estado: "falhou", mensagem: "Não foi possível ler a conferência do CEP agora." };
  return lerRespostaDoCep(data);
}
