// A volta do canal depois da autorização (lote MKTPL-b, 03/12/2026; ORA-MKTPL-001; ADR-028). O endereço cadastrado no app
// do canal termina aqui (caminhoDoRetorno). O canal traz code e state (o Mercado Livre e o TikTok Shop, pela documentação
// oficial); recusada, vem sem code (o TikTok Shop manda code=null e error=auth_denied). O banco confere o state pela
// impressão, que é desta pessoa e ainda vale, e guarda o código até o worker trocar pelos tokens. Nada é trocado aqui.
import { canalDoCaminho, NOME_NO_CAMINHO } from "@ora5g/dominio/marketplaces";
import type { NextRequest } from "next/server";

import { redirecionar } from "../../../../../lib/acesso/redirecionar";
import { obterSessao } from "../../../../../lib/acesso/sessao";
import { erroDasContas, PAGINA_DAS_CONTAS } from "../../../../../lib/marketplaces/pela-api";

export const dynamic = "force-dynamic";

const voltar = (parametros: Record<string, string>) => redirecionar(`${PAGINA_DAS_CONTAS}?${new URLSearchParams(parametros)}`);

export async function GET(requisicao: NextRequest, { params }: { params: Promise<{ canal: string }> }) {
  const canal = canalDoCaminho((await params).canal);
  if (!canal || canal === "shopee") return new Response("Não encontrado", { status: 404 });
  const { supabase, molde } = await obterSessao({ exigirLoja: true });
  if (!molde.permissoes.has("resultado.ver")) return voltar({ erro: "permissao" });
  const busca = requisicao.nextUrl.searchParams;
  const codigo = busca.get("code") ?? "";
  const estado = busca.get("state") ?? "";
  if (busca.has("error") || !/^[!-~]{1,512}$/.test(codigo) || codigo === "null") return voltar({ erro: "negado", canal: NOME_NO_CAMINHO[canal] });
  const { data, error } = await supabase.rpc("marketplace_autorizacao_receber", { p_canal: canal, p_estado: (estado || null) as string, p_codigo: codigo });
  if (error) return voltar({ erro: erroDasContas(error) });
  const r = data as { situacao?: unknown; repetido?: unknown } | null;
  if (r?.situacao === "expirada") return voltar({ erro: "expirada" });
  return voltar({ ok: r?.repetido === true ? "repetida" : "recebida", canal: NOME_NO_CAMINHO[canal] });
}
