// PicPay, cobrança online (03/12/2026; ORA-PAY-014, ORA-ONLINE-002, ORA-PAY-003, a parte do provedor do ORA-PAY-008 e o
// recebido pelo site por provedor no ORA-REPORT-005; migration 20261203203620_picpay_cobranca_online): o pedido do site pago
// pelo Pix da API de e-commerce da PicPay, ao lado da Asaas e sem misturar as duas. O visitante pede; o worker cria a
// cobrança, confere (o aviso nunca confirma: só a consulta), cancela e estorna (o estorno, só com o pedido do Dono); o
// incerto vira divergência; o financeiro vê cada provedor à parte. Token, cobranças e valores FICTÍCIOS; cada teste numa
// transação desfeita.
import { createHash, randomUUID } from "node:crypto";

import type { PGlite } from "@electric-sql/pglite";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { amrDaSenha, comoUsuario, criarBanco, reversao, type Amr, type Sessao } from "./banco-de-teste";
import { ids, montarCenario } from "./cenario";
import { cat, montarCatalogo } from "./cenario-catalogo";

const TOKEN = "token-ficticio-do-aviso-da-picpay-0123456789abcdef";
const IMPRESSAO = createHash("sha256").update(TOKEN, "utf8").digest("hex");
const IMPRESSAO_ASAAS = createHash("sha256").update("token-ficticio-do-aviso-da-asaas-0123456789abcdef", "utf8").digest("hex");
/** Um Pix copia e cola FICTÍCIO (só a forma: texto visível, sem chave nem valor de verdade). */
const COPIA = "00020101021226870014br.gov.bcb.pix2565pix.ficticio.invalid/qr/v2/cobv/teste-0000000000000000005204000053039865802BR5915LOJA FICTICIA6009CURITIBA62070503***6304ABCD";
const MIGRATION = "20261203203620_picpay_cobranca_online.sql";
const INCERTO = "estorno sem resposta da PicPay: confira no painel antes de pedir de novo";

let db: PGlite;
beforeAll(async () => {
  db = await criarBanco();
  await montarCenario(db);
  await montarCatalogo(db);
});
beforeEach(async () => {
  await db.exec("begin");
  await db.query("update public.produtos set publicar_online = true where id = any($1)", [[cat.produtoAparelho, cat.produtoCapa]]);
});
afterEach(async () => { await db.exec("rollback"); });
afterAll(async () => { await db.close(); });

let sessoes = 0;
let chaves = 0;
let whatsapps = 0;
const chave = (p: string) => `${p}:picpay:${String(++chaves).padStart(5, "0")}`;
const novoWhatsapp = () => `419877${String(++whatsapps).padStart(5, "0")}`;
async function erroDe(acao: () => Promise<unknown>): Promise<string | null> {
  await db.exec("savepoint tentativa");
  try {
    await acao();
    await db.exec("release savepoint tentativa");
    return null;
  } catch (e) {
    await db.exec("rollback to savepoint tentativa");
    await db.exec("release savepoint tentativa");
    return (e as { code?: string }).code ?? "sem-codigo";
  }
}
async function naLoja(usuario: string, unidade: string, amr?: Amr): Promise<Sessao> {
  const s = { usuario, sessao: `4e300000-0000-4000-8000-${String(++sessoes).padStart(12, "0")}`, ...(amr ? { amr } : {}) };
  await comoUsuario(db, s, () => db.query("select public.selecionar_unidade($1)", [unidade]));
  return s;
}
const como = <T>(s: Sessao, sql: string, params: unknown[] = []) =>
  comoUsuario(db, s, async () => (await db.query<{ v: T }>(sql, params)).rows[0]?.v as T, { criarSessao: false });
const recusaA = (s: Sessao, sql: string, params: unknown[] = []) => comoUsuario(db, s, () => erroDe(() => db.query(sql, params)), { criarSessao: false });
type Pagamento = {
  disponivel: boolean; situacao: string | null; link: string | null; valor_centavos: number | null; pago_em: string | null;
  provedor: string | null; picpay_disponivel: boolean; pix: string | null; pix_expira_em: string | null;
};
type Pedido = { codigo: string; situacao: string; expira_em: string; total_centavos: number; pagamento: Pagamento };
/** Um pedido do site (o visitante), com o WhatsApp dele. */
async function pedido(itens: string[] = [cat.capa], loja = ids.lojaA) {
  const whatsapp = novoWhatsapp();
  const p = await comoUsuario(db, null, async () => (await db.query<{ v: Pedido }>("select public.loja_pedir($1, $2, $3::jsonb, $4, $5, $6) as v",
    [ids.organizacao, loja, JSON.stringify(itens.map((v) => ({ variante: v }))), "Cliente do Site", whatsapp, chave("p")])).rows[0]?.v as Pedido);
  return { ...p, whatsapp };
}
const visitante = <T>(sql: string, params: unknown[]) => comoUsuario(db, null, async () => (await db.query<{ v: T }>(sql, params)).rows[0]?.v as T);
const recusaAoVisitante = (sql: string, params: unknown[]) => comoUsuario(db, null, () => erroDe(() => db.query(sql, params)));
const PEDIR = "select public.loja_pagamento_pedir_picpay($1, $2, $3) as v";
const pedir = (p: { codigo: string; whatsapp: string }) => visitante<Pedido | null>(PEDIR, [ids.organizacao, p.codigo, p.whatsapp]);
const consultar = (p: { codigo: string; whatsapp: string }) =>
  visitante<Pedido | null>("select public.loja_pedido_consultar($1, $2, $3) as v", [ids.organizacao, p.codigo, p.whatsapp]);
