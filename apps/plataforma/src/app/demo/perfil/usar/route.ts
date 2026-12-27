import { NextResponse, type NextRequest } from "next/server";

import { portaoDaDemo } from "../../../../lib/acesso/portao-da-demo";

import { COOKIE_LOJA, COOKIE_PERFIL, ehPerfil } from "../../../../demo/perfis";

// Troca o perfil da DEMONSTRAÇÃO (cookie sem valor sensível) e volta ao início.
// A loja escolhida antes é esquecida: cada perfil começa na sua loja padrão.
// Redireciona com caminho relativo: atrás do proxy do Apache o host interno é 127.0.0.1.
export function GET(requisicao: NextRequest) {
  // O proxy já filtra (portão da demo); aqui de novo, para a rota nunca gravar cookie com a demo fechada.
  if (portaoDaDemo().tipo === "fechada") return new NextResponse(null, { status: 404, headers: { "Cache-Control": "private, no-store" } });
  const perfil = requisicao.nextUrl.searchParams.get("p");
  const resposta = new NextResponse(null, { status: 303, headers: { Location: "/demo" } });
  if (ehPerfil(perfil)) {
    resposta.cookies.set(COOKIE_PERFIL, perfil, { httpOnly: true, sameSite: "lax", path: "/", maxAge: 60 * 60 * 12 });
    resposta.cookies.delete(COOKIE_LOJA);
  }
  return resposta;
}
