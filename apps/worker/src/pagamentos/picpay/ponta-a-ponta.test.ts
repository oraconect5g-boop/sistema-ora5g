// A PicPay, cobrança online, de ponta a ponta SEM credencial real (03/12/2026): o banco com todas as migrations (PGlite), o
// worker de verdade (o cliente da PicPay e o transporte HTTP) e um servidor local no papel da PicPay, que responde como a
// documentação oficial descreve (o token OAuth2, o POST /charge/pix, o GET /charge/{id} e o POST /charge/{id}/refund). O
// visitante pede; o worker liga, cria a cobrança; o QR aparece no pedido; o aviso chega com o token; a consulta confirma;
// o Dono pede o estorno e o worker devolve. Prova o fluxo; não prova a PicPay (isso é o ensaio no sandbox, com a credencial
// de teste do painel). Valores, credenciais e QR FICTÍCIOS.
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";

import type { PGlite } from "@electric-sql/pglite";
import { comoUsuario, criarBanco } from "@ora5g/banco/src/banco-de-teste.ts";
import { ids, montarCenario } from "@ora5g/banco/src/cenario.ts";
import { cat, montarCatalogo } from "@ora5g/banco/src/cenario-catalogo.ts";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { transporteHttp } from "../../connect/transporte.ts";
import { ClientePicPay } from "./cliente.ts";
import { ligar, rodada, type BancoDaPicPay } from "./processar.ts";

const CREDENCIAIS = { clientId: "client-id-ficticio-0001", clientSecret: "SegredoFicticioDoTeste0001" };
const TOKEN_DE_ACESSO = "ficticio-cabecalho.ficticio-corpo.ficticio-assinatura";
const TOKEN_DO_AVISO = "a45c2dee-0000-4000-8000-00000000ffff";
type Cobranca = { id: string; amount: number; expiration: number; status: string; transacao: string; refunded: number; qr: string };
// O que a "PicPay" guardou: as cobranças pelo merchantChargeId, os estornos pedidos e as que "caem" depois de criadas.
const picpay = { cobrancas: new Map<string, Cobranca>(), devolucoes: [] as { cobranca: string; amount: number }[], semResposta: new Set<string>(), tokens: 0 };
let db: PGlite;
let servidor: Server;
let raiz = "";

const resposta = (merchantChargeId: string, c: Cobranca) => ({
  merchantChargeId, id: c.id, chargeStatus: c.status, amount: c.amount - c.refunded, originalAmount: c.amount, refundedAmount: c.refunded,
  transactions: [{ paymentType: "PIX", amount: c.amount - c.refunded, originalAmount: c.amount, refundedAmount: c.refunded, transactionStatus: c.transacao,
    createdAt: "2026-12-03T11:50:21-03:00", updatedAt: "2026-12-03T11:50:21-03:00", transactionId: `tx-${c.id}`, errorMessage: null, credit: null, wallet: null,
    pix: { qrCode: c.qr, qrCodeBase64: "data:image/png;base64,RklDVElDSU8=" } }],
});

