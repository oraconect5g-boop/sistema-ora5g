// Conectar a conta do vendedor (lote MKTPL-b, 03/12/2026; ORA-MKTPL-001; ADR-028): o botão da tela das contas manda aqui
// (POST, da mesma origem). O site cria o state e o par do PKCE, o banco guarda a impressão do state e o verificador
// (só o dono, pela sessão), e a pessoa vai ao canal autorizar. Sem o canal ligado, volta com "aguardando chave".
import { canalDoCaminho, linkDeAutorizacao, NOME_NO_CAMINHO, novoPedidoDeConexao } from "@ora5g/dominio/marketplaces";
import { NextResponse, type NextRequest } from "next/server";

import { redirecionar } from "../../../../../lib/acesso/redirecionar";
import { obterSessao } from "../../../../../lib/acesso/sessao";
import { erroDasContas, lerDoAmbiente, PAGINA_DAS_CONTAS } from "../../../../../lib/marketplaces/pela-api";

export const dynamic = "force-dynamic";

const voltar = (parametros: Record<string, string>) => redirecionar(`${PAGINA_DAS_CONTAS}?${new URLSearchParams(parametros)}`);

export async function POST(requisicao: NextRequest, { params }: { params: Promise<{ canal: string }> }) {
  const origem = requisicao.headers.get("origin");
  const host = requisicao.headers.get("x-forwarded-host") ?? requisicao.headers.get("host");
  if (origem && host && new URL(origem).host !== host) return new Response("Origem não permitida", { status: 403 });
  const canal = canalDoCaminho((await params).canal);
  if (!canal) return new Response("Não encontrado", { status: 404 });

  const { supabase, molde } = await obterSessao({ exigirLoja: true });
  if (!molde.permissoes.has("resultado.ver")) return voltar({ erro: "permissao" });
  const pedido = novoPedidoDeConexao();
  const link = linkDeAutorizacao(canal, lerDoAmbiente, pedido);
  if (!link) return voltar({ erro: "aguardando_chave", canal: NOME_NO_CAMINHO[canal] });
  const { error } = await supabase.rpc("marketplace_autorizacao_iniciar", {
    p_canal: canal, p_impressao: pedido.impressaoDoEstado, p_verificador: link.verificador as string,
  });
  if (error) return voltar({ erro: erroDasContas(error) });
  // O endereço do canal é de fora (não passa pelo redirecionar, que só aceita caminho do próprio site).
  return new NextResponse(null, { status: 303, headers: { Location: link.link, "Cache-Control": "private, no-store" } });
}
