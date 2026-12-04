import { randomUUID } from "node:crypto";

import { cookies, headers } from "next/headers";

import { clienteSupabaseServidor } from "../supabase/servidor";
import type { Json } from "../supabase/tipos-banco";
import {
  COOKIE_DA_MEDICAO, COOKIE_DA_SESSAO, COOKIE_DO_CLIQUE, destinosLigados, enderecoDoSite, eventoParaOBanco, fbcDoClique, lerDecisao, lerSessao,
  type EventoDoSite,
} from "./medicao";
import { enderecoDeQuemPede } from "./reserva";
import { organizacaoDaLoja } from "./vitrine";

// A sessão do Google Analytics termina depois de 30 minutos sem nada: o cookie da sessão vence junto e é renovado a cada
// evento.
const MEIA_HORA = 1_800;

/**
 * Registra um evento do site na medição dos anúncios (INTEG-MG): só com o sim do visitante, a medição configurada e o
 * endereço https do site. Nunca derruba a ação de quem chamou (o carrinho e o pedido seguem); nada do evento vai para log.
 */
export async function registrarNaMedicao(evento: EventoDoSite): Promise<boolean> {
  try {
    const pote = await cookies();
    const decisao = lerDecisao(pote.get(COOKIE_DA_MEDICAO)?.value);
    const destinos = destinosLigados();
    const site = enderecoDoSite();
    const organizacao = organizacaoDaLoja();
    if (decisao?.situacao !== "sim" || destinos.length === 0 || !site || !organizacao) return false;
    const sessao = lerSessao(pote.get(COOKIE_DA_SESSAO)?.value) ?? Math.floor(Date.now() / 1000);
    pote.set(COOKIE_DA_SESSAO, String(sessao), { httpOnly: true, sameSite: "lax", path: "/loja", maxAge: MEIA_HORA, secure: process.env.NODE_ENV === "production" });
    const cabecalhos = await headers();
    const ip = enderecoDeQuemPede(cabecalhos);
    const supabase = await clienteSupabaseServidor();
    if (!supabase) return false;
    const { data, error } = await supabase.rpc("loja_medicao_registrar", {
      p_organizacao: organizacao, p_visitante: decisao.visitante,
      p_evento: eventoParaOBanco(evento, {
        id: randomUUID(), site, destinos, ip: ip === "desconhecido" ? null : ip, navegador: cabecalhos.get("user-agent"),
        fbp: decisao.fbp, fbc: fbcDoClique(pote.get(COOKIE_DO_CLIQUE)?.value), sessao,
      }) as Json,
    });
    if (error) {
      console.error("loja: falha ao registrar a medição", { codigo: error.code ?? null });
      return false;
    }
    return data === true;
  } catch {
    return false;
  }
}