const DISPONIVEL = "select public.loja_picpay_disponivel() as v";
const AVISO = "select public.picpay_aviso_receber($1, $2::jsonb) as v";
const avisar = (aviso: Record<string, unknown>, token = TOKEN) => visitante<string>(AVISO, [token, JSON.stringify(aviso)]);
/** O worker da PicPay (a chave secreta do servidor). */
async function servico<T>(sql: string, params: unknown[] = []): Promise<T> {
  await db.exec("set role service_role");
  try { return (await db.query<{ v: T }>(sql, params)).rows[0]?.v as T; } finally { await db.exec("reset role"); }
}
async function recusaAoServico(sql: string, params: unknown[] = []) {
  await db.exec("set role service_role");
  try { return await erroDe(() => db.query(sql, params)); } finally { await db.exec("reset role"); }
}
const ligar = () => servico<boolean>("select public.picpay_ligar('sandbox', $1) as v", [IMPRESSAO]);
const ligarAsaas = () => servico<boolean>("select public.pagamento_ligar('sandbox', 'wh_ficticio_1', $1) as v", [IMPRESSAO_ASAAS]);
type ACriar = { id: string; cobranca: string; valor_centavos: number; tentativa: number; codigo: string; validade_segundos: number };
const aCriar = () => servico<ACriar[]>("select public.picpay_a_criar(10) as v");
const registrar = (id: string, noProvedor: string, copia = COPIA) =>
  servico<string>("select public.picpay_cobranca_registrar($1, $2, $3) as v", [id, noProvedor, copia]);
type AConferir = { id: string; cobranca: string; valor_centavos: number; situacao: string };
const aConferir = () => servico<AConferir[]>("select public.picpay_a_conferir(50) as v");
type Consulta = {
  cobranca: string; id_no_provedor: string; valor_centavos: number; estornado_centavos: number; situacao: string;
  motivo?: string | null; status?: string | null;
};
const APLICAR = "select public.picpay_consulta_aplicar($1, $2::jsonb) as v";
const aplicar = (pagamento: string, consulta: Consulta) => servico<string>(APLICAR, [pagamento, JSON.stringify(consulta)]);
const STATUS: Record<string, string> = { pago: "PAID", pendente: "PRE_AUTHORIZED", cancelado: "CANCELED", estornado: "REFUNDED" };
const consultaDe = (p: { pagamento: string; noProvedor: string }, situacao: string, mais: Partial<Consulta> = {}): Consulta =>
  ({ cobranca: p.pagamento, id_no_provedor: p.noProvedor, valor_centavos: 7_900, estornado_centavos: 0, situacao, status: STATUS[situacao] ?? null, ...mais });
const idDoPedido = async (codigo: string) => (await db.query<{ id: string }>("select id from public.loja_pedidos where codigo = $1", [codigo])).rows[0]?.id as string;
const pagamentoDo = async (codigo: string) => (await db.query<Record<string, unknown>>(
  "select pg.* from public.loja_pagamentos pg join public.loja_pedidos p on p.id = pg.pedido_id where p.codigo = $1", [codigo])).rows[0];
/** A cobrança da PicPay criada: ligada, o visitante pediu, o worker criou a cobrança. */
async function aguardando(noProvedor: string, itens: string[] = [cat.capa]) {
  const p = await pedido(itens);
  await pedir(p);
  const item = (await aCriar()).find((x) => x.codigo === p.codigo) as ACriar;
  expect(await registrar(item.id, noProvedor)).toBe("registrado");
  return { ...p, pagamento: item.id, noProvedor };
}
/** O pedido pago pela PicPay (a consulta confirmou). */
async function pago(noProvedor: string) {
  const p = await aguardando(noProvedor);
  expect(await aplicar(p.pagamento, consultaDe(p, "pago"))).toBe("confirmado");
  return p;
}
/** A loja cancela o pedido (o Dono); devolve o código do erro, ou nulo. */
async function cancelarPedido(codigo: string) {
  const dono = await naLoja(ids.dono, ids.lojaA);
  return recusaA(dono, "select public.loja_pedido_cancelar($1, 'Cliente desistiu')", [await idDoPedido(codigo)]);
}
const ESTORNO = "select public.picpay_estorno_pedir($1, $2) as v";
const aFazer = () => servico<unknown[]>("select public.picpay_estornos_a_fazer(10) as v");
const ENVIANDO = "select public.picpay_estorno_enviando($1) as v";
const RESULTADO = "select public.picpay_estorno_resultado($1, $2, $3) as v";

describe("a PicPay desligada e o ligar", () => {
  it("sem as chaves (sem ligar), o pedido não mostra a PicPay e pedir é recusado (OR049); ligar só pelo worker e com dados válidos; sem resposta por 5 minutos, desliga sozinha", async () => {
    const p = await pedido();
    expect((await consultar(p))?.pagamento).toEqual({ disponivel: false, situacao: null, link: null, valor_centavos: null, pago_em: null,
      provedor: null, picpay_disponivel: false, pix: null, pix_expira_em: null });
    expect(await visitante<boolean>(DISPONIVEL, [])).toBe(false);
    expect(await recusaAoVisitante(PEDIR, [ids.organizacao, p.codigo, p.whatsapp])).toBe("OR049");
    // A rodada que diz "respondeu" sem ter ligado (sem o ambiente) não liga.
    expect(await servico("select public.picpay_situacao(true, null) as v")).toBe(true);
    expect(await visitante<boolean>(DISPONIVEL, [])).toBe(false);
    expect(await recusaAoVisitante("select public.picpay_ligar('sandbox', $1)", [IMPRESSAO])).toBe("42501");
    for (const [ambiente, impressao] of [["teste", IMPRESSAO], ["sandbox", "abc"], [null, IMPRESSAO]]) {
      expect(await recusaAoServico("select public.picpay_ligar($1, $2)", [ambiente, impressao]), String(ambiente)).toBe("22023");
    }
    expect(await ligar()).toBe(true);
    expect(await visitante<boolean>(DISPONIVEL, [])).toBe(true);
    expect((await consultar(p))?.pagamento).toMatchObject({ disponivel: false, picpay_disponivel: true, provedor: null });
    // Sem a resposta do worker por mais de 5 minutos, desliga sozinha; a rodada que responde liga de novo.
    await db.query("update privado.picpay_configuracao set conferida_em = now() - interval '6 minutes'");
    expect(await visitante<boolean>(DISPONIVEL, [])).toBe(false);
    expect(await servico("select public.picpay_situacao(true, null) as v")).toBe(true);
    expect(await visitante<boolean>(DISPONIVEL, [])).toBe(true);
    // A PicPay não respondeu: desliga na hora, com o motivo.
    expect(await servico("select public.picpay_situacao(false, 'a PicPay não respondeu ao token') as v")).toBe(true);
    expect(await visitante<boolean>(DISPONIVEL, [])).toBe(false);
    expect(await recusaAoServico("select public.picpay_situacao(false, '  ')")).toBe("22023");
    expect(await recusaAoServico("select public.picpay_situacao(null, 'sem resposta')")).toBe("22023");
  });
});

