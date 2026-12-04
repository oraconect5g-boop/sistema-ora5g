// O contrato do cliente da API da Claude (ADR-031), pelo SDK oficial com um fetch simulado: o que sai (o endereço, a chave
// no Authorization, a versão da API, o corpo sem ferramenta) e como cada resposta é lida. As respostas são as fixtures em
// ./fixtures, escritas à mão no formato oficial da resposta do POST /v1/messages e do corpo de erro (nada foi gravado da
// API: a chave ainda não existe). Chave FICTÍCIA; nada sai para a rede.
import { readFileSync } from "node:fs";

import { requisicaoDaSugestao, MAX_TOKENS } from "@ora5g/dominio/integracoes/ia/funcoes";
import { afterEach, describe, expect, it } from "vitest";

import { ClienteDaIa, ENDERECO_DA_API, lerMensagem, montarCorpo } from "./cliente.ts";

const fixture = (nome: string): unknown => JSON.parse(readFileSync(new URL(`./fixtures/${nome}.json`, import.meta.url), "utf8"));
const CHAVE = `chave-ficticia-do-teste-${"0".repeat(24)}`;
const PRODUTOS = [{ id: "00000000-0000-4000-9000-000000000031", nome: "Capa de proteção", preco_centavos: 7_900, disponivel: 10 }];
const REQUISICAO = requisicaoDaSugestao("Oi! Tem capa de proteção?", PRODUTOS, null);

type Pedido = { url: string; metodo: string; cabecalhos: Headers; corpo: Record<string, unknown> };
type Resposta = (sinal: AbortSignal | null | undefined) => Response | Promise<Response>;
/** O fetch simulado: guarda cada pedido e responde na ordem (uma função por resposta, que pode lançar). */
function simulado(respostas: Resposta[]) {
  const pedidos: Pedido[] = [];
  const fetch = async (entrada: string | URL | Request, opcoes?: RequestInit) => {
    const req = new Request(entrada, opcoes);
    pedidos.push({ url: req.url, metodo: req.method, cabecalhos: req.headers, corpo: JSON.parse(await req.text()) as Record<string, unknown> });
    const proxima = respostas.shift();
    if (!proxima) throw new Error("sem resposta simulada");
    return proxima(opcoes?.signal);
  };
  return { pedidos, fetch };
}
const json = (status: number, corpo: unknown) => () =>
  new Response(JSON.stringify(corpo), { status, headers: { "content-type": "application/json", "request-id": "req_ficticio_teste" } });
const falhaDeRede = (codigo: string) => () => {
  throw Object.assign(new TypeError("fetch failed"), { cause: Object.assign(new Error(`conexão: ${codigo}`), { code: codigo }) });
};

const doAmbiente = { ANTHROPIC_BASE_URL: process.env.ANTHROPIC_BASE_URL, ANTHROPIC_AUTH_TOKEN: process.env.ANTHROPIC_AUTH_TOKEN, ANTHROPIC_LOG: process.env.ANTHROPIC_LOG };
afterEach(() => {
  for (const [nome, v] of Object.entries(doAmbiente)) {
    if (v === undefined) delete process.env[nome];
    else process.env[nome] = v;
  }
});

describe("o pedido à API (POST /v1/messages)", () => {
  it("vai a https://api.anthropic.com/v1/messages com a chave no Authorization, a versão da API e o corpo sem ferramenta", async () => {
    const s = simulado([json(200, fixture("sugestao-200"))]);
    const r = await new ClienteDaIa(CHAVE, { fetch: s.fetch }).chamar("claude-opus-5-5", "medium", REQUISICAO);
    expect(s.pedidos).toHaveLength(1);
    const p = s.pedidos[0] as Pedido;
    expect([p.metodo, p.url]).toEqual(["POST", `${ENDERECO_DA_API}/v1/messages`]);
    expect(p.cabecalhos.get("authorization")).toBe(`Bearer ${CHAVE}`);
    expect(p.cabecalhos.get("anthropic-version")).toBe("2026-10-21");
    expect(p.cabecalhos.get("content-type")).toBe("application/json");
    expect(p.corpo).toEqual({
      model: "claude-opus-5-5", max_tokens: MAX_TOKENS, system: REQUISICAO.sistema, messages: [{ role: "user", content: REQUISICAO.conteudo }],
      thinking: { type: "adaptive" }, output_config: { effort: "medium", format: { type: "json_schema", schema: REQUISICAO.formato } },
    });
    // ORA-AI-005: nenhuma ferramenta, nenhuma escolha de ferramenta; o texto do cliente vai como dado.
    expect(Object.keys(p.corpo)).not.toContain("tools");
    expect(Object.keys(p.corpo)).not.toContain("tool_choice");
    expect(r).toMatchObject({ tipo: "ok", modelo: "claude-opus-5-5", uso: { input_tokens: 1_850, output_tokens: 420 } });
    expect((r as { json: { produtos: unknown[] } }).json.produtos).toEqual([{ ref: "P1", motivo: "o cliente pediu capa de proteção" }]);
  });

  it("o SDK não lê o endereço, outro token nem o log do ambiente: só a chave do cofre, só a Anthropic", async () => {
    Object.assign(process.env, { ANTHROPIC_BASE_URL: "https://outro.exemplo.invalid", ANTHROPIC_AUTH_TOKEN: "outro-token-ficticio", ANTHROPIC_LOG: "debug" });
    const s = simulado([json(200, fixture("sugestao-200"))]);
    await new ClienteDaIa(CHAVE, { fetch: s.fetch }).chamar("claude-haiku-5-5", "low", REQUISICAO);
    expect(s.pedidos[0]?.url).toBe(`${ENDERECO_DA_API}/v1/messages`);
    expect(s.pedidos[0]?.cabecalhos.get("authorization")).toBe(`Bearer ${CHAVE}`);
    expect(s.pedidos[0]?.corpo).toMatchObject({ model: "claude-haiku-5-5", output_config: { effort: "low" } });
  });

  it("o corpo é o mesmo que o montarCorpo diz (o teste do contrato não depende do SDK)", () => {
    expect(montarCorpo("claude-sonnet-5-5", "high", REQUISICAO)).toMatchObject({ model: "claude-sonnet-5-5", max_tokens: 8_000, output_config: { effort: "high" } });
  });
});

