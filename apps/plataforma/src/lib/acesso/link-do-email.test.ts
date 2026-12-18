// TEC-link (ORA-ORG-006): o link do convite e da recuperação com a sessão no fragmento do endereço (o modelo de e-mail padrão
// do Supabase). Tudo SIMULADO: nenhuma rede, nenhuma credencial; os tokens são fictícios. O cliente do navegador de verdade
// (@supabase/ssr, sempre PKCE) recusa esse fragmento sozinho: está conferido no código da biblioteca, não aqui.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { abrirSessaoDoLink, DESTINO_DO_LINK, sessaoDoFragmento, tirarSessaoDoEndereco, type SessaoDoLink } from "./link-do-email";

const ACESSO = [Buffer.from(JSON.stringify({ alg: "HS256" })).toString("base64url"),
  Buffer.from(JSON.stringify({ sub: "usuario-ficticio" })).toString("base64url"), "assinatura-invalida-de-teste"].join(".");
const RENOVACAO = "renovacao-ficticia";
const fragmento = (campos: Record<string, string>) => `#${new URLSearchParams(campos)}`;
const DO_SUPABASE = { access_token: ACESSO, expires_at: "1765800000", expires_in: "3600", refresh_token: RENOVACAO, token_type: "bearer" };
const SESSAO: SessaoDoLink = { access_token: ACESSO, refresh_token: RENOVACAO };

const saidas = () => (["log", "info", "warn", "error", "debug"] as const).flatMap((m) => vi.mocked(console[m]).mock.calls);
beforeEach(() => {
  for (const m of ["log", "info", "warn", "error", "debug"] as const) vi.spyOn(console, m).mockImplementation(() => undefined);
});
afterEach(() => { vi.restoreAllMocks(); });

describe("a sessão no fragmento do endereço", () => {
  it("o convite e a recuperação, com os dois tokens, viram a sessão (só os dois tokens)", () => {
    expect(sessaoDoFragmento(fragmento({ ...DO_SUPABASE, type: "invite" }))).toEqual(SESSAO);
    expect(sessaoDoFragmento(fragmento({ ...DO_SUPABASE, type: "recovery" }))).toEqual(SESSAO);
  });

  it("outro tipo, o erro do Supabase, token faltando ou torto e endereço sem fragmento: nada", () => {
    for (const tipo of ["signup", "magiclink", "email_change", ""]) expect(sessaoDoFragmento(fragmento({ ...DO_SUPABASE, type: tipo }))).toBeNull();
    expect(sessaoDoFragmento("#error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid+or+has+expired")).toBeNull();
    expect(sessaoDoFragmento(fragmento({ ...DO_SUPABASE, type: "invite", access_token: "" }))).toBeNull();
    expect(sessaoDoFragmento(fragmento({ ...DO_SUPABASE, type: "invite", refresh_token: "" }))).toBeNull();
    expect(sessaoDoFragmento(fragmento({ ...DO_SUPABASE, type: "invite", access_token: "nao-e-token" }))).toBeNull();
    expect(sessaoDoFragmento(fragmento({ ...DO_SUPABASE, type: "invite", refresh_token: "com espaco" }))).toBeNull();
    expect(sessaoDoFragmento(`#${"x".repeat(17_000)}`)).toBeNull();
    expect(sessaoDoFragmento("")).toBeNull();
    expect(sessaoDoFragmento(`?${new URLSearchParams({ ...DO_SUPABASE, type: "invite" })}`)).toBeNull();
  });

  it("o fragmento sai do endereço antes de a sessão ser devolvida; o caminho e o ?erro=link ficam", () => {
    const ordem: string[] = [];
    const endereco = { pathname: "/entrar", search: "?erro=link", hash: fragmento({ ...DO_SUPABASE, type: "invite" }) };
    const sessao = tirarSessaoDoEndereco(endereco, (semFragmento) => ordem.push(semFragmento));
    expect(ordem).toEqual(["/entrar?erro=link"]);
    expect(sessao).toEqual(SESSAO);
  });

  it("sem o link do convite ou da recuperação, o endereço fica como está", () => {
    const trocas: string[] = [];
    const trocar = (url: string) => { trocas.push(url); };
    expect(tirarSessaoDoEndereco({ pathname: "/entrar", search: "?erro=link", hash: "" }, trocar)).toBeNull();
    expect(tirarSessaoDoEndereco({ pathname: "/entrar", search: "?erro=link", hash: "#error=access_denied&error_code=otp_expired" }, trocar)).toBeNull();
    expect(tirarSessaoDoEndereco({ pathname: "/entrar", search: "", hash: fragmento({ ...DO_SUPABASE, type: "signup" }) }, trocar)).toBeNull();
    expect(trocas).toEqual([]);
  });
});

describe("abrir a sessão pelo cliente do navegador", () => {
  it("chama o setSession com os dois tokens; o Supabase aceitou: entrou", async () => {
    const setSession = vi.fn(async () => ({ data: { session: {} }, error: null }));
    expect(await abrirSessaoDoLink(SESSAO, async () => ({ auth: { setSession } }))).toBe(true);
    expect(setSession).toHaveBeenCalledExactlyOnceWith(SESSAO);
  });

  it("link vencido ou já usado, Supabase fora do ar ou a biblioteca que não carregou: não entrou, e nada vai para o console", async () => {
    const recusa = { name: "AuthApiError", status: 401, code: "bad_jwt", message: "invalid JWT" };
    expect(await abrirSessaoDoLink(SESSAO, async () => ({ auth: { setSession: async () => ({ error: recusa }) } }))).toBe(false);
    expect(await abrirSessaoDoLink(SESSAO, async () => ({ auth: { setSession: async () => { throw new TypeError("Failed to fetch"); } } }))).toBe(false);
    expect(await abrirSessaoDoLink(SESSAO, async () => { throw new Error("ChunkLoadError"); })).toBe(false);
    expect(saidas()).toEqual([]);
  });

  it("depois de entrar, o mesmo destino da rota /auth/confirmar: definir a senha", () => {
    expect(DESTINO_DO_LINK).toBe("/conta/senha");
    const rota = readFileSync(join(__dirname, "..", "..", "app", "auth", "confirmar", "route.ts"), "utf8");
    expect(rota).toContain(`redirecionar(erro ? "/entrar?erro=link" : "${DESTINO_DO_LINK}")`);
  });

  it("o componente da /entrar e estas regras não escrevem no console nem mandam o endereço a lugar nenhum", () => {
    const pasta = join(__dirname, "..", "..");
    for (const arquivo of [join(pasta, "lib", "acesso", "link-do-email.ts"), join(pasta, "app", "entrar", "LinkDoEmail.tsx")]) {
      const texto = readFileSync(arquivo, "utf8");
      expect(texto).not.toMatch(/console\.|fetch\(|sendBeacon|localStorage|sessionStorage|searchParams|location\.href/);
    }
  });
});
