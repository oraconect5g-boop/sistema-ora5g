// A devolução pelo site de ponta a ponta SEM credencial real (ORA-ONLINE-005; ADR-032): o banco com todas as migrations
// (PGlite), o worker de verdade (o cliente da Asaas e o transporte HTTP) e um servidor local no papel da Asaas, que responde
// como a documentação oficial descreve (GET /payments/{id} e POST /payments/{id}/refund, lida em 04/12/2026). O visitante
// paga pelo site e desiste; o gerente aprova; o worker consulta, pede o estorno e confere; a devolução fecha. Sem resposta
// da Asaas, nada sai de novo sozinho: o estorno fica incerto, a conciliação o mostra e só o Dono pede de novo. Prova o
// fluxo; não prova a Asaas (isso é o ensaio no sandbox). Valores, chave e cobranças FICTÍCIOS.
import { createHash } from "node:crypto";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";

import type { PGlite } from "@electric-sql/pglite";
import { comoUsuario, criarBanco, type Sessao } from "@ora5g/banco/src/banco-de-teste.ts";
import { ids, montarCenario } from "@ora5g/banco/src/cenario.ts";
import { cat, montarCatalogo } from "@ora5g/banco/src/cenario-catalogo.ts";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { transporteHttp } from "../connect/transporte.ts";
import { ClienteAsaas } from "../pagamentos/asaas.ts";
import { rodada, type BancoDaDevolucao } from "./processar.ts";

const CHAVE = "$aact_hmlg_000000000000ChaveFicticiaDoTeste";
const TOKEN = "token-ficticio-do-aviso-da-asaas-0123456789abcdef";
type Cobranca = { valor: number; link: string; status: string; estornado: number };
// O que a "Asaas" guardou: as cobranças pelo id, os estornos pedidos e as que "caem" (antes ou depois de estornar).
const asaas = { cobrancas: new Map<string, Cobranca>(), estornos: [] as { id: string; value: number; description: string }[],
  caiDepois: new Set<string>(), caiAntes: new Set<string>() };
let db: PGlite;
let servidor: Server;
let raiz = "";

const comoAAsaasMostra = (id: string, c: Cobranca) => ({ object: "payment", id, value: c.valor / 100, netValue: (c.valor - 99) / 100, status: c.status,
  paymentLink: c.link, deleted: false, refunds: c.estornado > 0 ? [{ status: "DONE", value: c.estornado / 100, description: "Estorno" }] : null });

beforeAll(async () => {
  db = await criarBanco();
  await montarCenario(db);
  await montarCatalogo(db);
  await db.query("update public.produtos set publicar_online = true where id = $1", [cat.produtoCapa]);
  servidor = createServer((req, res) => {
    let texto = "";
    req.on("data", (c: Buffer) => { texto += c.toString("utf8"); });
    req.on("end", () => {
      const json = (status: number, dados: unknown) => { res.writeHead(status, { "content-type": "application/json" }); res.end(JSON.stringify(dados)); };
      if (req.headers.access_token !== CHAVE) return json(401, { errors: [{ code: "invalid_access_token", description: "A chave de API informada não pertence a este ambiente" }] });
      const consulta = /^\/v3\/payments\/([A-Za-z0-9_-]+)$/.exec(req.url ?? "");
      if (req.method === "GET" && consulta) {
        const c = asaas.cobrancas.get(consulta[1] as string);
        return c ? json(200, comoAAsaasMostra(consulta[1] as string, c)) : json(404, {});
      }
      const estorno = /^\/v3\/payments\/([A-Za-z0-9_-]+)\/refund$/.exec(req.url ?? "");
      if (req.method === "POST" && estorno) {
        const id = estorno[1] as string;
        const c = asaas.cobrancas.get(id);
        if (!c) return json(404, {});
        const corpo = JSON.parse(texto) as { value: number; description: string };
        if (asaas.caiAntes.delete(id)) return req.socket.destroy();
        if (c.status !== "RECEIVED" || Math.round(corpo.value * 100) > c.valor) {
          return json(400, { errors: [{ code: "invalid_action", description: "Não é possível estornar esta cobrança" }] });
        }
        asaas.estornos.push({ id, value: corpo.value, description: corpo.description });
        Object.assign(c, { status: "REFUNDED", estornado: Math.round(corpo.value * 100) });
        if (asaas.caiDepois.delete(id)) return req.socket.destroy();
        return json(200, comoAAsaasMostra(id, c));
      }
      return json(404, {});
    });
  });
  await new Promise<void>((pronto) => servidor.listen(0, "127.0.0.1", pronto));
  raiz = `http://127.0.0.1:${(servidor.address() as AddressInfo).port}/v3`;
  await servico("select public.pagamento_ligar('sandbox', 'wh_ficticio_1', $1) as v", [createHash("sha256").update(TOKEN, "utf8").digest("hex")]);
});
afterAll(async () => {
  await new Promise((fim) => servidor.close(fim));
  await db.close();
});