describe("as respostas e os erros", () => {
  const chamar = async (resposta: Resposta, tempoMs?: number) => {
    const s = simulado([resposta, resposta]);
    const r = await new ClienteDaIa(CHAVE, { fetch: s.fetch, tempoMs }).chamar("claude-opus-5-5", "medium", REQUISICAO);
    return { r, vezes: s.pedidos.length };
  };

  it("a recusa (stop_reason refusal, sem conteúdo) é lida antes do conteúdo e conta pelo uso devolvido", async () => {
    expect(await chamar(json(200, fixture("recusa-200")))).toEqual({ r: expect.objectContaining({ tipo: "recusa", categoria: null, uso: expect.objectContaining({ input_tokens: 1_700 }) }), vezes: 1 });
  });

  it("cortada no limite de tokens ou fora do JSON: não serve, mas foi cobrada", async () => {
    expect((await chamar(json(200, fixture("cortada-200")))).r).toMatchObject({ tipo: "fora_da_forma", motivo: "a resposta passou do limite de tokens", uso: { output_tokens: 8_000 } });
    expect((await chamar(json(200, fixture("texto-solto-200")))).r).toMatchObject({ tipo: "fora_da_forma", motivo: "a resposta não veio em JSON" });
  });

  it("sem nova tentativa automática: o 529 e o 401 chegam uma vez e voltam como erro (nada cobrado), com o código", async () => {
    expect(await chamar(json(529, fixture("erro-529")))).toEqual({ r: { tipo: "erro", status: 529, codigo: "overloaded_error" }, vezes: 1 });
    expect(await chamar(json(401, fixture("erro-401")))).toEqual({ r: { tipo: "erro", status: 401, codigo: "authentication_error" }, vezes: 1 });
    expect((await chamar(json(429, fixture("erro-429-limite-de-gasto")))).r).toEqual({ tipo: "erro", status: 429, codigo: "enforced_spend_limit_reached" });
  });

  it("a conexão recusada (nada saiu) é erro sem custo; a que caiu depois de enviar e o tempo esgotado são incertos", async () => {
    expect((await chamar(falhaDeRede("ECONNREFUSED"))).r).toEqual({ tipo: "erro", status: null, codigo: "ECONNREFUSED" });
    expect((await chamar(falhaDeRede("ENOTFOUND"))).r).toEqual({ tipo: "erro", status: null, codigo: "ENOTFOUND" });
    expect((await chamar(falhaDeRede("ECONNRESET"))).r).toEqual({ tipo: "incerto", motivo: "a conexão caiu sem resposta" });
    // Sem resposta nenhuma: só o tempo da chamada (aqui, 50 ms) corta, pelo sinal de cancelamento.
    const nunca: Resposta = (sinal) => new Promise<Response>((_, falhar) => {
      sinal?.addEventListener("abort", () => falhar(Object.assign(new Error("cancelado"), { name: "AbortError" })));
    });
    expect(await chamar(nunca, 50)).toEqual({ r: { tipo: "incerto", motivo: "tempo esgotado" }, vezes: 1 });
  });

  it("lerMensagem: o texto é a soma dos blocos de texto (o pensamento não entra)", () => {
    const m = fixture("resumo-200") as Parameters<typeof lerMensagem>[0];
    expect(lerMensagem(m)).toMatchObject({ tipo: "ok", json: { destaques: ["Loja A em 85,3% da meta", "37 vendas no período"] } });
  });
});