beforeAll(async () => {
  db = await criarBanco();
  await montarCenario(db);
  await montarCatalogo(db);
  await db.query("update public.produtos set publicar_online = true where id = any($1)", [[cat.produtoAparelho, cat.produtoCapa]]);
  servidor = createServer((req, res) => {
    let texto = "";
    req.on("data", (c: Buffer) => { texto += c.toString("utf8"); });
    req.on("end", () => {
      const corpo = texto ? JSON.parse(texto) as Record<string, unknown> : {};
      const json = (status: number, dados: unknown) => { res.writeHead(status, { "content-type": "application/json" }); res.end(JSON.stringify(dados)); };
      const caminho = req.url ?? "";
      if (req.method === "POST" && caminho === "/oauth2/token") {
        if (corpo.grant_type !== "client_credentials" || corpo.client_id !== CREDENCIAIS.clientId || corpo.client_secret !== CREDENCIAIS.clientSecret) {
          return json(401, { error: "invalid_client", error_description: "Invalid client or Invalid client credentials" });
        }
        picpay.tokens += 1;
        return json(200, { access_token: TOKEN_DE_ACESSO, expires_in: 300, token_type: "Bearer", scope: "ecommerce.acquirer.transactional" });
      }
      if (req.headers.authorization !== `Bearer ${TOKEN_DE_ACESSO}`) return json(401, { message: "Authorization token not found.", success: false });
      if (req.method === "POST" && caminho === "/api/v1/charge/pix") {
        const id = String(corpo.merchantChargeId);
        const t = (corpo.transactions as { paymentType: string; amount: number; pix: { expiration: number } }[])[0];
        if (picpay.cobrancas.has(id)) return json(422, { message: "merchantChargeId already used", success: false });
        if (corpo.paymentSource !== "GATEWAY" || !t || t.paymentType !== "PIX") return json(400, { message: "Bad Request", success: false });
        const c = { id: `pp-${picpay.cobrancas.size + 1}`, amount: t.amount, expiration: t.pix.expiration, status: "PRE_AUTHORIZED", transacao: "PENDING", refunded: 0,
          qr: `00020101021226940014COM.PICPAY.P2B-FICTICIO-${id}` };
        picpay.cobrancas.set(id, c);
        if (picpay.semResposta.delete(id)) return req.socket.destroy();
        return json(200, resposta(id, c));
      }
      const consulta = /^\/api\/v1\/charge\/([A-Za-z0-9-]+)$/.exec(caminho);
      if (req.method === "GET" && consulta) {
        const c = picpay.cobrancas.get(consulta[1] as string);
        return c ? json(200, resposta(consulta[1] as string, c)) : json(422, { message: "Transaction not found.", success: false, businessCode: "TRANSACTION_NOT_FOUND" });
      }
      const devolucao = /^\/api\/v1\/charge\/([A-Za-z0-9-]+)\/refund$/.exec(caminho);
      if (req.method === "POST" && devolucao) {
        const id = devolucao[1] as string;
        const c = picpay.cobrancas.get(id);
        if (!c) return json(422, { message: "Transaction not found.", success: false, businessCode: "TRANSACTION_NOT_FOUND" });
        picpay.devolucoes.push({ cobranca: id, amount: Number(corpo.amount) });
        if (c.status === "PRE_AUTHORIZED") Object.assign(c, { status: "CANCELED", transacao: "CANCELED" });
        else if (c.status === "PAID" && Number(corpo.amount) === c.amount) Object.assign(c, { status: "REFUNDED", transacao: "REFUNDED", refunded: c.amount });
        else return json(400, { message: "Bad Request", success: false });
        return json(200, resposta(id, c));
      }
      return json(404, {});
    });
  });
  await new Promise<void>((pronto) => servidor.listen(0, "127.0.0.1", pronto));
  raiz = `http://127.0.0.1:${(servidor.address() as AddressInfo).port}`;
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
const banco: BancoDaPicPay = {
  ligar: (ambiente, impressao) => servico("select public.picpay_ligar($1, $2) as v", [ambiente, impressao]),
  situacao: (pronta, motivo) => servico("select public.picpay_situacao($1, $2) as v", [pronta, motivo]),
  aCriar: (limite) => servico("select public.picpay_a_criar($1) as v", [limite]),
  cobrancaRegistrar: (id, noProvedor, copia) => servico("select public.picpay_cobranca_registrar($1, $2, $3) as v", [id, noProvedor, copia]),
  criacaoFalhou: (id, motivo, definitiva) => servico("select public.picpay_criacao_falhou($1, $2, $3) as v", [id, motivo, definitiva]),
  aConferir: (limite) => servico("select public.picpay_a_conferir($1) as v", [limite]),
  consultaAplicar: (id, consulta) => servico("select public.picpay_consulta_aplicar($1, $2::jsonb) as v", [id, JSON.stringify(consulta)]),
  aCancelar: (limite) => servico("select public.picpay_a_cancelar($1) as v", [limite]),
  cancelamentoFalhou: (id, motivo) => servico("select public.picpay_cancelamento_falhou($1, $2) as v", [id, motivo]),
  estornosAFazer: (limite) => servico("select public.picpay_estornos_a_fazer($1) as v", [limite]),
  estornoEnviando: (id) => servico("select public.picpay_estorno_enviando($1) as v", [id]),
  estornoResultado: (id, resultado, motivo) => servico("select public.picpay_estorno_resultado($1, $2, $3) as v", [id, resultado, motivo]),
};
const visitante = <T>(sql: string, params: unknown[]) => comoUsuario(db, null, async () => (await db.query<{ v: T }>(sql, params)).rows[0]?.v as T);
type Visao = { codigo: string; situacao: string; expira_em: string;
  pagamento: { situacao: string | null; provedor: string | null; picpay_disponivel: boolean; pix: string | null; pix_expira_em: string | null } };
const cliente = () => new ClientePicPay(transporteHttp(raiz, 2_000, "PicPay"), transporteHttp(`${raiz}/api/v1`, 2_000, "PicPay"), CREDENCIAIS);
let pedidos = 0;
async function pedirPelaPicPay() {
  const whatsapp = `4198766${String(++pedidos).padStart(4, "0")}`;
  const pedido = await visitante<Visao>("select public.loja_pedir($1, $2, $3::jsonb, 'Cliente do Site', $4, $5) as v",
    [ids.organizacao, ids.lojaA, JSON.stringify([{ variante: cat.capa }]), whatsapp, `ponta:picpay:${pedidos}`]);
  const visto = await visitante<Visao>("select public.loja_pagamento_pedir_picpay($1, $2, $3) as v", [ids.organizacao, pedido.codigo, whatsapp]);
  expect(visto.pagamento).toMatchObject({ provedor: "picpay", situacao: "criando", picpay_disponivel: true });
  const id = (await db.query<{ id: string }>("select pg.id from public.loja_pagamentos pg join public.loja_pedidos p on p.id = pg.pedido_id where p.codigo = $1",
    [pedido.codigo])).rows[0]?.id as string;
  return { codigo: pedido.codigo, whatsapp, pagamento: id };
}
const consultar = (p: { codigo: string; whatsapp: string }) => visitante<Visao>("select public.loja_pedido_consultar($1, $2, $3) as v", [ids.organizacao, p.codigo, p.whatsapp]);
const situacaoDo = async (pagamento: string) =>
  (await db.query<{ situacao: string; estorno_situacao: string | null }>("select situacao, estorno_situacao from public.loja_pagamentos where id = $1", [pagamento])).rows[0];

describe("de ponta a ponta, com o banco de teste e uma PicPay de mentira", () => {
  it("liga; o visitante pede; o worker cria o Pix e o QR aparece no pedido; o aviso com o token leva à consulta, que confirma; o Dono pede o estorno e o dinheiro volta", async () => {
    const pp = cliente();
    expect(await visitante<boolean>("select public.loja_picpay_disponivel() as v", [])).toBe(false);
    expect(await ligar(banco, pp, { ambiente: "sandbox", tokenDoAviso: TOKEN_DO_AVISO })).toBe("ligada");
    const p = await pedirPelaPicPay();

    expect(await rodada(banco, pp)).toMatchObject({ criadas: 1, conferidas: 1, falhas: 0 });
    const cobranca = picpay.cobrancas.get(p.pagamento) as Cobranca;
    expect(cobranca).toMatchObject({ amount: 7_900, status: "PRE_AUTHORIZED" });
    expect(cobranca.expiration).toBeGreaterThan(86_000);
    const visto = await consultar(p);
    expect(visto.pagamento).toMatchObject({ provedor: "picpay", situacao: "aguardando", pix: cobranca.qr });

    // A "PicPay" recebe o Pix e avisa (o site repassa ao banco o token do cabeçalho Authorization e os campos mínimos).
    Object.assign(cobranca, { status: "PAID", transacao: "PAID" });
    const AVISO = JSON.stringify({ id: "d65712a5-0000-4000-8000-0000000000e1", tipo: "TransactionUpdateMessage", data: "2026-12-03T11:30:04.157929932",
      cobranca: p.pagamento, situacao: "PAID" });
    const recusa = await comoUsuario(db, null, async () => {
      try { await db.query("select public.picpay_aviso_receber('token-errado-com-tamanho-suficiente-0000000000', $1::jsonb)", [AVISO]); return null; }
      catch (e) { return (e as { code?: string }).code; }
    });
    expect(recusa).toBe("42501");
    expect(await visitante<string>("select public.picpay_aviso_receber($1, $2::jsonb) as v", [TOKEN_DO_AVISO, AVISO])).toBe("guardado");
    expect(await rodada(banco, pp)).toMatchObject({ conferidas: 1, confirmadas: 1 });
    const pago = await consultar(p);
    expect(pago.pagamento).toMatchObject({ situacao: "pago", pix: null });
    expect(Date.parse(pago.expira_em)).toBeGreaterThan(Date.now() + 6 * 86_400_000);

    // O Dono pede o estorno (com a senha digitada há pouco); o worker consulta, marca enviando e devolve o valor inteiro.
    const dono = { usuario: ids.dono, sessao: "4e700000-0000-4000-8000-000000000001" };
    await comoUsuario(db, dono, () => db.query("select public.selecionar_unidade($1)", [ids.lojaA]));
    expect(await comoUsuario(db, dono, async () => (await db.query<{ v: string }>("select public.picpay_estorno_pedir($1, 'Cliente desistiu da compra') as v",
      [p.pagamento])).rows[0]?.v, { criarSessao: false })).toBe("pedido");
    expect(await rodada(banco, pp)).toMatchObject({ estornos_enviados: 1, estornadas: 1 });
    expect(picpay.devolucoes).toEqual([{ cobranca: p.pagamento, amount: 7_900 }]);
    expect(await situacaoDo(p.pagamento)).toEqual({ situacao: "estornado", estorno_situacao: null });
    expect(await rodada(banco, pp)).toMatchObject({ criadas: 0, conferidas: 0, estornos_enviados: 0 });
  });

  it("a criação sem resposta não cria outra às cegas: a tentativa seguinte consulta e acha; o pedido vencido sem pagamento tem a cobrança cancelada na PicPay", async () => {
    const pp = cliente();
    expect(await ligar(banco, pp, { ambiente: "sandbox", tokenDoAviso: TOKEN_DO_AVISO })).toBe("ligada");
    const p = await pedirPelaPicPay();
    picpay.semResposta.add(p.pagamento);
    expect(await rodada(banco, pp)).toMatchObject({ criadas: 0, falhas: 1 });
    expect(await situacaoDo(p.pagamento)).toEqual({ situacao: "criando", estorno_situacao: null });
    expect(await rodada(banco, pp)).toMatchObject({ criadas: 0, achadas: 1 });
    expect([...picpay.cobrancas.keys()].filter((k) => k === p.pagamento)).toHaveLength(1);
    expect((await consultar(p)).pagamento).toMatchObject({ situacao: "aguardando", pix: picpay.cobrancas.get(p.pagamento)?.qr });

    await db.query("update public.loja_pedidos set expira_em = now() - interval '1 minute' where codigo = $1", [p.codigo]);
    expect(await rodada(banco, pp)).toMatchObject({ canceladas: 1 });
    expect(picpay.cobrancas.get(p.pagamento)?.status).toBe("CANCELED");
    expect(picpay.devolucoes.at(-1)).toEqual({ cobranca: p.pagamento, amount: 7_900 });
    expect(await situacaoDo(p.pagamento)).toEqual({ situacao: "cancelado", estorno_situacao: null });
  });

  it("a credencial errada: não liga, o banco fica desligado com o motivo e o visitante não vê a PicPay", async () => {
    await db.query("update privado.picpay_configuracao set conferida_em = now() - interval '6 minutes'");
    const errada = new ClientePicPay(transporteHttp(raiz, 2_000, "PicPay"), transporteHttp(`${raiz}/api/v1`, 2_000, "PicPay"),
      { clientId: CREDENCIAIS.clientId, clientSecret: "OutroSegredoFicticio000001" });
    expect(await ligar(banco, errada, { ambiente: "sandbox", tokenDoAviso: TOKEN_DO_AVISO })).toEqual({ falha: "a PicPay recusou as credenciais (401)" });
    expect(await visitante<boolean>("select public.loja_picpay_disponivel() as v", [])).toBe(false);
    expect((await db.query("select pronta, motivo from privado.picpay_configuracao")).rows).toEqual([{ pronta: false, motivo: "a PicPay recusou as credenciais (401)" }]);
  });
});
