"use server";

import { randomUUID } from "node:crypto";

import { redirect } from "next/navigation";

import { ehUuid } from "../../lib/acesso/regras";
import { obterSessao } from "../../lib/acesso/sessao";
import {
  ajustesDoFormulario, campanhaDoAnuncio, camposDoModelo, ehCor, ehFinalidadeDoModelo, erroDoAtendimento, textoDaResposta, type ErroDoAtendimento,
} from "../../lib/atendimento/regras";
import type { Json } from "../../lib/supabase/tipos-banco";

// A caixa de entrada do WhatsApp (lote WHATS-b; ORA-WHATS-001 a 006). Cada ação chama UMA função do banco como a pessoa
// logada: o banco confere a loja do turno, quem atende (crm.atender) e a gerência (crm.gerir), a janela de 24 horas, o
// consentimento e os limites, e grava a história da conversa. Nada sai daqui para a Meta: o worker expede a fila.

const destino = (caminho: string, parametros: Record<string, string | null | undefined>) => {
  const busca = new URLSearchParams();
  for (const [k, v] of Object.entries(parametros)) if (v) busca.set(k, v);
  return `${caminho}${busca.size ? `${caminho.includes("?") ? "&" : "?"}${busca}` : ""}`;
};
// Declarada como função para o TypeScript entender que nada roda depois dela.
function voltar(caminho: string, erro: ErroDoAtendimento): never {
  redirect(destino(caminho, { erro }));
}
const texto = (v: FormDataEntryValue | null) => (typeof v === "string" ? v.trim().replace(/\s+/g, " ") : "");
const chaveDe = (dados: FormData) => {
  const chave = dados.get("chave");
  return typeof chave === "string" && /^form:[0-9a-f-]{36}$/.test(chave) ? chave : `form:${randomUUID()}`;
};
const daConversa = (dados: FormData) => {
  const conversa = dados.get("conversa");
  if (!ehUuid(conversa)) voltar("/atendimento", "dados");
  return conversa;
};
const nulo = <T>(valor: T | null) => valor as unknown as T;

export async function responder(dados: FormData) {
  const conversa = daConversa(dados);
  const volta = `/atendimento/${conversa}`;
  const mensagem = textoDaResposta(dados);
  if (!mensagem) voltar(volta, "resposta");
  const { supabase } = await obterSessao({ exigirLoja: true });
  const { error } = await supabase.rpc("atendimento_responder", { p_conversa: conversa, p_texto: mensagem, p_chave: chaveDe(dados) });
  if (error) voltar(volta, erroDoAtendimento(error));
  redirect(destino(volta, { ok: "respondida" }));
}

export async function enviarModelo(dados: FormData) {
  const conversa = daConversa(dados);
  const volta = `/atendimento/${conversa}`;
  const modelo = dados.get("modelo");
  const valores = camposDoModelo(dados, Number(dados.get("quantos")));
  if (!ehUuid(modelo)) voltar(volta, "dados");
  if (!valores) voltar(volta, "campos");
  const { supabase } = await obterSessao({ exigirLoja: true });
  const { error } = await supabase.rpc("atendimento_enviar_modelo", { p_conversa: conversa, p_modelo: modelo, p_parametros: valores, p_chave: chaveDe(dados) });
  if (error) voltar(volta, erroDoAtendimento(error));
  redirect(destino(volta, { ok: "modelo" }));
}

// Começar a conversa com um cliente da rede (pela ficha dele): um modelo de cada vez, nunca em massa.
export async function iniciarConversa(dados: FormData) {
  const cliente = dados.get("cliente");
  if (!ehUuid(cliente)) voltar("/atendimento", "cliente");
  const volta = `/atendimento?cliente=${cliente}`;
  const modelo = dados.get("modelo");
  const valores = camposDoModelo(dados, Number(dados.get("quantos")));
  if (!ehUuid(modelo)) voltar(volta, "dados");
  if (!valores) voltar(volta, "campos");
  const { supabase } = await obterSessao({ exigirLoja: true });
  const { data, error } = await supabase.rpc("atendimento_iniciar", { p_cliente: cliente, p_modelo: modelo, p_parametros: valores, p_chave: chaveDe(dados) });
  if (error) voltar(volta, erroDoAtendimento(error));
  redirect(typeof data === "string" && ehUuid(data) ? `/atendimento/${data}?ok=modelo` : volta);
}