describe("o visitante pede para pagar pela PicPay", () => {
  it("com o código e o WhatsApp: o pagamento a criar, da PicPay e do valor do pedido; repetir não cria outro, nem a Asaas no mesmo pedido; o par errado não acha", async () => {
    await ligar();
    await ligarAsaas();
    const p = await pedido([cat.capa, cat.capa]);
    expect((await pedir(p))?.pagamento).toEqual({ disponivel: true, situacao: "criando", link: null, valor_centavos: 7_900 * 2, pago_em: null,
      provedor: "picpay", picpay_disponivel: true, pix: null, pix_expira_em: null });
    expect((await pedir(p))?.pagamento.situacao).toBe("criando");
    const pelaAsaas = await visitante<Pedido | null>("select public.loja_pagamento_pedir($1, $2, $3) as v", [ids.organizacao, p.codigo, p.whatsapp]);
    expect(pelaAsaas?.pagamento.provedor).toBe("picpay");
    expect((await db.query("select count(*)::int as n from public.loja_pagamentos")).rows).toEqual([{ n: 1 }]);
    expect(await pedir({ codigo: p.codigo, whatsapp: "41900000000" })).toBeNull();
    expect(await pedir({ codigo: "AAAAAA", whatsapp: p.whatsapp })).toBeNull();
  });

  it("o pedido vencido, perto de vencer (menos de 5 minutos) ou cancelado não se paga pela PicPay (OR050)", async () => {
    await ligar();
    const vencido = await pedido();
    await db.query("update public.loja_pedidos set expira_em = now() - interval '1 minute' where codigo = $1", [vencido.codigo]);
    expect(await recusaAoVisitante(PEDIR, [ids.organizacao, vencido.codigo, vencido.whatsapp])).toBe("OR050");
    const quase = await pedido();
    await db.query("update public.loja_pedidos set expira_em = now() + interval '4 minutes' where codigo = $1", [quase.codigo]);
    expect(await recusaAoVisitante(PEDIR, [ids.organizacao, quase.codigo, quase.whatsapp])).toBe("OR050");
    const cancelado = await pedido();
    expect(await cancelarPedido(cancelado.codigo)).toBeNull();
    expect(await recusaAoVisitante(PEDIR, [ids.organizacao, cancelado.codigo, cancelado.whatsapp])).toBe("OR050");
  });
});

describe("o worker cria a cobrança na PicPay", () => {
  it("as cobranças a criar vêm reservadas, com a cobrança (o id do pagamento), o código e a validade; a Asaas não pega; o QR registrado aparece na visão do pedido só enquanto vale", async () => {
    await ligar();
    await ligarAsaas();
    const p = await pedido();
    await pedir(p);
    expect(await servico("select public.pagamentos_a_criar(10) as v")).toEqual([]);
    const lote = await aCriar();
    expect(lote).toHaveLength(1);
    const item = lote[0] as ACriar;
    expect(item).toMatchObject({ cobranca: item.id, valor_centavos: 7_900, tentativa: 1, codigo: p.codigo, validade_segundos: 86_400 });
    expect(await aCriar()).toEqual([]);
    expect(await registrar(item.id, "pp_cria_1")).toBe("registrado");
    expect(await registrar(item.id, "pp_cria_1")).toBe("repetido");
    expect(await recusaAoServico("select public.picpay_cobranca_registrar($1, 'pp_cria_2', $2)", [item.id, COPIA])).toBe("P0002");
    expect(await recusaAoServico("select public.picpay_cobranca_registrar($1, 'pp_cria_1', 'curto')", [item.id])).toBe("22023");
    expect(await recusaAoServico("select public.picpay_cobranca_registrar($1, 'pp com espaço', $2)", [item.id, COPIA])).toBe("22023");
    expect(await pagamentoDo(p.codigo)).toMatchObject({ provedor: "picpay", situacao: "aguardando", link_id: item.id, link_url: null,
      id_no_provedor: "pp_cria_1", pix_copia_e_cola: COPIA });
    const visto = (await consultar(p))?.pagamento;
    expect(visto).toMatchObject({ provedor: "picpay", situacao: "aguardando", link: null, pix: COPIA });
    expect(visto?.pix_expira_em).not.toBeNull();
    // O QR vencido some da visão do pedido.
    await db.query("update public.loja_pagamentos set pix_expira_em = now() - interval '1 second' where id = $1", [item.id]);
    expect((await consultar(p))?.pagamento).toMatchObject({ situacao: "aguardando", pix: null, pix_expira_em: null });
  });

  it("a validade máxima do QR na configuração vale para a cobrança; o pedido a menos de 1 minuto de vencer não se cria", async () => {
    await ligar();
    await db.query("update privado.picpay_configuracao set validade_maxima_do_qr = interval '30 minutes'");
    const p = await pedido();
    await pedir(p);
    const [item] = await aCriar();
    expect(item?.validade_segundos).toBe(1_800);
    expect(await registrar(item?.id as string, "pp_validade")).toBe("registrado");
    expect((await db.query<{ v: boolean }>("select pix_expira_em = now() + interval '30 minutes' as v from public.loja_pagamentos where id = $1",
      [item?.id])).rows[0]?.v).toBe(true);
    const tarde = await pedido();
    await pedir(tarde);
    await db.query("update public.loja_pedidos set expira_em = now() + interval '50 seconds' where codigo = $1", [tarde.codigo]);
    expect(await aCriar()).toEqual([]);
  });

  it("a falha volta para a fila; a recusa da PicPay para de vez; sem motivo, recusada", async () => {
    await ligar();
    const p = await pedido();
    await pedir(p);
    const [item] = await aCriar();
    const FALHOU = "select public.picpay_criacao_falhou($1, $2, $3) as v";
    expect(await servico(FALHOU, [item?.id, "tempo esgotado", false])).toBe("criando");
    expect((await aCriar())[0]).toMatchObject({ id: item?.id, cobranca: item?.id, tentativa: 2 });
    expect(await recusaAoServico(FALHOU, [item?.id, "  ", false])).toBe("22023");
    expect(await servico(FALHOU, [item?.id, "recusada pela PicPay: 422", true])).toBe("falhou");
    expect(await aCriar()).toEqual([]);
    expect(await recusaAoServico(FALHOU, [item?.id, "de novo", false])).toBe("P0002");
    expect((await consultar(p))?.pagamento.situacao).toBe("falhou");
  });
});

