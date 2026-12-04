"use server";

import { headers } from "next/headers";

import { lerArrependimento, type Arrependimento } from "../../../lib/loja/arrependimento";
import { codigoDoPedido } from "../../../lib/loja/carrinho";
import { criarLimitador, enderecoDeQuemPede, whatsappDoFormulario } from "../../../lib/loja/reserva";
import { organizacaoDaLoja } from "../../../lib/loja/vitrine";
import { clienteSupabaseServidor } from "../../../lib/supabase/servidor";

// A desistência do pedido pago pelo site (ORA-ONLINE-005; ADR-032): o direito de arrependimento do art. 49 do Código de
// Defesa do Consumidor, pedido pelo mesmo canal da compra (o Decreto 7.962/2013, art. 5º, § 1º): a página do pedido, com
// o mesmo par do "Meu pedido" (o código e o WhatsApp), sem conta e sem motivo. O banco confere tudo de novo e trava o
// pedido: dois cliques ou duas abas dão uma desistência só. Nada do que a pessoa digitou vai para log.

export type ErroDaDesistencia = "dados" | "confirmar" | "limite" | "nao_achado" | "indisponivel" | "falha";
export type EstadoDaDesistencia =
  | { situacao: "inicio" }
  // O erro guarda o que a tela já mostrava (a desistência lida antes), para a pessoa tentar de novo sem perder nada.
  | { situacao: "erro"; erro: ErroDaDesistencia; arrependimento: Arrependimento | null }
  // "pedida": esta resposta é a do pedido de desistência (a confirmação na hora, com o protocolo: art. 5º, § 4º).
  | { situacao: "pronto"; arrependimento: Arrependimento; pedida: boolean };

// Ver e desistir: um limite à parte do "Meu pedido" (a tela pede a situação sozinha ao abrir o pedido pago pelo site).
const limitarDesistencias = criarLimitador(30);

/** "ver": a situação (public.loja_arrependimento_consultar); "desistir": o pedido (public.loja_arrependimento_pedir). */
export async function acaoDaDesistencia(anterior: EstadoDaDesistencia, dados: FormData): Promise<EstadoDaDesistencia> {
  const comErro = (erro: ErroDaDesistencia): EstadoDaDesistencia => ({ situacao: "erro", erro, arrependimento: anterior.situacao === "inicio" ? null : anterior.arrependimento });
  const codigo = codigoDoPedido(dados.get("codigo"));
  const whatsapp = whatsappDoFormulario(dados.get("whatsapp"));
  const acao = dados.get("acao");
  if (!codigo || !whatsapp || (acao !== "ver" && acao !== "desistir")) return comErro("dados");
  if (acao === "desistir" && dados.get("confirmo") !== "sim") return comErro("confirmar");
  const organizacao = organizacaoDaLoja();
  const supabase = organizacao ? await clienteSupabaseServidor() : null;
  if (!organizacao || !supabase) return comErro("falha");
  if (!limitarDesistencias(enderecoDeQuemPede(await headers()))) return comErro("limite");
  const argumentos = { p_organizacao: organizacao, p_codigo: codigo, p_whatsapp: whatsapp };
  const { data, error } = acao === "desistir"
    ? await supabase.rpc("loja_arrependimento_pedir", argumentos)
    : await supabase.rpc("loja_arrependimento_consultar", argumentos);
  if (error) {
    // Banco ainda sem a migration da devolução pelo site: a tela não oferece o que o banco não tem.
    if (error.code === "PGRST202") return comErro("indisponivel");
    console.error("loja: falha na desistência pelo site", { codigo: error.code ?? null });
    return comErro("falha");
  }
  if (data === null) return comErro("nao_achado");
  const arrependimento = lerArrependimento(data);
  if (!arrependimento) {
    console.error("loja: desistência pelo site em forma estranha");
    return comErro("falha");
  }
  return { situacao: "pronto", arrependimento, pedida: acao === "desistir" };
}
