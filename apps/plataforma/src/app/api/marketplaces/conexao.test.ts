// A conexão da conta de vendedor (lote MKTPL-b; ORA-MKTPL-001; ADR-028) com a sessão e o banco SIMULADOS: o botão Conectar
// (POST) e a volta do canal (GET). O link segue a documentação oficial (Mercado Livre:
// https://developers.mercadolivre.com.br/pt_br/autenticacao-e-autorizacao; TikTok Shop:
// https://partner.tiktokshop.com/docv2/page/seller-authorization-guide; lidas em 03/12/2026). Chaves FICTÍCIAS.
import { createHash } from "node:crypto";

import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Resposta = { data: unknown; error: null | { code: string; message?: string } };
const cenario = vi.hoisted(() => ({
  permissoes: new Set<string>(),
  chamadas: [] as [string, Record<string, unknown>][],
  respostas: {} as Record<string, Resposta>,
}));
vi.mock("../../../lib/acesso/sessao", () => ({
  FalhaDoServico: class extends Error {},
  obterSessao: async () => ({
    molde: { permissoes: cenario.permissoes },
    supabase: { rpc: async (nome: string, argumentos: Record<string, unknown>) => { cenario.chamadas.push([nome, argumentos]); return cenario.respostas[nome] ?? { data: null, error: null }; } },
  }),
}));

const { POST: conectar } = await import("./[canal]/conectar/route");
const { GET: retorno } = await import("./[canal]/retorno/route");

const ML = { MERCADOLIVRE_APP_ID: "1234567890123456", MERCADOLIVRE_CLIENT_SECRET: "segredo-ficticio-do-app-0001",
  MERCADOLIVRE_REDIRECT_URI: "https://ora5g.com.br/api/marketplaces/mercadolivre/retorno" };
const TT = { TIKTOKSHOP_APP_KEY: "6abcdefghijkl", TIKTOKSHOP_APP_SECRET: "segredo-ficticio-do-tiktok-0001", TIKTOKSHOP_SERVICE_ID: "7000000000000000001",
  TIKTOKSHOP_REDIRECT_URI: "https://ora5g.com.br/api/marketplaces/tiktokshop/retorno" };
const ligar = (variaveis: Record<string, string>) => { for (const [k, v] of Object.entries(variaveis)) vi.stubEnv(k, v); };
const parametros = (canal: string) => ({ params: Promise.resolve({ canal }) });
const clicar = (canal: string, cabecalhos: Record<string, string> = { origin: "https://ora5g.com.br", host: "ora5g.com.br" }) =>
  conectar(new NextRequest(`https://ora5g.com.br/api/marketplaces/${canal}/conectar`, { method: "POST", headers: cabecalhos }), parametros(canal));
const voltar = (canal: string, busca: string) => retorno(new NextRequest(`https://ora5g.com.br/api/marketplaces/${canal}/retorno?${busca}`), parametros(canal));
const destino = (r: Response) => r.headers.get("location") ?? "";
const b64url = (b: Buffer) => b.toString("base64url");

beforeEach(() => {
  for (const nome of [...Object.keys(ML), ...Object.keys(TT)]) vi.stubEnv(nome, "");
  cenario.permissoes = new Set(["resultado.ver"]);
  cenario.chamadas = [];
  cenario.respostas = {};
});
afterEach(() => { vi.unstubAllEnvs(); });

