"use server";

import { randomUUID } from "node:crypto";

import { redirect } from "next/navigation";

import { ehUuid } from "../../lib/acesso/regras";
import { obterSessao } from "../../lib/acesso/sessao";
import { erroDoCrm, lerAtividade, type ErroDoCrm } from "../../lib/crm/regras";
import type { Json } from "../../lib/supabase/tipos-banco";

// Agenda e anotações continuam a usar as permissões e o histórico do banco.
const destino = (caminho: string, parametros: Record<string, string | null | undefined>) => {
  const busca = new URLSearchParams();
  for (const [k, v] of Object.entries(parametros)) if (v) busca.set(k, v);
  return `${caminho}${busca.size ? `?${busca}` : ""}`;
};
// Declarada como função para o TypeScript entender que nada roda depois dela.
function voltar(caminho: string, erro: ErroDoCrm): never {
  redirect(destino(caminho, { erro }));
}
const texto = (v: FormDataEntryValue | null) => (typeof v === "string" ? v.trim().replace(/\s+/g, " ") : "");
const chaveDe = (dados: FormData) => {
  const chave = dados.get("chave");
  return typeof chave === "string" && /^form:[0-9a-f-]{36}$/.test(chave) ? chave : `form:${randomUUID()}`;
};
// Volta para onde o formulário estava (funil, agenda ou a oportunidade), nunca para outro endereço.
const origemDe = (dados: FormData, oportunidade?: string) => {
  const voltarPara = dados.get("voltar");
  if (voltarPara === "agenda") return "/crm/agenda";
  if (voltarPara === "funil") return "/crm";
  return oportunidade && ehUuid(oportunidade) ? `/crm/${oportunidade}` : "/crm";
};

// Formulários abertos antes da pausa também recebem o aviso.
function informarPausa(dados: FormData): never {
  const id = dados.get("oportunidade");
  return voltar(origemDe(dados, ehUuid(id) ? id : undefined), "funil_pausado");
}

export async function registrarOportunidade(dados: FormData) {
  return informarPausa(dados);
}

export async function moverOportunidade(dados: FormData) {
  return informarPausa(dados);
}

export async function atribuirOportunidade(dados: FormData) {
  return informarPausa(dados);
}

export async function anotarOportunidade(dados: FormData) {
  const oportunidade = dados.get("oportunidade");
  const nota = texto(dados.get("nota"));
  if (!ehUuid(oportunidade)) voltar("/crm", "dados");
  if (nota.length < 3 || nota.length > 500) voltar(`/crm/${oportunidade}`, "nota");
  const { supabase } = await obterSessao({ exigirLoja: true });
  const { error } = await supabase.rpc("oportunidade_anotar", { p_oportunidade: oportunidade, p_texto: nota });
  if (error) voltar(`/crm/${oportunidade}`, erroDoCrm(error));
  redirect(`/crm/${oportunidade}?ok=anotada`);
}

export async function criarAtividade(dados: FormData) {
  const oportunidade = dados.get("oportunidade");
  const volta = origemDe(dados, ehUuid(oportunidade) ? oportunidade : undefined);
  const lido = lerAtividade(dados);
  if (!lido.ok) voltar(volta, lido.erro);
  const responsavel = dados.get("responsavel");
  const corpo = { ...lido.dados, ...(ehUuid(oportunidade) ? { oportunidade } : {}), ...(ehUuid(responsavel) ? { responsavel } : {}) };
  const { supabase } = await obterSessao({ exigirLoja: true });
  const { error } = await supabase.rpc("atividade_criar", { p_dados: corpo as unknown as Json, p_chave: chaveDe(dados) });
  if (error) voltar(volta, erroDoCrm(error));
  redirect(destino(volta, { ok: "agendada" }));
}

export async function encerrarAtividade(dados: FormData) {
  const atividade = dados.get("atividade");
  const oportunidade = dados.get("oportunidade");
  const volta = origemDe(dados, ehUuid(oportunidade) ? oportunidade : undefined);
  const decisao = dados.get("decisao");
  const resultado = texto(dados.get("resultado"));
  if (!ehUuid(atividade) || (decisao !== "feita" && decisao !== "cancelada")) voltar(volta, "dados");
  if (resultado.length < 3 || resultado.length > 300) voltar(volta, "resultado");
  const { supabase } = await obterSessao({ exigirLoja: true });
  const { error } = await supabase.rpc("atividade_encerrar", { p_atividade: atividade, p_feita: decisao === "feita", p_resultado: resultado });
  if (error) voltar(volta, erroDoCrm(error));
  redirect(destino(volta, { ok: decisao === "feita" ? "feita" : "cancelada" }));
}
