"use server";

import { createClient } from "@supabase/supabase-js";
import { redirect } from "next/navigation";

import { configuracaoSupabase } from "../../../lib/supabase/configuracao";

// "Esqueci minha senha": o Supabase manda o link. O pedido sai SEM PKCE: com ele, o link só abria no navegador que fez o
// pedido, e quem pedia no computador e abria o e-mail no celular caía em "O link venceu ou já foi usado" (27/12, o vendedor
// da Santa Cândida). Sem PKCE, a sessão volta no fragmento, como no convite, e o LinkDoEmail (TEC-link) termina a entrada em
// qualquer aparelho. O cliente é só deste pedido: não lê nem grava sessão ou cookie.
// A resposta é sempre a mesma, exista ou não o e-mail (ADR-002 §2.6); a falha do envio fica só no log, sem o e-mail.
export async function pedirLinkDeSenha(dados: FormData) {
  const email = String(dados.get("email") ?? "").trim().toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) redirect("/entrar/recuperar?erro=email");
  const configuracao = configuracaoSupabase();
  if (!configuracao) redirect("/entrar?erro=configuracao");
  const supabase = createClient(configuracao.url, configuracao.chavePublica, {
    auth: { flowType: "implicit", persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
  const endereco = process.env.NEXT_PUBLIC_APP_URL?.replace(/\/+$/, "");
  const { error } = await supabase.auth.resetPasswordForEmail(email, endereco ? { redirectTo: `${endereco}/auth/confirmar` } : undefined);
  if (error) console.error(`Recuperação de senha: o Supabase recusou o envio (${error.code ?? error.status ?? "sem código"})`);
  redirect("/entrar/recuperar?enviado=1");
}