// As funções do worker no banco de teste, com o papel da chave secreta do servidor.
async function servico<T>(sql: string, params: unknown[] = []): Promise<T> {
  await db.exec("set role service_role");
  try { return (await db.query<{ v: T }>(sql, params)).rows[0]?.v as T; } finally { await db.exec("reset role"); }
}
const banco: BancoDaDevolucao = {
  aEnviar: (limite) => servico("select public.devolucao_estornos_a_enviar($1) as v", [limite]),
  enviando: (id) => servico("select public.devolucao_estorno_enviando($1) as v", [id]),
  resultado: (id, resultado, motivo) => servico("select public.devolucao_estorno_resultado($1, $2, $3) as v", [id, resultado, motivo]),
  aConferir: (limite) => servico("select public.devolucao_estornos_a_conferir($1) as v", [limite]),
  conferido: (id, consulta) => servico("select public.devolucao_estorno_conferido($1, $2::jsonb) as v", [id, JSON.stringify(consulta)]),
};
const visitante = <T>(sql: string, params: unknown[]) => comoUsuario(db, null, async () => (await db.query<{ v: T }>(sql, params)).rows[0]?.v as T);
let sessoes = 0;
async function dono(): Promise<Sessao> {
  const s = { usuario: ids.dono, sessao: `4e800000-0000-4000-8000-${String(++sessoes).padStart(12, "0")}` };
  await comoUsuario(db, s, () => db.query("select public.selecionar_unidade($1)", [ids.lojaA]));
  return s;
}
const comoDono = async <T>(s: Sessao, sql: string, params: unknown[]) =>
  comoUsuario(db, s, async () => (await db.query<{ v: T }>(sql, params)).rows[0]?.v as T, { criarSessao: false });
const cliente = () => new ClienteAsaas(transporteHttp(raiz, 2_000, "Asaas"), CHAVE);

let pedidos = 0;
/** O visitante pede e paga pela Asaas (o link, o aviso e a reconsulta, com a cobrança guardada na "Asaas"); depois desiste e o Dono aprova. */
async function pagoDesistidoEAprovado() {
  const n = ++pedidos;
  const whatsapp = `4198855${String(n).padStart(4, "0")}`;
  const p = await visitante<{ codigo: string; total_centavos: number }>("select public.loja_pedir($1, $2, $3::jsonb, 'Cliente do Site', $4, $5) as v",
    [ids.organizacao, ids.lojaA, JSON.stringify([{ variante: cat.capa }]), whatsapp, `ponta:devolucao:${n}`]);
  await visitante("select public.loja_pagamento_pedir($1, $2, $3) as v", [ids.organizacao, p.codigo, whatsapp]);
  const lote = await servico<{ id: string; codigo: string }[]>("select public.pagamentos_a_criar(10) as v");
  const pagamento = lote.find((x) => x.codigo === p.codigo)?.id as string;
  const link = `lnk_ponta_${n}`;
  const cobranca = `pay_ponta_${n}`;
  await servico("select public.pagamento_link_registrar($1, $2, $3) as v", [pagamento, link, `https://sandbox.asaas.com/c/${link}`]);
  asaas.cobrancas.set(cobranca, { valor: p.total_centavos, link, status: "RECEIVED", estornado: 0 });
  await visitante("select public.pagamento_aviso_receber($1, $2::jsonb) as v", [TOKEN, JSON.stringify({
    id: `evt_ponta_${n}`, evento: "PAYMENT_RECEIVED", pagamento: cobranca, link, valor: p.total_centavos / 100, situacao: "RECEIVED" })]);
  expect(await servico("select public.pagamento_consulta_aplicar($1, $2::jsonb) as v",
    [`evt_ponta_${n}`, JSON.stringify({ situacao: "pago", valor_centavos: p.total_centavos, link, id_no_provedor: cobranca })])).toBe("confirmado");
  const desistencia = await visitante<{ devolucao: { numero: number } }>("select public.loja_arrependimento_pedir($1, $2, $3) as v", [ids.organizacao, p.codigo, whatsapp]);
  const devolucao = (await db.query<{ id: string }>("select id from public.loja_devolucoes where numero = $1", [desistencia.devolucao.numero])).rows[0]?.id as string;
  const s = await dono();
  expect(await comoDono(s, "select public.loja_devolucao_aprovar($1) as v", [devolucao])).toMatchObject({ situacao: "reembolso_aprovado" });
  return { ...p, whatsapp, pagamento, cobranca, devolucao, numero: desistencia.devolucao.numero, dono: s };
}
const situacaoDa = async (devolucao: string) => (await db.query<{ devolucao: string; fila: string; pagamento: string; divergencia: string | null }>(`
  select d.situacao as devolucao, f.situacao as fila, pg.situacao as pagamento, pg.divergencia
  from public.loja_devolucoes d join privado.devolucao_estornos_asaas f on f.devolucao_id = d.id join public.loja_pagamentos pg on pg.id = d.pagamento_id
  where d.id = $1`, [devolucao])).rows[0];

