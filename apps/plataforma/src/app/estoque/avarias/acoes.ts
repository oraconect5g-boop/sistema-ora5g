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

/** A baixa não reembolsa, não toca caixa e só o Dono pode autorizá-la. O banco reconfirma a custódia. */
export async function baixarAvaria(dados: FormData) {
  const sessao = await obterSessao({ exigirLoja: true });
  const reserva = dados.get("reserva");
  const motivo = String(dados.get("motivo") ?? "").trim();
  // O molde não expõe organizacao_id; a permissão é da loja atual e o SQL confirma Dono na organização dela.
  if (!sessao.molde.vinculos.some((v) => v.papel === "dono" && v.escopo === "organizacao")
    || !permite(sessao, "estoque.ajustar") || !permite(sessao, "custo.ver") || !permite(sessao, "estoque.consultar")
    || !ehUuid(reserva) || dados.get("loja") !== sessao.situacao.unidade_id
    || motivo.length < 3 || motivo.length > 450 || dados.get("confirmacao") !== "sim") {
    redirect("/estoque/avarias?erro=dados");
  }
  const { data, error } = await sessao.supabase.rpc("avaria_baixar", { p_reserva: reserva, p_motivo: motivo });
  if (error?.code === "22023") redirect("/estoque/avarias?erro=origem-custo");
  if (error || typeof data !== "number" || !Number.isSafeInteger(data) || data <= 0) redirect("/estoque/avarias?erro=baixa");
  redirect("/estoque/avarias?ok=baixa");
}
