// O transporte dos marketplaces contra um servidor HTTP local (127.0.0.1, porta livre do sistema): só os endereços da
// lista, o corpo como o canal pede, o que não é JSON vira nulo, e a diferença entre "nada saiu" e "pode ter chegado".
// Sem rede externa.
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { formulario, transporteDoCanal } from "./http.ts";

type Recebido = { metodo: string; caminho: string; tipo: string | undefined; corpo: string; token: string | undefined };
let servidor: Server;
let base = "";
const recebidos: Recebido[] = [];

beforeAll(async () => {
  servidor = createServer((req, res) => {
    let corpo = "";
    req.on("data", (parte: Buffer) => { corpo += parte.toString("utf8"); });
    req.on("end", () => {
      recebidos.push({ metodo: req.method ?? "", caminho: req.url ?? "", tipo: req.headers["content-type"], corpo, token: req.headers["x-tts-access-token"] as string | undefined });
      if (req.url === "/lento") return; // nunca responde
      if (req.url === "/texto") { res.writeHead(502, { "Content-Type": "text/html" }); res.end("<html>fora do ar</html>"); return; }
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ ok: true }));
    });
  });
  await new Promise<void>((pronto) => servidor.listen(0, "127.0.0.1", () => pronto()));
  base = `http://127.0.0.1:${(servidor.address() as AddressInfo).port}`;
});
afterAll(() => new Promise<void>((pronto) => { servidor.closeAllConnections(); servidor.close(() => pronto()); }));

describe("o transporte dos marketplaces", () => {
  it("manda o formulário e o JSON com o tipo certo e os cabeçalhos do adaptador", async () => {
    const transporte = transporteDoCanal([base], 2_000, "mercado_livre");
    const corpo = formulario({ grant_type: "authorization_code", code: "TG-ficticio", redirect_uri: "https://ora5g.com.br/x" });
    expect(await transporte({ metodo: "POST", url: `${base}/oauth/token`, corpo: { tipo: "formulario", texto: corpo } })).toEqual({ tipo: "resposta", status: 200, corpo: { ok: true } });
    expect(recebidos.at(-1)).toMatchObject({ metodo: "POST", caminho: "/oauth/token", tipo: "application/x-www-form-urlencoded", corpo });
    expect(corpo).toBe("grant_type=authorization_code&code=TG-ficticio&redirect_uri=https%3A%2F%2Fora5g.com.br%2Fx");
    await transporte({ metodo: "PUT", url: `${base}/items/MLB1?x=1`, cabecalhos: { "x-tts-access-token": "tk" }, corpo: { tipo: "json", texto: '{"a":1}' } });
    expect(recebidos.at(-1)).toMatchObject({ metodo: "PUT", caminho: "/items/MLB1?x=1", tipo: "application/json", corpo: '{"a":1}', token: "tk" });
  });

  it("só os endereços da lista; HTTP só no 127.0.0.1; o que não é JSON vira corpo nulo", async () => {
    const antes = recebidos.length;
    const transporte = transporteDoCanal([base], 2_000, "mercado_livre");
    expect(await transporte({ metodo: "GET", url: "https://api.mercadolibre.com/orders/1" })).toEqual({ tipo: "falha", enviada: false, motivo: "endereco_fora_da_lista" });
    expect(await transporte({ metodo: "GET", url: "não é endereço" })).toEqual({ tipo: "falha", enviada: false, motivo: "endereco_invalido" });
    const porNome = base.replace("127.0.0.1", "localhost");
    expect(await transporteDoCanal([porNome])({ metodo: "GET", url: `${porNome}/x` })).toEqual({ tipo: "falha", enviada: false, motivo: "endereco_fora_da_lista" });
    expect(recebidos.length).toBe(antes);
    expect(await transporte({ metodo: "GET", url: `${base}/texto` })).toEqual({ tipo: "resposta", status: 502, corpo: null });
  });

  it("tempo esgotado depois de conectar: pode ter chegado; sem conexão: nada saiu (o motivo leva o nome do canal)", async () => {
    expect(await transporteDoCanal([base], 300, "tiktok_shop")({ metodo: "POST", url: `${base}/lento`, corpo: { tipo: "json", texto: "{}" } }))
      .toEqual({ tipo: "falha", enviada: true, motivo: "sem_resposta_do_tiktok_shop" });
    expect(await transporteDoCanal(["http://127.0.0.1:1"], 300, "tiktok_shop")({ metodo: "GET", url: "http://127.0.0.1:1/x" }))
      .toEqual({ tipo: "falha", enviada: false, motivo: "sem_conexao_com_o_tiktok_shop" });
  });
});