describe("o aviso da PicPay", () => {
  it("só passa com o token conferido; guardado uma vez; fora do formato, recusado; o aviso de cobrança que não é daqui se conclui sozinho", async () => {
    const aviso = { id: "evt-ficticio-1", tipo: "TransactionUpdateMessage", data: "2026-12-03T12:00:00Z", cobranca: randomUUID(), situacao: "PAID" };
    expect(await recusaAoVisitante(AVISO, [TOKEN, JSON.stringify(aviso)])).toBe("42501");
    await ligar();
    expect(await recusaAoVisitante(AVISO, ["token-errado-com-tamanho-suficiente-0000000000", JSON.stringify(aviso)])).toBe("42501");
    expect(await recusaAoVisitante(AVISO, ["curto", JSON.stringify(aviso)])).toBe("42501");
    expect(await avisar(aviso)).toBe("guardado");
    expect(await avisar(aviso)).toBe("repetido");
    expect(await avisar({ ...aviso, situacao: "REFUNDED" })).toBe("guardado");
    for (const ruim of [{ ...aviso, cobranca: "com espaço" }, { ...aviso, situacao: 1 }, { ...aviso, id: "x".repeat(101) }, { ...aviso, tipo: ["a"] }]) {
      expect(await recusaAoVisitante(AVISO, [TOKEN, JSON.stringify(ruim)]), JSON.stringify(ruim).slice(0, 50)).toBe("22023");
    }
    expect(await recusaAoVisitante(AVISO, [TOKEN, "[]"])).toBe("22023");
    expect(await avisar({ id: "evt-ficticio-2", tipo: "TransactionUpdateMessage" })).toBe("guardado");
    // A conferência conclui o aviso de cobrança desconhecida e o sem cobrança, sem pegar pagamento nenhum.
    expect(await aConferir()).toEqual([]);
    expect((await db.query("select resultado, count(*)::int as n from privado.picpay_avisos group by resultado order by resultado")).rows)
      .toEqual([{ resultado: "cobranca_desconhecida", n: 2 }, { resultado: "sem_cobranca", n: 1 }]);
  });

  it("o aviso de um pagamento daqui ainda sem cobrança: esperando a criação, fica na fila; depois da falha definitiva, vira divergência", async () => {
    await ligar();
    const p = await pedido();
    await pedir(p);
    const [item] = await aCriar();
    expect(await avisar({ cobranca: item?.id, situacao: "PAID" })).toBe("guardado");
    expect(await aConferir()).toEqual([]);
    expect((await db.query("select count(*)::int as n from privado.picpay_avisos where processado_em is null")).rows).toEqual([{ n: 1 }]);
    expect(await servico("select public.picpay_criacao_falhou($1, 'recusada pela PicPay: 422', true) as v", [item?.id])).toBe("falhou");
    expect(await aConferir()).toEqual([]);
    expect(await pagamentoDo(p.codigo)).toMatchObject({ situacao: "falhou",
      divergencia: "aviso da PicPay de uma cobrança que o sistema não registrou: confira no painel da PicPay" });
    expect((await db.query("select resultado from privado.picpay_avisos")).rows).toEqual([{ resultado: "cobranca_desconhecida" }]);
  });
});

