"use server";

import { redirect } from "next/navigation";

import { permite } from "../../../lib/acesso/molde";
import { ehUuid } from "../../../lib/acesso/regras";
import { obterSessao } from "../../../lib/acesso/sessao";

export async function encaminharAvaria(dados: FormData) {
  const sessao = await obterSessao({ exigirLoja: true });
  const reserva = dados.get("reserva");
  const motivo = String(dados.get("motivo") ?? "").trim();
  if (!permite(sessao, "venda.cancelar") || !permite(sessao, "estoque.transferir") || !permite(sessao, "estoque.consultar")
    || !ehUuid(reserva) || dados.get("loja") !== sessao.situacao.unidade_id
    || motivo.length < 3 || motivo.length > 450 || dados.get("confirmacao") !== "sim") {
    redirect("/estoque/avarias?erro=dados");
  }
  const { data, error } = await sessao.supabase.rpc("avaria_encaminhar", { p_reserva: reserva, p_motivo: motivo });
  if (error?.code === "OR080") redirect("/estoque/avarias?erro=destino");
  if (error || !ehUuid(data)) redirect("/estoque/avarias?erro=conferir");
  redirect("/transferencias?ok=avaria");
}
