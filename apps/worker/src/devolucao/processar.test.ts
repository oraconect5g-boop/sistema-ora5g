// O estorno da desistência pelo site pela Asaas (ORA-ONLINE-005; ADR-032): as credenciais (aguardando chave, só os nomes), o
// pedido de estorno do cliente da Asaas contra um servidor local no papel dela (o caminho, os cabeçalhos, o corpo e cada tipo
// de resposta, como a documentação de 04/12/2026 descreve: https://docs.asaas.com/reference/estornar-cobranca), as regras do
// worker com um banco e uma Asaas de mentira, e o executável sem chave. Chave, cobranças e valores FICTÍCIOS; nada sai da
// máquina.
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { transporteHttp } from "../connect/transporte.ts";
import { ClienteAsaas, type ConsultaDaAsaas, type ResultadoDoEstorno } from "../pagamentos/asaas.ts";
import { lerCredenciaisDaDevolucao, oQueFaltaParaADevolucao } from "./credenciais.ts";
import { descricao, estaLigada } from "./descricao.ts";
import { conferirEstornos, enviarEstornos, RESUMO_DA_DEVOLUCAO_VAZIO, rodada, type AsaasDaDevolucao, type BancoDaDevolucao, type EstornoAEnviar } from "./processar.ts";

const CHAVE = "$aact_hmlg_000000000000ChaveFicticiaDoTeste";
const leitor = (valores: Record<string, string>) => (nome: string) => valores[nome] ?? "";

describe("as credenciais do estorno (as do pagamento pelo site)", () => {
  it("sem a chave: aguardando chave, só com o nome; o ambiente sai do começo da chave (14/12) e a chave sem começo conhecido não liga", () => {
    expect(lerCredenciaisDaDevolucao(leitor({}))).toEqual({ estado: "aguardando chave", faltam: ["ASAAS_API_KEY"] });
    expect(lerCredenciaisDaDevolucao(leitor({ ASAAS_API_KEY: ` ${CHAVE} ` }))).toEqual({ estado: "pronta", ambiente: "sandbox", chave: CHAVE });
    const producao = "$aact_prod_000000000000ChaveFicticiaDoTeste";
    expect(lerCredenciaisDaDevolucao(leitor({ ASAAS_API_KEY: producao }))).toEqual({ estado: "pronta", ambiente: "producao", chave: producao });
    expect(oQueFaltaParaADevolucao(leitor({ ASAAS_API_KEY: "chave-ficticia-sem-o-comeco-da-asaas-000" }))).toEqual(["ASAAS_API_KEY"]);
    // Um ASAAS_AMBIENTE antigo que ainda esteja no servidor não conta mais: a chave decide.
    expect(lerCredenciaisDaDevolucao(leitor({ ASAAS_AMBIENTE: "producao", ASAAS_API_KEY: CHAVE }))).toEqual({ estado: "pronta", ambiente: "sandbox", chave: CHAVE });
    expect(estaLigada(leitor({}))).toBe(false);
    expect(estaLigada(leitor({ ASAAS_API_KEY: CHAVE }))).toBe(true);
    expect(descricao).toEqual({ id: "devolucao_do_site", nome: expect.stringContaining("Asaas"), variaveis: ["ASAAS_API_KEY"],
      documentacao: "https://docs.asaas.com/reference/estornar-cobranca" });
  });
});

type Pedido = { metodo: string; caminho: string; cabecalhos: IncomingMessage["headers"]; corpo: unknown };
const recebidos: Pedido[] = [];
let responder: (req: IncomingMessage, res: ServerResponse) => void = () => undefined;
let servidor: Server;
let base = "";
const json = (status: number, dados: unknown) => (_: IncomingMessage, res: ServerResponse) => {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(dados));
};
beforeAll(async () => {
  servidor = createServer((req, res) => {
    let corpo = "";
    req.on("data", (c: Buffer) => { corpo += c.toString("utf8"); });
    req.on("end", () => {
      recebidos.push({ metodo: req.method ?? "", caminho: req.url ?? "", cabecalhos: req.headers, corpo: corpo ? JSON.parse(corpo) : undefined });
      responder(req, res);
    });
  });
  await new Promise<void>((pronto) => servidor.listen(0, "127.0.0.1", pronto));
  base = `http://127.0.0.1:${(servidor.address() as AddressInfo).port}/v3`;
});
afterAll(async () => { await new Promise((fim) => servidor.close(fim)); });
beforeEach(() => { recebidos.length = 0; });
const cliente = (tempo = 2_000) => new ClienteAsaas(transporteHttp(base, tempo, "Asaas"), CHAVE);
const COBRANCA = "pay_ficticio_0001";