describe("a consulta confirma (o aviso nunca confirma)", () => {
  it("o pago confirma, guarda o pedido e as reservas por 7 dias, tira o QR da visão e não se cancela (OR048); o mesmo pago de novo não muda nada; o aviso se conclui", async () => {
    await ligar();
    const p = await aguardando("pp_pago");
    expect(await avisar({ id: "evt-pago", tipo: "TransactionUpdateMessage", cobranca: p.pagamento, situacao: "PAID" })).toBe("guardado");
    expect(await aConferir()).toEqual([{ id: p.pagamento, cobranca: p.pagamento, valor_centavos: 7_900, situacao: "aguardando" }]);
    expect(await aConferir()).toEqual([]);
    expect(await aplicar(p.pagamento, consultaDe(p, "pago"))).toBe("confirmado");
    expect(await aplicar(p.pagamento, consultaDe(p, "pago"))).toBe("ja_registrado");
    const datas = (await db.query<{ pedido: boolean; reserva: boolean; estoque: boolean }>(`
      select (p.expira_em between now() + interval '7 days' - interval '1 minute' and now() + interval '7 days') as pedido,
        bool_and(r.expira_em = p.expira_em) as reserva, bool_and(er.expira_em = p.expira_em) as estoque
      from public.loja_pedidos p join public.loja_reservas r on r.pedido_id = p.id join public.estoque_reservas er on er.id = r.estoque_reserva_id
      where p.codigo = $1 group by p.expira_em`, [p.codigo])).rows[0];
    expect(datas).toEqual({ pedido: true, reserva: true, estoque: true });
    expect(await consultar(p)).toMatchObject({ convites_verificados:true, pagamento:{ provedor: "picpay", situacao: "pago", pix: null, pix_expira_em: null } });
    expect(await pagamentoDo(p.codigo)).toMatchObject({ situacao: "pago", estornado_centavos: 0, situacao_no_provedor: "PAID",
      valor_liquido_centavos: null, divergencia: null });
    expect((await db.query("select resultado from privado.picpay_avisos")).rows).toEqual([{ resultado: "confirmado" }]);
    expect(await cancelarPedido(p.codigo)).toBe("OR048");
  });

  it("o que não fecha vira divergência sem mudar a situação: outra cobrança na resposta, o valor, a situação desconhecida com o motivo; a consulta de outro pagamento e fora da forma são recusadas", async () => {
    await ligar();
    const p = await aguardando("pp_div");
    expect(await aplicar(p.pagamento, consultaDe(p, "pago", { id_no_provedor: "pp_outro" }))).toBe("divergencia");
    expect(await pagamentoDo(p.codigo)).toMatchObject({ situacao: "aguardando", divergencia: "a PicPay respondeu outra cobrança: confira no painel da PicPay" });
    expect(await aplicar(p.pagamento, consultaDe(p, "pago", { valor_centavos: 7_800 }))).toBe("divergencia");
    expect(await pagamentoDo(p.codigo)).toMatchObject({ situacao: "aguardando", divergencia: "o valor da cobrança na PicPay é outro" });
    const motivos = [["contestacao", "contestação (chargeback) na PicPay: não entregue nem cancele sem conferir"],
      ["recusada", "a PicPay recusou a cobrança: confira no painel da PicPay"], [null, "a PicPay respondeu uma situação que o sistema não conhece"]] as const;
    for (const [motivo, texto] of motivos) {
      expect(await aplicar(p.pagamento, consultaDe(p, "desconhecida", { motivo, status: "CHARGEBACK" })), String(motivo)).toBe("situacao_desconhecida");
      expect(await pagamentoDo(p.codigo)).toMatchObject({ situacao: "aguardando", divergencia: texto });
    }
    expect(await aplicar(p.pagamento, consultaDe(p, "pendente"))).toBe("pendente");
    expect((await pagamentoDo(p.codigo))?.situacao).toBe("aguardando");
    const outro = await aguardando("pp_div_2");
    expect(await recusaAoServico(APLICAR, [p.pagamento, JSON.stringify(consultaDe(outro, "pago"))])).toBe("22023");
    const ruins: unknown[] = [{ situacao: "pago" }, consultaDe(p, "paga"), consultaDe(p, "pago", { valor_centavos: -1 }),
      consultaDe(p, "desconhecida", { motivo: "outro" }), consultaDe(p, "pago", { status: "pago minúsculo" }), consultaDe(p, "pago", { id_no_provedor: "" })];
    for (const ruim of ruins) {
      expect(await recusaAoServico(APLICAR, [p.pagamento, JSON.stringify(ruim)]), JSON.stringify(ruim).slice(0, 60)).toBe("22023");
    }
    expect(await recusaAoServico(APLICAR, [randomUUID(), JSON.stringify(consultaDe(p, "pago"))])).toBe("P0002");
  });

  it("o pago depois de o pedido vencer fica pago, vira divergência e não estende o pedido; o pago depois do cancelado é divergência", async () => {
    await ligar();
    const p = await aguardando("pp_tarde");
    await db.query("update public.loja_pedidos set expira_em = now() - interval '1 minute' where codigo = $1", [p.codigo]);
    expect(await aplicar(p.pagamento, consultaDe(p, "pago"))).toBe("confirmado");
    expect(await pagamentoDo(p.codigo)).toMatchObject({ situacao: "pago", divergencia: "pago depois de o pedido vencer ou ser cancelado" });
    expect((await db.query<{ v: boolean }>("select expira_em <= now() as v from public.loja_pedidos where codigo = $1", [p.codigo])).rows[0]?.v).toBe(true);
    const c = await aguardando("pp_canc_pago");
    expect(await aplicar(c.pagamento, consultaDe(c, "cancelado"))).toBe("cancelado");
    expect(await aplicar(c.pagamento, consultaDe(c, "pago"))).toBe("divergencia");
    expect(await pagamentoDo(c.codigo)).toMatchObject({ situacao: "cancelado", divergencia: "pago depois de o pagamento ser cancelado" });
    expect(await consultar(c)).toMatchObject({situacao:"reservado", convites_verificados:false, pagamento:{situacao:"cancelado"}});
    expect(JSON.stringify(await consultar(c))).not.toContain("pago depois de o pagamento ser cancelado");
    const i = await aguardando("pp_reserva_inativa");
    await db.query("select privado.encerrar_reserva(r.estoque_reserva_id,'liberada') from public.loja_reservas r where r.pedido_id=$1", [await idDoPedido(i.codigo)]);
    expect(await aplicar(i.pagamento, consultaDe(i, "pago"))).toBe("confirmado");
    expect(await pagamentoDo(i.codigo)).toMatchObject({situacao:"pago", divergencia:"pago depois de o pedido vencer ou ser cancelado"});
    expect(await consultar(i)).toMatchObject({situacao:"reservado", convites_verificados:false, pagamento:{situacao:"pago"}});
    expect(JSON.stringify(await consultar(i))).not.toContain("divergencia");
  });

  it("a conferência sem aviso: o que espera, a cada minuto até um dia depois do QR; o pago, a cada 6 horas por 30 dias", async () => {
    await ligar();
    const esperando = await aguardando("pp_per_1");
    const pagoP = await pago("pp_per_2");
    const conferidos = async () => (await aConferir()).map((x) => x.id).sort();
    expect(await conferidos()).toEqual([esperando.pagamento]);
    expect(await conferidos()).toEqual([]);
    const passar = (id: string, conferido: string, mais = "") =>
      db.query(`update public.loja_pagamentos set reservado_ate = null, conferido_em = now() - interval '${conferido}'${mais} where id = $1`, [id]);
    await passar(esperando.pagamento, "2 minutes");
    await passar(pagoP.pagamento, "5 hours");
    expect(await conferidos()).toEqual([esperando.pagamento]);
    await passar(esperando.pagamento, "30 seconds");
    await passar(pagoP.pagamento, "7 hours");
    expect(await conferidos()).toEqual([pagoP.pagamento]);
    await passar(esperando.pagamento, "2 minutes", ", pix_expira_em = now() - interval '25 hours'");
    await passar(pagoP.pagamento, "7 hours", ", pago_em = now() - interval '31 days'");
    expect(await conferidos()).toEqual([]);
  });
});