// Assumir ("eu"), devolver à fila ("fila") ou passar para outra pessoa (a gerência, com motivo).
export async function atribuir(dados: FormData) {
  const conversa = daConversa(dados);
  const volta = `/atendimento/${conversa}`;
  const para = dados.get("atendente");
  const motivo = texto(dados.get("motivo"));
  if (motivo.length > 200) voltar(volta, "motivo");
  const sessao = await obterSessao({ exigirLoja: true });
  const atendente = para === "eu" ? sessao.usuario.id : para === "fila" ? null : ehUuid(para) ? para : voltar(volta, "atendente");
  const { error } = await sessao.supabase.rpc("atendimento_atribuir", { p_conversa: conversa, p_atendente: nulo(atendente), p_motivo: nulo(motivo || null) });
  if (error) voltar(volta, erroDoAtendimento(error));
  redirect(destino(volta, { ok: para === "eu" ? "assumida" : para === "fila" ? "devolvida" : "atribuida" }));
}

export async function transferir(dados: FormData) {
  const conversa = daConversa(dados);
  const volta = `/atendimento/${conversa}`;
  const loja = dados.get("unidade");
  const motivo = texto(dados.get("motivo"));
  if (!ehUuid(loja)) voltar(volta, "loja_ativa");
  if (motivo.length < 3 || motivo.length > 200) voltar(volta, "motivo");
  const { supabase } = await obterSessao({ exigirLoja: true });
  const { error } = await supabase.rpc("atendimento_transferir", { p_conversa: conversa, p_unidade: loja, p_motivo: motivo });
  if (error) voltar(volta, erroDoAtendimento(error));
  redirect(destino(volta, { ok: "transferida" }));
}

export async function etiquetar(dados: FormData) {
  const conversa = daConversa(dados);
  const volta = `/atendimento/${conversa}`;
  const etiqueta = dados.get("etiqueta");
  if (!ehUuid(etiqueta)) voltar(volta, "etiqueta");
  const { supabase } = await obterSessao({ exigirLoja: true });
  const { error } = await supabase.rpc("atendimento_etiquetar", { p_conversa: conversa, p_etiqueta: etiqueta, p_ligar: dados.get("ligar") === "sim" });
  if (error) voltar(volta, erroDoAtendimento(error));
  redirect(destino(volta, { ok: "etiqueta" }));
}

export async function encerrar(dados: FormData) {
  const conversa = daConversa(dados);
  const { supabase } = await obterSessao({ exigirLoja: true });
  const { error } = await supabase.rpc("atendimento_encerrar", { p_conversa: conversa });
  if (error) voltar(`/atendimento/${conversa}`, erroDoAtendimento(error));
  redirect("/atendimento?ok=encerrada");
}

export async function vincularCliente(dados: FormData) {
  const conversa = daConversa(dados);
  const volta = `/atendimento/${conversa}`;
  const cliente = dados.get("cliente_id");
  if (!ehUuid(cliente)) voltar(volta, "cliente");
  const { supabase } = await obterSessao({ exigirLoja: true });
  const { error } = await supabase.rpc("atendimento_vincular_cliente", { p_conversa: conversa, p_cliente: cliente });
  if (error) voltar(volta, erroDoAtendimento(error));
  redirect(destino(volta, { ok: "cliente" }));
}

// A oportunidade no funil (ORA-WHATS-003): origem WhatsApp e, se o cliente veio por um anúncio, a campanha dele.
export async function registrarOportunidade(dados: FormData) {
  const conversa = daConversa(dados);
  const volta = `/atendimento/${conversa}`;
  const interesse = texto(dados.get("interesse"));
  if (interesse.length < 3 || interesse.length > 200) voltar(volta, "dados");
  const { supabase } = await obterSessao({ exigirLoja: true });
  const lida = await supabase.rpc("atendimento_conversa", { p_conversa: conversa });
  if (lida.error) voltar(volta, erroDoAtendimento(lida.error));
  const vista = lida.data as { cliente?: { id?: string } | null; campanha?: unknown } | null;
  const cliente = vista?.cliente?.id;
  if (!ehUuid(cliente)) voltar(volta, "cliente");
  const campanha = campanhaDoAnuncio(vista?.campanha);
  const corpo = { origem: "whatsapp", interesse, ...(campanha ? { campanha } : {}) };
  const { data, error } = await supabase.rpc("oportunidade_registrar", { p_cliente: cliente, p_dados: corpo as unknown as Json, p_chave: chaveDe(dados) });
  if (error) voltar(volta, "dados");
  const id = (data as { id?: string } | null)?.id;
  redirect(id && ehUuid(id) ? `/crm/${id}?ok=registrada` : destino(volta, { ok: "oportunidade" }));
}

