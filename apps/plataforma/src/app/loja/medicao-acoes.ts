"use server";

import { randomInt, randomUUID } from "node:crypto";

import { cookies } from "next/headers";

import {
  COOKIE_DA_MEDICAO, COOKIE_DA_SESSAO, COOKIE_DO_CLIQUE, destinosLigados, escreverNao, escreverSim, lerDecisao, OPCOES_DO_COOKIE_DA_MEDICAO,
  VERSAO_DA_MEDICAO,
} from "../../lib/loja/medicao";
import { registrarNaMedicao } from "../../lib/loja/medicao-no-servidor";
import { ehUuidDaVitrine, organizacaoDaLoja } from "../../lib/loja/vitrine";
import { clienteSupabaseServidor } from "../../lib/supabase/servidor";

// A decisão do visitante sobre a medição dos anúncios (INTEG-MG; ORA-META-005; ADR-026). O sim só vale depois de gravado
// no banco (public.loja_medicao_consentir): sem o registro, nenhum identificador é criado. O não grava a retirada no
// banco (quando havia sim) e apaga os cookies da medição; o cookie do não só lembra a escolha.
export async function decidirMedicao(dados: FormData): Promise<void> {
  const escolha = dados.get("decisao");
  if (escolha !== "sim" && escolha !== "nao") return;
  const pote = await cookies();
  const atual = lerDecisao(pote.get(COOKIE_DA_MEDICAO)?.value);
  const organizacao = organizacaoDaLoja();
  const supabase = organizacao ? await clienteSupabaseServidor() : null;
  const opcoes = { ...OPCOES_DO_COOKIE_DA_MEDICAO, secure: process.env.NODE_ENV === "production" };
  if (escolha === "sim") {
    if (atual?.situacao === "sim" || !organizacao || !supabase || destinosLigados().length === 0) return;
    const visitante = randomUUID();
    const { error } = await supabase.rpc("loja_medicao_consentir", { p_organizacao: organizacao, p_visitante: visitante, p_concedido: true, p_versao: VERSAO_DA_MEDICAO });
    if (error) {
      console.error("loja: falha ao gravar o sim da medição", { codigo: error.code ?? null });
      return;
    }
    pote.set(COOKIE_DA_MEDICAO, escreverSim(visitante, Date.now(), randomInt(1, 2_147_483_647)), opcoes);
    return;
  }
  if (atual?.situacao === "sim" && organizacao && supabase) {
    const { error } = await supabase.rpc("loja_medicao_consentir", { p_organizacao: organizacao, p_visitante: atual.visitante, p_concedido: false, p_versao: VERSAO_DA_MEDICAO });
    if (error) console.error("loja: falha ao gravar a retirada da medição", { codigo: error.code ?? null });
  }
  pote.set(COOKIE_DA_MEDICAO, escreverNao(), opcoes);
  pote.delete({ name: COOKIE_DO_CLIQUE, path: "/loja" });
  pote.delete({ name: COOKIE_DA_SESSAO, path: "/loja" });
}

/** A visita ao produto, mandada pela página do produto depois de aberta (só aparece para quem disse sim). */
export async function medirVisita(produto: string): Promise<void> {
  if (!ehUuidDaVitrine(produto)) return;
  await registrarNaMedicao({ tipo: "visita_produto", produto });
}