describe("o cancelamento na PicPay", () => {
  it("o pedido cancelado ou vencido sem pagamento: a cobrança vai para a fila (reservada por 3 minutos); a consulta cancelada a tira; a falha espera e, depois do QR, vira divergência; o sem cobrança cancela na hora; o pago e a Asaas não entram", async () => {
    await ligar();
    const cancelado = await aguardando("pp_c1");
    expect(await cancelarPedido(cancelado.codigo)).toBeNull();
    const semCobranca = await pedido();
    await pedir(semCobranca);
    await db.query("update public.loja_pedidos set expira_em = now() - interval '1 minute' where codigo = $1", [semCobranca.codigo]);
    const pagoP = await pago("pp_c2");
    await db.query("update public.loja_pedidos set expira_em = now() - interval '1 minute' where codigo = $1", [pagoP.codigo]);
    expect(await servico("select public.picpay_a_cancelar(20) as v")).toEqual([{ id: cancelado.pagamento, cobranca: cancelado.pagamento, valor_centavos: 7_900 }]);
    expect((await pagamentoDo(semCobranca.codigo))?.situacao).toBe("cancelado");
    expect(await servico("select public.picpay_a_cancelar(20) as v")).toEqual([]);
    expect(await servico("select public.pagamentos_a_desativar(20) as v")).toEqual([]);
    const FALHOU = "select public.picpay_cancelamento_falhou($1, 'tempo esgotado') as v";
    expect(await servico(FALHOU, [cancelado.pagamento])).toBe("aguardando");
    expect(await pagamentoDo(cancelado.codigo)).toMatchObject({ situacao: "aguardando", divergencia: null, ultima_falha: "tempo esgotado" });
    await db.query("update public.loja_pagamentos set pix_expira_em = now() - interval '1 minute' where id = $1", [cancelado.pagamento]);
    expect(await servico(FALHOU, [cancelado.pagamento])).toBe("aguardando");
    expect((await pagamentoDo(cancelado.codigo))?.divergencia).toBe("não deu para cancelar a cobrança na PicPay: confira no painel da PicPay");
    expect(await aplicar(cancelado.pagamento, consultaDe(cancelado, "cancelado"))).toBe("cancelado");
    expect((await pagamentoDo(cancelado.codigo))?.link_desativado_em).not.toBeNull();
    expect(await servico("select public.picpay_a_cancelar(20) as v")).toEqual([]);
    expect(await recusaAoServico(FALHOU, [pagoP.pagamento])).toBe("P0002");
    expect((await pagamentoDo(pagoP.codigo))?.situacao).toBe("pago");
  });
});

