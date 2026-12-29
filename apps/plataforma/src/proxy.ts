import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";

import { ehDaDemo, portaoDaDemo } from "./lib/acesso/portao-da-demo";
import { cliqueDoLink, COOKIE_DO_CLIQUE, destinosLigados, OPCOES_DOS_COOKIES_DA_SESSAO } from "./lib/loja/medicao";
import { COOKIE_DA_ORIGEM, escreverOrigem, OPCOES_DO_COOKIE_DA_ORIGEM, origemDaVisita } from "./lib/loja/origem";
import { configuracaoSupabase } from "./lib/supabase/configuracao";
import { medidorDeTempos, rotuloDoPedido } from "./lib/supabase/tempos";

export async function proxy(requisicao: NextRequest) {
  // A demonstração (fictícia, auxiliar) passa pelo portão antes de tudo, com falha fechada (lib/acesso/portao-da-demo.ts).
  if (ehDaDemo(requisicao.nextUrl.pathname)) return portaDaDemo(requisicao);
  // MKT-a: a loja online é pública e não tem sessão; nela o proxy só guarda de onde o visitante chegou.
  if (ehDaLojaOnline(requisicao.nextUrl.pathname)) return guardarOrigemDaVisita(requisicao);
  return renovarSessao(requisicao);
}

const ehDaLojaOnline = (caminho: string) => caminho === "/loja" || caminho.startsWith("/loja/");

// MKT-a (ORA-ONLINE-003 e ORA-META-002): o visitante que entra na loja online por um link de campanha (utm_*) ou vindo
// de outro site leva isso para a reserva, num cookie da sessão do navegador, só da loja online. A navegação dentro do
// próprio site não muda o que já estava guardado. Nada aqui identifica a pessoa, e nada vai para log.
function guardarOrigemDaVisita(requisicao: NextRequest) {
  const resposta = NextResponse.next();
  const cabecalhos = requisicao.headers;
  const visita = origemDaVisita(requisicao.nextUrl.searchParams, cabecalhos.get("referer"),
    [cabecalhos.get("x-forwarded-host"), cabecalhos.get("host"), requisicao.nextUrl.host]);
  const seguro = (cabecalhos.get("x-forwarded-proto") ?? requisicao.nextUrl.protocol.replace(":", "")) === "https";
  if (visita) resposta.cookies.set(COOKIE_DA_ORIGEM, escreverOrigem(visita), { ...OPCOES_DO_COOKIE_DA_ORIGEM, secure: seguro });
  // INTEG-MG: o fbclid do link do anúncio da Meta fica só durante a sessão do navegador e só com a medição da Meta
  // configurada; ele só sai (como fbc) num evento de quem disse sim à medição (lib/loja/medicao.ts).
  const fbclid = requisicao.nextUrl.searchParams.get("fbclid");
  const clique = destinosLigados().includes("meta") ? cliqueDoLink(fbclid, Date.now()) : null;
  const guardado = requisicao.cookies.get(COOKIE_DO_CLIQUE)?.value;
  const cliqueNovo = clique !== null && guardado?.slice(guardado.indexOf(".") + 1) !== fbclid;
  if (cliqueNovo) resposta.cookies.set(COOKIE_DO_CLIQUE, clique, { ...OPCOES_DOS_COOKIES_DA_SESSAO, secure: seguro });
  // A resposta que grava cookie não pode ir para um cache compartilhado.
  if (visita || cliqueNovo) resposta.headers.set("Cache-Control", "private, no-store");
  return resposta;
}

const naoEncontrada = () => new NextResponse(null, { status: 404, headers: { "Cache-Control": "private, no-store" } });

async function portaDaDemo(requisicao: NextRequest) {
  const portao = portaoDaDemo();
  if (portao.tipo === "fechada") return naoEncontrada();
  if (portao.tipo === "livre") return NextResponse.next();
  return renovarSessao(requisicao, portao.usuario);
}

// REV-009: renova a sessão do Supabase ANTES de renderizar as páginas com login.
// Em componente de servidor os cookies são só leitura; aqui a renovação é gravada na resposta,
// junto com os cabeçalhos que impedem cache de resposta com sessão (exigência do @supabase/ssr).
// Com demoUsuario (o portão da demo), só passa a sessão dessa pessoa: sem sessão vai para /entrar (caminho relativo, como
// os demais redirecionamentos atrás do proxy do Apache); outra pessoa, erro na conferência ou sem configuração, 404.
async function renovarSessao(requisicao: NextRequest, demoUsuario?: string) {
  const configuracao = configuracaoSupabase();
  if (!configuracao) return demoUsuario ? naoEncontrada() : NextResponse.next();

  // Log de tempos (ORA_MEDIR_TEMPOS=1; desligado, é null e nada muda): uma linha diz qual pedido chegou, e a conferência
  // do token só aparece embaixo dela quando precisou ir ao Auth (token sem chave assimétrica, ou renovação).
  const tempos = medidorDeTempos("p", () => rotuloDoPedido(requisicao.method, requisicao.nextUrl.pathname, requisicao.headers));
  let resposta = NextResponse.next({ request: requisicao });
  const supabase = createServerClient(configuracao.url, configuracao.chavePublica, {
    ...(tempos ? { global: { fetch: tempos.fetch } } : {}),
    cookies: {
      getAll: () => requisicao.cookies.getAll(),
      setAll: (lista, cabecalhos) => {
        for (const { name, value } of lista) requisicao.cookies.set(name, value);
        resposta = NextResponse.next({ request: requisicao });
        for (const { name, value, options } of lista) resposta.cookies.set(name, value, options);
        for (const [nome, valor] of Object.entries(cabecalhos)) resposta.headers.set(nome, valor);
      },
    },
  });

  // Valida o token (e o renova se preciso) antes de qualquer resposta ser gerada.
  const { data, error } = await supabase.auth.getClaims();
  if (demoUsuario) {
    if (error) return naoEncontrada();
    if (!data) return new NextResponse(null, { status: 307, headers: { Location: "/entrar", "Cache-Control": "private, no-store" } });
    if (data.claims.role !== "authenticated" || data.claims.sub !== demoUsuario) return naoEncontrada();
  }
  resposta.headers.set("Cache-Control", "private, no-store");
  return resposta;
}

export const config = { matcher: ["/demo", "/demo/:path*", "/conta/:path*", "/entrar/codigo", "/api/marketplaces/:path*", "/inicio", "/api/pendencias", "/escolher-loja", "/equipe/:path*", "/catalogo/:path*", "/vender/:path*", "/vendas/:path*", "/reservas-do-site/:path*", "/locacoes/:path*", "/mdm/:path*", "/caixa/:path*", "/aprovacoes/:path*", "/estoque/:path*", "/transferencias/:path*", "/connect/:path*", "/notas/:path*", "/auditoria/:path*", "/financeiro/:path*", "/relatorios/:path*", "/metas/:path*", "/lojas/:path*", "/produtos/:path*", "/clientes/:path*", "/crm/:path*", "/atendimento/:path*", "/pagamentos/:path*", "/contas-a-pagar/:path*", "/resultado/:path*", "/previsao/:path*", "/assistencia/:path*", "/operacao", "/entregas", "/integracoes/:path*", "/ia/:path*", "/loja", "/loja/:path*"] };
