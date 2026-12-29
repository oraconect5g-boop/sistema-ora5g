// "Esqueci minha senha" com o cliente do Supabase SIMULADO (nenhuma rede, nenhum e-mail). O pedido sai sem PKCE, para o link
// abrir em qualquer aparelho; a resposta na tela é a mesma com ou sem falha, e o log não leva o e-mail.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const cenario = vi.hoisted(() => ({
  configuracao: null as { url: string; chavePublica: string } | null,
  erro: null as { code?: string; status?: number } | null,
  criados: [] as unknown[][],
  pedidos: [] as unknown[][],
}));

vi.mock("next/navigation", () => ({ redirect: (destino: string) => { throw new Error(`redirecionou para ${destino}`); } }));
vi.mock("../../../lib/supabase/configuracao", () => ({ configuracaoSupabase: () => cenario.configuracao }));
vi.mock("@supabase/supabase-js", () => ({
  createClient: (...argumentos: unknown[]) => {
    cenario.criados.push(argumentos);
    return { auth: { resetPasswordForEmail: async (...pedido: unknown[]) => { cenario.pedidos.push(pedido); return { data: null, error: cenario.erro }; } } };
  },
}));

import { pedirLinkDeSenha } from "./acoes";

const EMAIL = "vendedor@teste.invalid";
const pedir = async (email: string) => {
  const f = new FormData();
  f.set("email", email);
  try { await pedirLinkDeSenha(f); } catch (e) { return (e as Error).message.replace("redirecionou para ", ""); }
  return null;
};

beforeEach(() => {
  Object.assign(cenario, { configuracao: { url: "https://banco-de-teste.invalid", chavePublica: "sb_publishable_chave-de-teste" }, erro: null, criados: [], pedidos: [] });
  vi.stubEnv("NEXT_PUBLIC_APP_URL", "https://loja.invalid/");
});
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });

describe("recuperar a senha: o link abre em qualquer aparelho", () => {
  it("pede sem PKCE e sem guardar sessão, com a volta em /auth/confirmar", async () => {
    expect(await pedir(`  ${EMAIL.toUpperCase()} `)).toBe("/entrar/recuperar?enviado=1");
    expect(cenario.criados[0]?.[2]).toEqual({ auth: { flowType: "implicit", persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } });
    expect(cenario.pedidos).toEqual([[EMAIL, { redirectTo: "https://loja.invalid/auth/confirmar" }]]);
  });

  it("a falha do envio dá a mesma resposta na tela e deixa só o código no log", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    cenario.erro = { code: "over_email_send_rate_limit", status: 429 };
    expect(await pedir(EMAIL)).toBe("/entrar/recuperar?enviado=1");
    expect(log.mock.calls.flat().join(" ")).toContain("over_email_send_rate_limit");
    expect(log.mock.calls.flat().join(" ")).not.toContain(EMAIL);
  });

  it("e-mail inválido e falta de configuração não chegam ao Supabase", async () => {
    expect(await pedir("sem-arroba")).toBe("/entrar/recuperar?erro=email");
    cenario.configuracao = null;
    expect(await pedir(EMAIL)).toBe("/entrar?erro=configuracao");
    expect(cenario.pedidos).toEqual([]);
  });
});