describe("o estorno pela PicPay, só com o pedido do Dono", () => {
  it("só o Dono, com a senha digitada há pouco (OR033) e o motivo; só o pago pela PicPay; pedir de novo enquanto está pedido não duplica; fica na auditoria", async () => {
    await ligar();
    const p = await pago("pp_e1");
    expect(await recusaA(await naLoja(ids.vendedorA, ids.lojaA), ESTORNO, [p.pagamento, "Cliente desistiu"])).toBe("42501");
    expect(await recusaA(await naLoja(ids.gerenteB, ids.lojaB), ESTORNO, [p.pagamento, "Cliente desistiu"])).toBe("42501");
    expect(await recusaA(await naLoja(ids.dono, ids.lojaA, amrDaSenha(3_600)), ESTORNO, [p.pagamento, "Cliente desistiu"])).toBe("OR033");
    const dono = await naLoja(ids.dono, ids.lojaA);
    expect(await recusaA(dono, ESTORNO, [p.pagamento, "  "])).toBe("22023");
    expect(await recusaA(dono, ESTORNO, [p.pagamento, "x".repeat(201)])).toBe("22023");
    expect(await recusaA(dono, ESTORNO, [randomUUID(), "Cliente desistiu"])).toBe("42501");
    const esperando = await aguardando("pp_e2");
    expect(await recusaA(dono, ESTORNO, [esperando.pagamento, "Cliente desistiu"])).toBe("22023");
    const asaas = await pedido();
    await db.query(`insert into public.loja_pagamentos (organizacao_id, unidade_id, pedido_id, valor_centavos, situacao, link_id, link_url, id_no_provedor, pago_em)
      select organizacao_id, unidade_id, id, total_centavos, 'pago', 'lnk_asaas_e', 'https://sandbox.asaas.com/c/lnk_asaas_e', 'pay_asaas_e', now()
      from public.loja_pedidos where codigo = $1`, [asaas.codigo]);
    expect(await recusaA(dono, ESTORNO, [(await pagamentoDo(asaas.codigo))?.id, "Cliente desistiu"])).toBe("22023");
    expect(await como(dono, ESTORNO, [p.pagamento, "Cliente desistiu da compra"])).toBe("pedido");
    expect(await como(dono, ESTORNO, [p.pagamento, "Cliente desistiu da compra"])).toBe("ja_pedido");
    expect(await pagamentoDo(p.codigo)).toMatchObject({ situacao: "pago", estorno_situacao: "pedido", estorno_pedido_por: ids.dono, estorno_motivo: "Cliente desistiu da compra" });
    expect((await db.query("select usuario_id, motivo from public.auditoria where alvo_tipo = 'loja_pagamentos' and alvo_id = $1", [p.pagamento])).rows)
      .toEqual([{ usuario_id: ids.dono, motivo: "Estorno pela PicPay pedido pelo Dono: Cliente desistiu da compra" }]);
  });

  it("o worker envia uma vez; sem resposta, fica incerto e vira divergência; ninguém reenvia sozinho; só o Dono pede de novo; o estornado da consulta fecha, limpa o incerto e solta o cancelamento", async () => {
    await ligar();
    const p = await pago("pp_e3");
    const dono = await naLoja(ids.dono, ids.lojaA);
    const NA_FILA = [{ id: p.pagamento, cobranca: p.pagamento, valor_centavos: 7_900 }];
    expect(await aFazer()).toEqual([]);
    expect(await como(dono, ESTORNO, [p.pagamento, "Cliente desistiu"])).toBe("pedido");
    expect(await aFazer()).toEqual(NA_FILA);
    expect(await aFazer()).toEqual([]);
    expect(await servico(ENVIANDO, [p.pagamento])).toBe(true);
    expect(await servico(ENVIANDO, [p.pagamento])).toBe(false);
    expect(await servico(RESULTADO, [p.pagamento, "incerto", "sem resposta da PicPay"])).toBe("incerto");
    expect(await pagamentoDo(p.codigo)).toMatchObject({ situacao: "pago", estorno_situacao: "incerto", divergencia: INCERTO });
    expect(await aFazer()).toEqual([]);
    // A conferência pega o estorno incerto (a cada 10 minutos); a PicPay ainda diz pago: segue incerto.
    await db.query("update public.loja_pagamentos set conferido_em = now() - interval '11 minutes' where id = $1", [p.pagamento]);
    expect((await aConferir()).map((x) => x.id)).toEqual([p.pagamento]);
    expect(await aplicar(p.pagamento, consultaDe(p, "pago"))).toBe("ja_registrado");
    expect((await pagamentoDo(p.codigo))?.estorno_situacao).toBe("incerto");
    expect(await como(dono, ESTORNO, [p.pagamento, "Cliente desistiu, de novo"])).toBe("pedido_de_novo");
    expect(await aFazer()).toEqual(NA_FILA);
    expect(await servico(ENVIANDO, [p.pagamento])).toBe(true);
    expect(await aplicar(p.pagamento, consultaDe(p, "estornado", { estornado_centavos: 7_900 }))).toBe("estorno_registrado");
    expect(await pagamentoDo(p.codigo)).toMatchObject({ situacao: "estornado", estorno_situacao: null, estornado_centavos: 7_900,
      situacao_no_provedor: "REFUNDED", divergencia: null });
    expect(await recusaAoServico(RESULTADO, [p.pagamento, "incerto", "sem resposta"])).toBe("P0002");
    expect(await cancelarPedido(p.codigo)).toBeNull();
  });

  it("o envio que ficou no meio (o worker caiu) vira incerto na rodada seguinte; o não enviado volta à fila; o recusado volta ao Dono; fora da forma, recusado", async () => {
    await ligar();
    const p = await pago("pp_e4");
    const dono = await naLoja(ids.dono, ids.lojaA);
    expect(await como(dono, ESTORNO, [p.pagamento, "Cliente desistiu"])).toBe("pedido");
    await aFazer();
    expect(await servico(ENVIANDO, [p.pagamento])).toBe(true);
    await db.query("update public.loja_pagamentos set reservado_ate = now() - interval '1 second' where id = $1", [p.pagamento]);
    expect(await aFazer()).toEqual([]);
    expect(await pagamentoDo(p.codigo)).toMatchObject({ estorno_situacao: "incerto", divergencia: INCERTO });
    expect(await como(dono, ESTORNO, [p.pagamento, "Cliente desistiu, de novo"])).toBe("pedido_de_novo");
    expect(await aFazer()).toHaveLength(1);
    expect(await servico(ENVIANDO, [p.pagamento])).toBe(true);
    expect(await servico(RESULTADO, [p.pagamento, "nao_enviado", "a PicPay não deu o token"])).toBe("pedido");
    expect(await aFazer()).toHaveLength(1);
    expect(await servico(ENVIANDO, [p.pagamento])).toBe(true);
    expect(await servico(RESULTADO, [p.pagamento, "recusado", "a PicPay recusou: 422"])).toBe("recusado");
    expect(await aFazer()).toEqual([]);
    expect(await pagamentoDo(p.codigo)).toMatchObject({ situacao: "pago", estorno_situacao: "recusado", ultima_falha: "a PicPay recusou: 422" });
    expect(await como(dono, ESTORNO, [p.pagamento, "Tentar de novo"])).toBe("pedido_de_novo");
    expect(await servico(RESULTADO, [p.pagamento, "recusado", "a consulta antes de enviar não mostrou o pago inteiro"])).toBe("recusado");
    expect(await recusaAoServico(RESULTADO, [p.pagamento, "outro", "motivo"])).toBe("22023");
    expect(await recusaAoServico(RESULTADO, [p.pagamento, "recusado", " "])).toBe("22023");
    expect(await recusaAoServico(RESULTADO, [p.pagamento, "nao_enviado", "nada em curso"])).toBe("P0002");
  });
});