// --- Os ajustes (a gerência lê; o Dono muda os da rede) ---

export async function ajustar(dados: FormData) {
  const acao = dados.get("acao");
  const corpo: Record<string, unknown> | null = acao === "ligar" ? (/^[0-9]{5,30}$/.test(texto(dados.get("numero"))) ? { numero: texto(dados.get("numero")) } : null)
    : acao === "desligar" ? { numero: null }
      : ajustesDoFormulario(dados);
  if (!corpo || Object.keys(corpo).length === 0) voltar("/atendimento/ajustes", acao === "ligar" ? "numero" : "ajustes");
  const { supabase } = await obterSessao({ exigirLoja: true });
  const { error } = await supabase.rpc("atendimento_ajustar", { p_dados: corpo as unknown as Json });
  if (error) voltar("/atendimento/ajustes", erroDoAtendimento(error));
  redirect(`/atendimento/ajustes?ok=${acao === "ligar" ? "ligado" : acao === "desligar" ? "desligado" : "ajustado"}`);
}

export async function definirFinalidade(dados: FormData) {
  const modelo = dados.get("modelo");
  const finalidade = dados.get("finalidade");
  if (!ehUuid(modelo) || (finalidade !== "" && !ehFinalidadeDoModelo(finalidade))) voltar("/atendimento/ajustes", "dados");
  const { supabase } = await obterSessao({ exigirLoja: true });
  const { error } = await supabase.rpc("atendimento_modelo_finalidade", { p_modelo: modelo, p_finalidade: nulo(finalidade === "" ? null : finalidade) });
  if (error) voltar("/atendimento/ajustes", erroDoAtendimento(error));
  redirect("/atendimento/ajustes?ok=modelo");
}

export async function salvarEtiqueta(dados: FormData) {
  const etiqueta = dados.get("etiqueta");
  const nome = texto(dados.get("nome"));
  const cor = dados.get("cor");
  if ((etiqueta !== "" && !ehUuid(etiqueta)) || nome.length < 2 || nome.length > 30 || !ehCor(cor)) voltar("/atendimento/ajustes", "etiqueta");
  const { supabase } = await obterSessao({ exigirLoja: true });
  const { error } = await supabase.rpc("atendimento_etiqueta_salvar", {
    p_etiqueta: nulo(etiqueta === "" ? null : etiqueta), p_nome: nome, p_cor: cor, p_ativa: dados.get("ativa") !== "nao",
  });
  if (error) voltar("/atendimento/ajustes", erroDoAtendimento(error));
  redirect("/atendimento/ajustes?ok=etiqueta");
}

export async function salvarResposta(dados: FormData) {
  const resposta = dados.get("resposta");
  const atalho = texto(dados.get("atalho")).toLowerCase();
  const conteudo = typeof dados.get("texto") === "string" ? (dados.get("texto") as string).replace(/\r\n/g, "\n").trim() : "";
  if ((resposta !== "" && !ehUuid(resposta)) || !/^[a-z0-9_-]{2,20}$/.test(atalho) || conteudo.length < 2 || conteudo.length > 1000) {
    voltar("/atendimento/ajustes", "resposta_rapida");
  }
  const { supabase } = await obterSessao({ exigirLoja: true });
  const { error } = await supabase.rpc("atendimento_resposta_salvar", {
    p_resposta: nulo(resposta === "" ? null : resposta), p_atalho: atalho, p_texto: conteudo, p_rede: dados.get("rede") === "sim", p_ativa: dados.get("ativa") !== "nao",
  });
  if (error) voltar("/atendimento/ajustes", erroDoAtendimento(error));
  redirect("/atendimento/ajustes?ok=resposta");
}

export async function responderRede(dados:FormData) {
  const conversa=daConversa(dados);
  const unidade=dados.get("unidade");
  const volta=destino("/atendimento",{ver:"rede",conversa});
  const mensagem=textoDaResposta(dados);
  if(!ehUuid(unidade)||!mensagem) voltar(volta,"resposta");
  const {supabase}=await obterSessao({exigirLoja:true});
  const {error}=await supabase.rpc("atendimento_responder_rede",{p_unidade:unidade,p_conversa:conversa,p_texto:mensagem,p_chave:chaveDe(dados)});
  if(error) voltar(volta,erroDoAtendimento(error));
  redirect(destino(volta,{ok:"respondida"}));
}