describe("de ponta a ponta, com o banco de teste e uma Asaas de mentira", () => {
  it("o gerente aprova; o worker consulta, pede o estorno do valor inteiro com o motivo e confere; a devolução fecha e o cliente vê reembolsada", async () => {
    const p = await pagoDesistidoEAprovado();
    expect(await rodada(banco, cliente())).toMatchObject({ enviados: 1, conferidos: 1, estornados: 1, falhas: 0, incertos: 0 });
    expect(asaas.estornos).toEqual([{ id: p.cobranca, value: 79, description: `Desistência nº ${p.numero} (art. 49 do CDC)` }]);
    expect(await situacaoDa(p.devolucao)).toEqual({ devolucao: "reembolsada", fila: "feito", pagamento: "estornado", divergencia: null });
    expect(await visitante("select public.loja_arrependimento_consultar($1, $2, $3) as v", [ids.organizacao, p.codigo, p.whatsapp]))
      .toMatchObject({ devolucao: { situacao: "reembolsada" } });
    expect(await rodada(banco, cliente())).toMatchObject({ enviados: 0, conferidos: 0 });
    expect(asaas.estornos).toHaveLength(1);
  });

  it("a resposta do estorno se perde (a Asaas estornou): incerto, e a conferência acha o estorno e fecha, sem pedir de novo", async () => {
    const p = await pagoDesistidoEAprovado();
    asaas.caiDepois.add(p.cobranca);
    const antes = asaas.estornos.length;
    expect(await rodada(banco, cliente())).toMatchObject({ enviados: 1, incertos: 1, conferidos: 1, estornados: 1 });
    expect(asaas.estornos).toHaveLength(antes + 1);
    expect(await situacaoDa(p.devolucao)).toEqual({ devolucao: "reembolsada", fila: "feito", pagamento: "estornado", divergencia: null });
  });

  it("a resposta se perde e a Asaas não estornou: incerto na conciliação, nada sai de novo sozinho; o Dono pede de novo e o worker consulta antes de estornar", async () => {
    const p = await pagoDesistidoEAprovado();
    asaas.caiAntes.add(p.cobranca);
    const antes = asaas.estornos.length;
    expect(await rodada(banco, cliente())).toMatchObject({ enviados: 1, incertos: 1, conferidos: 1, estornados: 0, divergencias: 1 });
    expect(await situacaoDa(p.devolucao)).toEqual({ devolucao: "reembolso_aprovado", fila: "incerto", pagamento: "pago",
      divergencia: "estorno da desistência sem resposta da Asaas: confira no painel antes de pedir de novo" });
    await db.query("update privado.devolucao_estornos_asaas set conferido_em = now() - interval '11 minutes' where devolucao_id = $1", [p.devolucao]);
    expect(await rodada(banco, cliente())).toMatchObject({ enviados: 0, conferidos: 1, estornados: 0, divergencias: 1 });
    expect(asaas.estornos).toHaveLength(antes);

    expect(await comoDono(p.dono, "select public.loja_devolucao_estorno_de_novo($1, $2) as v", [p.devolucao, "Conferido no painel: não estornou"])).toBe("pedido_de_novo");
    expect(await rodada(banco, cliente())).toMatchObject({ enviados: 1, conferidos: 1, estornados: 1 });
    expect(asaas.estornos).toHaveLength(antes + 1);
    expect(await situacaoDa(p.devolucao)).toEqual({ devolucao: "reembolsada", fila: "feito", pagamento: "estornado", divergencia: null });
  });

  it("a chave errada: a consulta antes não responde, nada é estornado e o estorno volta à fila", async () => {
    const p = await pagoDesistidoEAprovado();
    const errada = new ClienteAsaas(transporteHttp(raiz, 2_000, "Asaas"), "$aact_hmlg_000000000000OutraChaveFicticia00");
    expect(await rodada(banco, errada)).toMatchObject({ enviados: 0, falhas: 1 });
    expect((await situacaoDa(p.devolucao))?.fila).toBe("a_enviar");
    await db.query("update privado.devolucao_estornos_asaas set reservado_ate = null where devolucao_id = $1", [p.devolucao]);
    expect(await rodada(banco, cliente())).toMatchObject({ enviados: 1, estornados: 1 });
  });
});