describe("o financeiro: o recebido pelo site, cada provedor à parte", () => {
  it("a Asaas e a PicPay nunca se somam; o líquido só de quem informa; os estornados e os em conferência; a outra loja não vê; período inválido recusado; o visitante não", async () => {
    await ligar();
    await pago("pp_fin_1");
    const est = await pago("pp_fin_2");
    expect(await aplicar(est.pagamento, consultaDe(est, "estornado", { estornado_centavos: 7_900 }))).toBe("estorno_registrado");
    const div = await aguardando("pp_fin_3");
    expect(await aplicar(div.pagamento, consultaDe(div, "pago", { valor_centavos: 7_800 }))).toBe("divergencia");
    const asaas = await pedido();
    await db.query(`insert into public.loja_pagamentos (organizacao_id, unidade_id, pedido_id, valor_centavos, situacao, link_id, link_url, id_no_provedor, pago_em, valor_liquido_centavos)
      select organizacao_id, unidade_id, id, total_centavos, 'pago', 'lnk_fin', 'https://sandbox.asaas.com/c/lnk_fin', 'pay_fin', now(), 7801
      from public.loja_pedidos where codigo = $1`, [asaas.codigo]);
    const RESUMO = "select public.pagamentos_do_site_por_provedor(now() - interval '1 day', now() + interval '1 day', $1) as v";
    const esperado = { unidade: null, provedores: [
      { provedor: "asaas", pagos: 1, recebido: 7_900, com_liquido: 1, liquido: 7_801, estornados: 0, estornado: 0, aguardando: 0, em_conferencia: 0, conferido_em: null },
      { provedor: "picpay", pagos: 2, recebido: 15_800, com_liquido: 0, liquido: 0, estornados: 1, estornado: 7_900, aguardando: 1, em_conferencia: 1,
        conferido_em: expect.any(String) },
    ] };
    expect(await como(await naLoja(ids.dono, ids.lojaA), RESUMO, [null])).toEqual(esperado);
    expect(await como(await naLoja(ids.vendedorA, ids.lojaA), RESUMO, [ids.lojaA])).toEqual({ ...esperado, unidade: ids.lojaA });
    expect(await como(await naLoja(ids.gerenteB, ids.lojaB), RESUMO, [null])).toEqual({ unidade: null, provedores: [] });
    const dono = await naLoja(ids.dono, ids.lojaA);
    expect(await recusaA(dono, "select public.pagamentos_do_site_por_provedor(now(), now() - interval '1 day')")).toBe("22023");
    expect(await recusaA(dono, "select public.pagamentos_do_site_por_provedor(now() - interval '401 days', now())")).toBe("22023");
    expect(await recusaAoVisitante("select public.pagamentos_do_site_por_provedor(now() - interval '1 day', now())", [])).toBe("42501");
  });
});

describe("quem pode o quê e a volta (PicPay)", () => {
  it("as funções do worker só com a chave do servidor; a vendedora e o visitante, não; o visitante não pede estorno nem lê a fila", async () => {
    const vendedora = await naLoja(ids.vendedorA, ids.lojaA);
    const u = randomUUID();
    const DO_WORKER = [
      "select public.picpay_ligar('sandbox', repeat('a', 64))", "select public.picpay_situacao(true, null)", "select public.picpay_a_criar(1)",
      `select public.picpay_cobranca_registrar('${u}', 'pp', repeat('0', 30))`, `select public.picpay_criacao_falhou('${u}', 'motivo', false)`,
      "select public.picpay_a_conferir(1)", `select public.picpay_consulta_aplicar('${u}', '{}'::jsonb)`, "select public.picpay_a_cancelar(1)",
      `select public.picpay_cancelamento_falhou('${u}', 'motivo')`, "select public.picpay_estornos_a_fazer(1)",
      `select public.picpay_estorno_enviando('${u}')`, `select public.picpay_estorno_resultado('${u}', 'incerto', 'motivo')`];
    for (const sql of DO_WORKER) {
      expect(await recusaA(vendedora, sql), sql).toBe("42501");
      expect(await recusaAoVisitante(sql, []), sql).toBe("42501");
    }
    expect(await recusaAoVisitante("select public.picpay_estorno_pedir($1, 'Cliente desistiu')", [u])).toBe("42501");
    expect(await recusaAoVisitante("select * from privado.picpay_avisos", [])).toBe("42501");
    expect(await recusaA(vendedora, "select * from privado.picpay_configuracao")).toBe("42501");
  });

  it("a reversão recusa (55000) enquanto houver pagamento da PicPay; sem nenhum, volta e a Asaas segue de pé", async () => {
    await ligar();
    const p = await aguardando("pp_rev");
    expect(await erroDe(() => db.exec(reversao(MIGRATION)))).toBe("55000");
    expect((await pagamentoDo(p.codigo))?.provedor).toBe("picpay");
    await db.query("delete from public.loja_pagamentos where provedor = 'picpay'");
    // A projeção posterior usa estorno_situacao da PicPay. Reverta primeiro a dependente,
    // preservando acima a prova de recusa do rollback da PicPay quando há fatos.
    await db.exec(reversao("20261230062000_pedido_site_convites_verificados.sql"));
    expect(await erroDe(() => db.exec(reversao(MIGRATION)))).toBeNull();
    expect((await db.query("select count(*)::int as n from information_schema.columns where table_schema = 'public' and table_name = 'loja_pagamentos' and column_name like 'pix%'")).rows)
      .toEqual([{ n: 0 }]);
    await ligarAsaas();
    const outro = await pedido();
    expect((await visitante<Pedido | null>("select public.loja_pagamento_pedir($1, $2, $3) as v", [ids.organizacao, outro.codigo, outro.whatsapp]))?.pagamento)
      .toEqual({ disponivel: true, situacao: "criando", link: null, valor_centavos: 7_900, pago_em: null });
  });
});