describe("o pedido de estorno à Asaas (POST /payments/{id}/refund)", () => {
  it("manda o valor em reais e o motivo, com a chave no cabeçalho; 200 é o pedido aceito, com a situação da cobrança", async () => {
    responder = json(200, { id: COBRANCA, status: "REFUNDED", value: 79, paymentLink: "lnk_1", refunds: [{ status: "DONE", value: 79 }] });
    expect(await cliente().estornarPagamento(COBRANCA, { valorCentavos: 7_900, descricao: "Desistência nº 7 (art. 49 do CDC)" }))
      .toEqual({ tipo: "pedido", situacao: "estornado" });
    expect(recebidos).toEqual([expect.objectContaining({ metodo: "POST", caminho: `/v3/payments/${COBRANCA}/refund`,
      corpo: { value: 79, description: "Desistência nº 7 (art. 49 do CDC)" } })]);
    expect(recebidos[0]?.cabecalhos).toMatchObject({ access_token: CHAVE, "user-agent": "Ora5G-Plataforma/1.0" });
    responder = json(200, { id: COBRANCA, status: "REFUND_REQUESTED", value: 79, refunds: [{ status: "PENDING", value: 79 }] });
    expect(await cliente().estornarPagamento(COBRANCA, { valorCentavos: 7_900, descricao: "x" })).toEqual({ tipo: "pedido", situacao: "desconhecida" });
  });

  it("4xx é recusa (nada saiu); 429 e sem conexão, falha (repetir é seguro); 5xx, tempo esgotado e resposta de outra cobrança, desconhecido", async () => {
    const pedir = (c = cliente()): Promise<ResultadoDoEstorno> => c.estornarPagamento(COBRANCA, { valorCentavos: 7_900, descricao: "x" });
    responder = json(400, { errors: [{ code: "invalid_action", description: "Saldo insuficiente" }] });
    expect(await pedir()).toEqual({ tipo: "recusado", motivo: "a Asaas respondeu 400" });
    responder = json(401, { errors: [{ code: "invalid_access_token" }] });
    expect(await pedir()).toEqual({ tipo: "recusado", motivo: "a Asaas respondeu 401" });
    responder = json(429, {});
    expect(await pedir()).toEqual({ tipo: "falha", motivo: "a Asaas respondeu 429" });
    responder = json(500, {});
    expect(await pedir()).toEqual({ tipo: "desconhecido", motivo: "a Asaas respondeu 500" });
    responder = json(200, { id: "pay_outro", status: "REFUNDED" });
    expect(await pedir()).toEqual({ tipo: "desconhecido", motivo: "resposta da Asaas fora da forma" });
    responder = () => undefined; // nunca responde: o tempo esgota depois de enviado
    expect((await pedir(cliente(200))).tipo).toBe("desconhecido");
    const fechado = new ClienteAsaas(transporteHttp("http://127.0.0.1:9/v3", 500, "Asaas"), CHAVE);
    expect((await pedir(fechado)).tipo).toBe("falha");
    recebidos.length = 0;
    expect(await cliente().estornarPagamento("../outra", { valorCentavos: 7_900, descricao: "x" })).toEqual({ tipo: "recusado", motivo: "estorno fora da forma" });
    expect(await cliente().estornarPagamento(COBRANCA, { valorCentavos: 0, descricao: "x" })).toEqual({ tipo: "recusado", motivo: "estorno fora da forma" });
    expect(recebidos).toEqual([]);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// As regras do worker, com um banco e uma Asaas de mentira.
// ---------------------------------------------------------------------------------------------------------------------
const ESTORNO: EstornoAEnviar = { id: "dev-1", pagamento: COBRANCA, valor_centavos: 7_900, tentativa: 1, descricao: "Desistência nº 7 (art. 49 do CDC)" };
const consulta = (c: Partial<ConsultaDaAsaas> = {}): ConsultaDaAsaas =>
  ({ id_no_provedor: COBRANCA, link: "lnk_1", valor_centavos: 7_900, situacao: "pago", status: "RECEIVED", estornado_centavos: 0, ...c });
function mundo(p: { aEnviar?: EstornoAEnviar[]; aConferir?: { id: string; pagamento: string; valor_centavos: number; situacao: string }[];
  consultas?: (ConsultaDaAsaas | null | "falha")[]; estorno?: ResultadoDoEstorno; enviando?: boolean; conferido?: string }) {
  const chamadas: string[] = [];
  const consultas = [...(p.consultas ?? [])];
  const banco: BancoDaDevolucao = {
    aEnviar: async () => p.aEnviar ?? [],
    enviando: async (id) => { chamadas.push(`enviando ${id}`); return p.enviando ?? true; },
    resultado: async (id, resultado, motivo) => { chamadas.push(`resultado ${id} ${resultado}: ${motivo}`); return resultado; },
    aConferir: async () => p.aConferir ?? [],
    conferido: async (id, c) => { chamadas.push(`conferido ${id} ${JSON.stringify(c)}`); return p.conferido ?? "estornado"; },
  };
  const asaas: AsaasDaDevolucao = {
    consultarPagamento: async (id) => { chamadas.push(`consulta ${id}`); return consultas.length > 0 ? (consultas.shift() as ConsultaDaAsaas | null | "falha") : "falha"; },
    estornarPagamento: async (id, x) => { chamadas.push(`estorno ${id} ${x.valorCentavos} ${x.descricao}`); return p.estorno ?? { tipo: "pedido", situacao: "estornado" }; },
  };
  return { banco, asaas, chamadas, resumo: { ...RESUMO_DA_DEVOLUCAO_VAZIO } };
}

describe("o worker: consulta antes de estornar, marca enviando, e só a consulta confirma", () => {
  it("o pago inteiro: consulta, marca enviando, pede o estorno com o valor e o motivo e deixa a confirmação para a conferência", async () => {
    const m = mundo({ aEnviar: [ESTORNO], consultas: [consulta()] });
    await enviarEstornos(m.banco, m.asaas, m.resumo);
    expect(m.chamadas).toEqual([`consulta ${COBRANCA}`, "enviando dev-1", `estorno ${COBRANCA} 7900 Desistência nº 7 (art. 49 do CDC)`,
      "resultado dev-1 enviado: a Asaas aceitou o estorno: a conferência confirma"]);
    expect(m.resumo).toMatchObject({ enviados: 1, recusados: 0, incertos: 0 });
  });

  it("o que já voltou não sai de novo (o banco confere); o já em andamento só espera; o que não está pago e inteiro, ou que a Asaas não acha, volta recusado; sem resposta da consulta, nada sai", async () => {
    const jaEstornado = mundo({ aEnviar: [ESTORNO], consultas: [consulta({ situacao: "estornado", status: "REFUNDED", estornado_centavos: 7_900 })] });
    await enviarEstornos(jaEstornado.banco, jaEstornado.asaas, jaEstornado.resumo);
    expect(jaEstornado.chamadas).toEqual([`consulta ${COBRANCA}`,
      `conferido dev-1 ${JSON.stringify({ id_no_provedor: COBRANCA, valor_centavos: 7_900, situacao: "estornado", estornado_centavos: 7_900, status: "REFUNDED" })}`]);
    expect(jaEstornado.resumo.estornados).toBe(1);

    const emAndamento = mundo({ aEnviar: [ESTORNO], consultas: [consulta({ situacao: "desconhecida", motivo: "estorno_em_andamento", status: "REFUND_IN_PROGRESS" })] });
    await enviarEstornos(emAndamento.banco, emAndamento.asaas, emAndamento.resumo);
    expect(emAndamento.chamadas).toEqual([`consulta ${COBRANCA}`, "resultado dev-1 enviado: o estorno já estava em andamento na Asaas: a conferência confirma"]);

    for (const outra of [consulta({ valor_centavos: 7_000 }), consulta({ estornado_centavos: 100 }), consulta({ situacao: "pendente", status: "PENDING" }),
      consulta({ situacao: "desconhecida", motivo: "contestacao" })]) {
      const m = mundo({ aEnviar: [ESTORNO], consultas: [outra] });
      await enviarEstornos(m.banco, m.asaas, m.resumo);
      expect(m.chamadas).toEqual([`consulta ${COBRANCA}`,
        "resultado dev-1 recusado: a consulta antes do estorno não mostrou o pagamento pago e inteiro: confira no painel da Asaas"]);
    }
    const naoAcha = mundo({ aEnviar: [ESTORNO], consultas: [null] });
    await enviarEstornos(naoAcha.banco, naoAcha.asaas, naoAcha.resumo);
    expect(naoAcha.chamadas.at(-1)).toBe("resultado dev-1 recusado: a Asaas não achou a cobrança: confira no painel da Asaas");
    const semResposta = mundo({ aEnviar: [ESTORNO], consultas: ["falha"] });
    await enviarEstornos(semResposta.banco, semResposta.asaas, semResposta.resumo);
    expect(semResposta.chamadas).toEqual([`consulta ${COBRANCA}`, "resultado dev-1 nao_enviado: a Asaas não respondeu a consulta antes do estorno"]);
  });

  it("o resultado do pedido: recusa volta recusada, falha volta à fila, sem resposta fica incerto; o que outro worker já marcou não sai", async () => {
    const casos: [ResultadoDoEstorno, string][] = [
      [{ tipo: "recusado", motivo: "a Asaas respondeu 400" }, "resultado dev-1 recusado: a Asaas respondeu 400"],
      [{ tipo: "falha", motivo: "sem conexão" }, "resultado dev-1 nao_enviado: sem conexão"],
      [{ tipo: "desconhecido", motivo: "tempo esgotado" }, "resultado dev-1 incerto: tempo esgotado"],
    ];
    for (const [estorno, esperado] of casos) {
      const m = mundo({ aEnviar: [ESTORNO], consultas: [consulta()], estorno });
      await enviarEstornos(m.banco, m.asaas, m.resumo);
      expect(m.chamadas.at(-1)).toBe(esperado);
    }
    const jaMarcado = mundo({ aEnviar: [ESTORNO], consultas: [consulta()], enviando: false });
    await enviarEstornos(jaMarcado.banco, jaMarcado.asaas, jaMarcado.resumo);
    expect(jaMarcado.chamadas).toEqual([`consulta ${COBRANCA}`, "enviando dev-1"]);
  });

  it("a conferência manda ao banco a consulta inteira; sem resposta, espera a próxima", async () => {
    const m = mundo({ aConferir: [{ id: "dev-1", pagamento: COBRANCA, valor_centavos: 7_900, situacao: "enviado" }, { id: "dev-2", pagamento: "pay_ficticio_0002", valor_centavos: 100, situacao: "incerto" }],
      consultas: [consulta({ situacao: "estornado", status: "REFUNDED", estornado_centavos: 7_900, liquido_centavos: 7_800 }), "falha"] });
    await conferirEstornos(m.banco, m.asaas, m.resumo);
    expect(m.chamadas).toEqual([`consulta ${COBRANCA}`,
      `conferido dev-1 ${JSON.stringify({ id_no_provedor: COBRANCA, valor_centavos: 7_900, situacao: "estornado", estornado_centavos: 7_900, status: "REFUNDED" })}`,
      "consulta pay_ficticio_0002"]);
    expect(m.resumo).toMatchObject({ conferidos: 1, estornados: 1, falhas: 1 });
    expect(await rodada(mundo({}).banco, mundo({}).asaas)).toEqual(RESUMO_DA_DEVOLUCAO_VAZIO);
  });
});

describe("o executável", () => {
  it("sem as chaves, diz \"aguardando chave\" com os nomes e termina sem erro, sem chamar nada", () => {
    const pastaVazia = mkdtempSync(join(tmpdir(), "ora5g-devolucao-"));
    try {
      const raiz = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
      const r = spawnSync(process.execPath, ["src/executar-devolucoes.ts"], {
        cwd: raiz, encoding: "utf8", timeout: 60_000,
        env: { PATH: process.env.PATH ?? "", HOME: process.env.HOME ?? "", ORA_PASTA_AMBIENTE: pastaVazia },
      });
      expect([r.status, r.stderr]).toEqual([0, ""]);
      expect(r.stdout).toMatch(/devolução pelo site: aguardando chave \(ASAAS_API_KEY\)\n$/);
    } finally {
      rmSync(pastaVazia, { recursive: true, force: true });
    }
  });
});
