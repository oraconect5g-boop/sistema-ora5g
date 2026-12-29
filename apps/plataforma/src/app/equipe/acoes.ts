"use server";

import { redirect } from "next/navigation";

import { ehPapel, ehUuid, erroDaMudancaDeLoja, erroDoBanco, erroDoEncerramento, lojasDoTecnico, motivoValido, type Papel, validarConvite } from "../../lib/acesso/regras";
import { enderecoDaConfirmacao, precisaConfirmar } from "../../lib/acesso/confirmacao";
import { obterSessao } from "../../lib/acesso/sessao";
import type { ClienteSupabase } from "../../lib/supabase/servidor";

// Cada ação chama UMA função do banco como a pessoa logada (sem chave secreta, ADR-002 §2.5).
// O banco confere permissão, hierarquia e motivo, e grava a auditoria na mesma transação.
type Resultado = { error: { code?: string } | null };
type Tradutor = (erro: { code?: string } | null | undefined) => ReturnType<typeof erroDoBanco>;
async function concluir(chamada: PromiseLike<Resultado>, ok: string, acao?: Parameters<typeof erroDoBanco>[1] | Tradutor): Promise<never> {
  const { error } = await chamada;
  // ORG-006b: mexer na equipe pede a senha digitada há pouco (o banco recusa com OR033); confirmada, volta para cá.
  if (precisaConfirmar(error)) redirect(enderecoDaConfirmacao("/equipe"));
  redirect(error ? `/equipe?erro=${(typeof acao === "function" ? acao(error) : erroDoBanco(error, acao))}` : `/equipe?ok=${ok}`);
}

// DEC-U47: com a função técnico, o tipo das lojas escolhidas decide antes do banco (o RLS deixa o dono e o administrador
// lerem as lojas da rede). A recusa sai com o motivo certo, sem chamar a função do banco nem pedir a senha de novo.
async function conferirLojasDoTecnico(supabase: ClienteSupabase, papel: Papel, unidades: string[]) {
  if (papel !== "tecnico" || unidades.length === 0) return;
  const { data, error } = await supabase.from("unidades").select("id, tipo").in("id", unidades);
  const erro = error ? "falha" : lojasDoTecnico(papel, unidades, new Map(data.map((u) => [u.id, u.tipo])));
  if (erro) redirect(`/equipe?erro=${erro}`);
}

export async function convidar(dados: FormData) {
  const r = validarConvite({
    organizacao: dados.get("organizacao"), nome: dados.get("nome"), email: dados.get("email"),
    papel: dados.get("papel"), unidades: dados.getAll("unidades"), motivo: dados.get("motivo"),
  });
  if (!r.ok) redirect(`/equipe?erro=${r.erro}`);
  const { supabase } = await obterSessao({ exigirLoja: false });
  const d = r.dados;
  await conferirLojasDoTecnico(supabase, d.papel, d.unidades);
  await concluir(supabase.rpc("convidar_pessoa", {
    p_organizacao: d.organizacao, p_nome: d.nome, p_email: d.email, p_papel: d.papel, p_unidades: d.unidades, p_motivo: d.motivo,
  }), "convite", d.papel === "tecnico" ? "convite_de_tecnico" : undefined);
}

export async function vincular(dados: FormData) {
  const usuario = dados.get("usuario");
  const organizacao = dados.get("organizacao");
  const papel = dados.get("papel");
  const unidade = dados.get("unidade");
  const motivo = motivoValido(dados.get("motivo"));
  if (!ehUuid(usuario) || !ehUuid(organizacao) || !ehPapel(papel)) redirect("/equipe?erro=dados");
  if (!motivo) redirect("/equipe?erro=motivo");
  const { supabase } = await obterSessao({ exigirLoja: false });
  await conferirLojasDoTecnico(supabase, papel, ehUuid(unidade) ? [unidade] : []);
  await concluir(supabase.rpc("vincular_pessoa", {
    // Papel de rede inteira vai sem loja (null); o tipo gerado não marca o parâmetro como opcional.
    p_usuario: usuario, p_organizacao: organizacao, p_papel: papel, p_unidade: ehUuid(unidade) ? unidade : (null as unknown as string), p_motivo: motivo,
  }), "vinculo", "vinculo");
}

export async function encerrarVinculo(dados: FormData) {
  const vinculo = dados.get("vinculo");
  const motivo = motivoValido(dados.get("motivo"));
  if (!ehUuid(vinculo)) redirect("/equipe?erro=dados");
  if (!motivo) redirect("/equipe?erro=motivo");
  const { supabase } = await obterSessao({ exigirLoja: false });
  await concluir(supabase.rpc("encerrar_vinculo", { p_vinculo: vinculo, p_motivo: motivo }), "encerrado", erroDoEncerramento);
}

// T5e (ORA-ORG-002): o dono e o gerente mudam o vendedor de loja de uma vez (sai da loja de agora e entra na escolhida).
// O banco confere quem pode (o gerente, só o vendedor da loja do turno), o destino, o caixa aberto e grava a auditoria.
export async function moverVendedor(dados: FormData) {
  const vinculo = dados.get("vinculo");
  const unidade = dados.get("unidade");
  const motivo = motivoValido(dados.get("motivo"));
  if (!ehUuid(vinculo) || !ehUuid(unidade)) redirect("/equipe?erro=dados");
  if (!motivo) redirect("/equipe?erro=motivo");
  const { supabase } = await obterSessao({ exigirLoja: false });
  await concluir(supabase.rpc("equipe_mover_vendedor", { p_vinculo: vinculo, p_unidade_destino: unidade, p_motivo: motivo }), "movido", erroDaMudancaDeLoja);
}

export async function alterarSituacao(dados: FormData) {
  const usuario = dados.get("usuario");
  const situacao = dados.get("situacao");
  const motivo = motivoValido(dados.get("motivo"));
  if (!ehUuid(usuario) || (situacao !== "ativo" && situacao !== "bloqueado")) redirect("/equipe?erro=dados");
  if (!motivo) redirect("/equipe?erro=motivo");
  const { supabase } = await obterSessao({ exigirLoja: false });
  await concluir(supabase.rpc("alterar_situacao_pessoa", { p_usuario: usuario, p_situacao: situacao, p_motivo: motivo }), situacao === "bloqueado" ? "bloqueado" : "desbloqueado");
}

export async function cancelarConvite(dados: FormData) {
  const convite = dados.get("convite");
  const motivo = motivoValido(dados.get("motivo"));
  if (!ehUuid(convite)) redirect("/equipe?erro=dados");
  if (!motivo) redirect("/equipe?erro=motivo");
  const { supabase } = await obterSessao({ exigirLoja: false });
  await concluir(supabase.rpc("cancelar_convite", { p_convite: convite, p_motivo: motivo }), "cancelado");
}

export async function repetirConvite(dados: FormData) {
  const convite = dados.get("convite");
  if (!ehUuid(convite)) redirect("/equipe?erro=dados");
  const { supabase } = await obterSessao({ exigirLoja: false });
  await concluir(supabase.rpc("repetir_convite", { p_convite: convite }), "repetido");
}
