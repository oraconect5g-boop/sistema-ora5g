"use server";

import { redirect } from "next/navigation";
import { ehUuid } from "../../lib/acesso/regras";
import { obterSessao } from "../../lib/acesso/sessao";
import { lerEntrada } from "../../lib/equipe/entrada";

export async function registrarEntradaOperacional(dados: FormData) {
  const unidade = dados.get("unidade_esperada");
  if (!ehUuid(unidade) || dados.getAll("unidade_esperada").length !== 1) redirect("/inicio?entrada=recusada");
  const { supabase, situacao } = await obterSessao({ exigirLoja: true });
  if (situacao.unidade_id !== unidade) redirect("/inicio?entrada=recusada");
  const resposta = await supabase.rpc("entrada_operacional_registrar", { p_unidade_esperada: unidade });
  if (resposta.error || !lerEntrada(resposta.data)) redirect("/inicio?entrada=recusada");
  redirect("/inicio");
}