describe("o botão Conectar (POST)", () => {
  it("o Mercado Livre ligado: o banco guarda a impressão do state e o verificador; a pessoa vai ao canal com o desafio S256", async () => {
    ligar(ML);
    const r = await clicar("mercadolivre");
    expect(r.status).toBe(303);
    expect(r.headers.get("cache-control")).toBe("private, no-store");
    const link = new URL(destino(r));
    expect(`${link.origin}${link.pathname}`).toBe("https://auth.mercadolivre.com.br/authorization");
    const p = Object.fromEntries(link.searchParams);
    expect(p).toMatchObject({ response_type: "code", client_id: ML.MERCADOLIVRE_APP_ID, redirect_uri: ML.MERCADOLIVRE_REDIRECT_URI, code_challenge_method: "S256" });
    const [[nome, args]] = cenario.chamadas as [[string, { p_canal: string; p_impressao: string; p_verificador: string }]];
    expect(nome).toBe("marketplace_autorizacao_iniciar");
    expect(args.p_canal).toBe("mercado_livre");
    expect(args.p_impressao).toBe(createHash("sha256").update(p.state as string).digest("hex"));
    expect(p.code_challenge).toBe(b64url(createHash("sha256").update(args.p_verificador).digest()));
    // O state não vai ao banco (só a impressão), e o segredo do app não sai no link.
    expect(JSON.stringify(cenario.chamadas)).not.toContain(p.state as string);
    expect(destino(r)).not.toContain(ML.MERCADOLIVRE_CLIENT_SECRET);
  });

  it("o TikTok Shop ligado: o link do service_id com o state; sem PKCE (o verificador fica nulo)", async () => {
    ligar(TT);
    const r = await clicar("tiktokshop");
    const link = new URL(destino(r));
    expect(`${link.origin}${link.pathname}`).toBe("https://services.tiktokshop.com/open/authorize");
    expect(link.searchParams.get("service_id")).toBe(TT.TIKTOKSHOP_SERVICE_ID);
    expect(cenario.chamadas).toEqual([["marketplace_autorizacao_iniciar", {
      p_canal: "tiktok_shop", p_impressao: createHash("sha256").update(link.searchParams.get("state") as string).digest("hex"), p_verificador: null,
    }]]);
  });

  it("canal desligado ou a Shopee: volta com aguardando chave, sem chamar o banco; sem permissão, origem de fora e canal que não existe", async () => {
    expect(destino(await clicar("mercadolivre"))).toBe("/relatorios/marketplaces/contas?erro=aguardando_chave&canal=mercadolivre");
    ligar(ML);
    expect(destino(await clicar("shopee"))).toBe("/relatorios/marketplaces/contas?erro=aguardando_chave&canal=shopee");
    expect((await clicar("mercadolivre", { origin: "https://outro.exemplo", host: "ora5g.com.br" })).status).toBe(403);
    expect((await clicar("amazon")).status).toBe(404);
    cenario.permissoes = new Set();
    expect(destino(await clicar("mercadolivre"))).toBe("/relatorios/marketplaces/contas?erro=permissao");
    expect(cenario.chamadas).toEqual([]);
    cenario.permissoes = new Set(["resultado.ver"]);
    cenario.respostas.marketplace_autorizacao_iniciar = { data: null, error: { code: "42501" } };
    expect(destino(await clicar("mercadolivre"))).toBe("/relatorios/marketplaces/contas?erro=permissao");
  });
});

describe("a volta do canal (GET)", () => {
  it("o código e o state vão ao banco; recebida, repetida ou expirada", async () => {
    cenario.respostas.marketplace_autorizacao_receber = { data: { autorizacao: "x", situacao: "recebida", repetido: false }, error: null };
    expect(destino(await voltar("mercadolivre", "code=TG-ficticio-0001&state=estado-ficticio"))).toBe("/relatorios/marketplaces/contas?ok=recebida&canal=mercadolivre");
    expect(cenario.chamadas).toEqual([["marketplace_autorizacao_receber", { p_canal: "mercado_livre", p_estado: "estado-ficticio", p_codigo: "TG-ficticio-0001" }]]);
    cenario.respostas.marketplace_autorizacao_receber = { data: { autorizacao: "x", situacao: "recebida", repetido: true }, error: null };
    expect(destino(await voltar("tiktokshop", "code=ROW_ficticio&state=e"))).toBe("/relatorios/marketplaces/contas?ok=repetida&canal=tiktokshop");
    cenario.respostas.marketplace_autorizacao_receber = { data: { autorizacao: "x", situacao: "expirada", repetido: false }, error: null };
    expect(destino(await voltar("mercadolivre", "code=TG-1&state=e"))).toBe("/relatorios/marketplaces/contas?erro=expirada");
    cenario.respostas.marketplace_autorizacao_receber = { data: null, error: { code: "P0002", message: "Pedido de conexão não encontrado: comece de novo pelo botão Conectar" } };
    expect(destino(await voltar("mercadolivre", "code=TG-1&state=outro"))).toBe("/relatorios/marketplaces/contas?erro=estado");
  });

  it("recusada no canal (o TikTok Shop manda code=null e error=auth_denied) ou sem código: negado, sem chamar o banco", async () => {
    for (const busca of ["code=null&state=e&error=auth_denied", "state=e", "code=&state=e", "error=access_denied&state=e"]) {
      expect(destino(await voltar("tiktokshop", busca)), busca).toBe("/relatorios/marketplaces/contas?erro=negado&canal=tiktokshop");
    }
    expect(cenario.chamadas).toEqual([]);
    expect((await voltar("shopee", "code=a&state=b")).status).toBe(404);
    expect((await voltar("amazon", "code=a&state=b")).status).toBe(404);
    cenario.permissoes = new Set();
    expect(destino(await voltar("mercadolivre", "code=a&state=b"))).toBe("/relatorios/marketplaces/contas?erro=permissao");
  });
});
