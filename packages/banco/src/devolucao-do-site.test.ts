// ORA-ONLINE-005 (04/12/2026; ADR-032): a desistência do pedido pago pelo site, pelo direito de arrependimento (art. 49 do
// CDC e art. 5º do Decreto 7.962/2013, lidos na fonte oficial em 04/12/2026; ver o cabeçalho da migration
// 20261204075007_devolucao_do_site). O prazo (7 dias corridos da retirada, até 23:59:59 de São Paulo do 7º dia), o pedido
// pago no balcão fora (D-026), o visitante só com o código e o WhatsApp do pedido, a unidade de volta ao estoque só depois
// da conferência e da aprovação do gerente, o reembolso uma vez só, o estorno pela Asaas (a fila do worker; o incerto na
// conciliação e só o Dono pede de novo) e pela PicPay (a fila que já existe), a recusa com o motivo e a auditoria.
// Token, links, ids e pagamentos FICTÍCIOS; cada teste numa transação desfeita.
import { createHash } from "node:crypto";

import type { PGlite } from "@electric-sql/pglite";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { amrDaSenha, comoUsuario, criarBanco, type Sessao } from "./banco-de-teste";
import { criarDefeitos, ids, montarCenario } from "./cenario";
import { cat, montarCatalogo } from "./cenario-catalogo";

const TOKEN = "token-ficticio-do-aviso-da-asaas-0123456789abcdef";
const IMPRESSAO = createHash("sha256").update(TOKEN, "utf8").digest("hex");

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
let eventos = 0;
const chave = (p: string) => `${p}:arrependimento:${String(++chaves).padStart(5, "0")}`;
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
async function naLoja(usuario: string, unidade: string, amr = amrDaSenha()): Promise<Sessao> {
  const s = { usuario, sessao: `4e500000-0000-4000-8000-${String(++sessoes).padStart(12, "0")}`, amr };
  await comoUsuario(db, s, () => db.query("select public.selecionar_unidade($1)", [unidade]));
  return s;
}
const comoLoja = <T>(s: Sessao, sql: string, params: unknown[] = []) =>
  comoUsuario(db, s, async () => (await db.query<{ v: T }>(sql, params)).rows[0]?.v as T, { criarSessao: false });
const recusaALoja = (s: Sessao, sql: string, params: unknown[] = []) => comoUsuario(db, s, () => erroDe(() => db.query(sql, params)), { criarSessao: false });
const visitante = <T>(sql: string, params: unknown[]) => comoUsuario(db, null, async () => (await db.query<{ v: T }>(sql, params)).rows[0]?.v as T);
async function servico<T>(sql: string, params: unknown[] = []): Promise<T> {
  await db.exec("set role service_role");
  try { return (await db.query<{ v: T }>(sql, params)).rows[0]?.v as T; } finally { await db.exec("reset role"); }
}
async function recusaAoServico(sql: string, params: unknown[] = []) {
  await db.exec("set role service_role");
  try { return await erroDe(() => db.query(sql, params)); } finally { await db.exec("reset role"); }
}
const linhas = async <T>(sql: string, params: unknown[] = []) => (await db.query<T>(sql, params)).rows;

type PedidoDoSite = { codigo: string; total_centavos: number };
type Pago = PedidoDoSite & { whatsapp: string; pedido: string; pagamento: string; link: string; id: string };
/** Um pedido do site pago pela Asaas (fictícia): o visitante pede, o worker cria o link, o aviso chega e a reconsulta confirma. */
async function pedidoPago(itens: string[]): Promise<Pago> {
  await servico("select public.pagamento_ligar('sandbox', 'wh_ficticio_1', $1) as v", [IMPRESSAO]);
  const whatsapp = `419866${String(++whatsapps).padStart(5, "0")}`;
  const p = await visitante<PedidoDoSite>("select public.loja_pedir($1, $2, $3::jsonb, $4, $5, $6) as v",
    [ids.organizacao, ids.lojaA, JSON.stringify(itens.map((v) => ({ variante: v }))), "Cliente do Site", whatsapp, chave("p")]);
  await visitante("select public.loja_pagamento_pedir($1, $2, $3) as v", [ids.organizacao, p.codigo, whatsapp]);
  const lote = await servico<{ id: string; codigo: string }[]>("select public.pagamentos_a_criar(10) as v");
  const pagamento = lote.find((x) => x.codigo === p.codigo)?.id as string;
  const link = `lnk_arrep_${++eventos}`;
  expect(await servico("select public.pagamento_link_registrar($1, $2, $3) as v", [pagamento, link, `https://sandbox.asaas.com/c/${link}`])).toBe("registrado");
  const evento = `evt_arrep_${eventos}`;
  const id = `pay_arrep_${eventos}`;
  expect(await visitante("select public.pagamento_aviso_receber($1, $2::jsonb) as v", [TOKEN, JSON.stringify({
    id: evento, evento: "PAYMENT_RECEIVED", pagamento: id, link, valor: p.total_centavos / 100, situacao: "RECEIVED" })])).toBe("guardado");
  expect(await servico("select public.pagamento_consulta_aplicar($1, $2::jsonb) as v",
    [evento, JSON.stringify({ situacao: "pago", valor_centavos: p.total_centavos, link, id_no_provedor: id })])).toBe("confirmado");
  const pedido = (await linhas<{ id: string }>("select id from public.loja_pedidos where codigo = $1", [p.codigo]))[0]?.id as string;
  return { ...p, whatsapp, pedido, pagamento, link, id };
}
/** Um pedido do site pago pela PicPay (03/12): a cobrança paga gravada direto (o id, o copia e cola e a validade fictícios). */
async function pedidoPicPay(itens: string[]): Promise<Pago> {
  const whatsapp = `419867${String(++whatsapps).padStart(5, "0")}`;
  const p = await visitante<PedidoDoSite>("select public.loja_pedir($1, $2, $3::jsonb, $4, $5, $6) as v",
    [ids.organizacao, ids.lojaA, JSON.stringify(itens.map((v) => ({ variante: v }))), "Cliente do Site", whatsapp, chave("p")]);
  const pedido = (await linhas<{ id: string }>("select id from public.loja_pedidos where codigo = $1", [p.codigo]))[0]?.id as string;
  const id = `pp-arrep-${++eventos}`;
  const pagamento = (await linhas<{ id: string }>(`insert into public.loja_pagamentos (id, organizacao_id, unidade_id, pedido_id, provedor, valor_centavos,
      situacao, link_id, id_no_provedor, pix_copia_e_cola, pix_expira_em, pago_em)
    select x.id, p.organizacao_id, p.unidade_id, p.id, 'picpay', p.total_centavos, 'pago', x.id::text, $2, '00020101021226940014COM.PICPAY.P2B01-ficticio',
      now() + interval '1 hour', now()
    from public.loja_pedidos p cross join (select gen_random_uuid() as id) x where p.id = $1 returning id`, [pedido, id]))[0]?.id as string;
  return { ...p, whatsapp, pedido, pagamento, link: pagamento, id };
}
/** O estorno feito no painel da Asaas, avisado e reconsultado (o caminho que já existia). */
async function estornar(p: Pago) {
  const evento = `evt_estorno_${++eventos}`;
  await visitante("select public.pagamento_aviso_receber($1, $2::jsonb) as v", [TOKEN, JSON.stringify({
    id: evento, evento: "PAYMENT_REFUNDED", pagamento: p.id, link: p.link, valor: p.total_centavos / 100, situacao: "REFUNDED" })]);
  expect(await servico("select public.pagamento_consulta_aplicar($1, $2::jsonb) as v",
    [evento, JSON.stringify({ situacao: "estornado", valor_centavos: p.total_centavos, link: p.link, id_no_provedor: p.id })])).toBe("estorno_registrado");
}

async function vendedoraComCaixa() {
  const ana = await naLoja(ids.vendedorA, ids.lojaA);
  await comoLoja(ana, "select public.abrir_caixa(10000, $1) as v", [chave("caixa")]);
  return ana;
}
const atender = async (s: Sessao, pedido: string) =>
  (await comoLoja<{ venda: string }>(s, "select public.loja_pedido_atender($1, $2) as v", [pedido, chave("atender")])).venda;
const CONCLUIR = "select public.concluir_venda($1, $2::jsonb, '{}'::jsonb, $3) as v";
/** A retirada na loja: a vendedora atende o pedido e conclui a venda (o pago pelo site cobre tudo). Devolve a venda. */
async function retirar(p: Pago, ana?: Sessao) {
  const s = ana ?? await vendedoraComCaixa();
  const venda = await atender(s, p.pedido);
  await comoLoja(s, CONCLUIR, [venda, "[]", chave("concluir")]);
  return venda;
}
/** A retirada noutra hora (o relógio do banco é o início da transação): a hora em São Paulo, pela expressão dada. */
const retiradaEm = (venda: string, expressao: string) => db.query(`update public.vendas set concluida_em = (${expressao}) where id = $1`, [venda]);

type Situacao = {
  pago_pelo_site: boolean; provedor: string | null; valor_centavos: number | null; retirado_em: string | null; prazo_ate: string | null;
  ultimo_dia: string | null; motivo: string | null; codigo: string; repetida: boolean | null;
  loja: { nome: string; endereco: string | null; cidade: string | null };
  devolucao: null | { numero: number; situacao: string; motivo_recusa: string | null; explicacao_recusa: string | null; valor_centavos: number; provedor: string; retirado: boolean };
};
const CONSULTAR = "select public.loja_arrependimento_consultar($1, $2, $3) as v";
const PEDIR = "select public.loja_arrependimento_pedir($1, $2, $3) as v";
const consultar = (p: { codigo: string; whatsapp: string }, organizacao = ids.organizacao) => visitante<Situacao | null>(CONSULTAR, [organizacao, p.codigo, p.whatsapp]);
const desistir = (p: { codigo: string; whatsapp: string }, organizacao = ids.organizacao) => visitante<Situacao | null>(PEDIR, [organizacao, p.codigo, p.whatsapp]);

type Devolucao = { id: string; numero: number; situacao: string; venda_id: string | null; recusada_por: string | null; motivo_recusa: string | null; explicacao_recusa: string | null };
const devolucoesDo = (pedido: string) => linhas<Devolucao>(
  "select id, numero::int, situacao, venda_id, recusada_por, motivo_recusa, explicacao_recusa from public.loja_devolucoes where pedido_id = $1 order by numero", [pedido]);
const unidadesDa = (devolucao: string) => linhas<{ id: string; tipo: string; situacao: string; imei: string | null }>(`
  select u.id, i.tipo, u.situacao, s.imei from public.loja_devolucao_unidades u join public.venda_itens i on i.id = u.venda_item_id
  left join public.itens_serializados s on s.id = i.item_serializado_id where u.devolucao_id = $1 order by i.tipo, u.id`, [devolucao]);
const saldo = async (variante: string) =>
  (await linhas<{ quantidade: number; reservado: number }>("select quantidade, reservado from public.estoque_saldos where unidade_id = $1 and variante_id = $2",
    [ids.lojaA, variante]))[0];
const filaAsaas = (devolucao: string) => linhas<{ situacao: string; tentativas: number; ultima_falha: string | null; pedido_por: string }>(
  "select situacao, tentativas, ultima_falha, pedido_por from privado.devolucao_estornos_asaas where devolucao_id = $1", [devolucao]);
const pagamento = async (id: string) => (await linhas<{ situacao: string; divergencia: string | null; estorno_situacao: string | null; estorno_pedido_por: string | null; estorno_motivo: string | null }>(
  "select situacao, divergencia, estorno_situacao, estorno_pedido_por, estorno_motivo from public.loja_pagamentos where id = $1", [id]))[0];

const APROVAR = "select public.loja_devolucao_aprovar($1) as v";
const CONFERIR = "select public.loja_devolucao_conferir($1, $2, $3, $4) as v";
const RECUSAR = "select public.loja_devolucao_recusar($1, $2) as v";
const DE_NOVO = "select public.loja_devolucao_estorno_de_novo($1, $2) as v";
type Aprovada = { devolucao: string; numero: number; situacao: string; venda_devolucao: number | null; repetida: boolean };

/** Hoje em São Paulo menos `dias`, à hora dada (a expressão SQL do instante). */
const diaEmSaoPaulo = (dias: number, hora: string) =>
  `(((now() at time zone 'America/Sao_Paulo')::date - ${dias})::timestamp + interval '${hora}') at time zone 'America/Sao_Paulo'`;

describe("a desistência do pedido pago pelo site (ONLINE-005)", () => {
  it("o prazo: 7 dias corridos a contar do dia seguinte à retirada, até 23:59:59 de São Paulo do 7º dia (o fim é exclusivo; sem a prorrogação do feriado)", async () => {
    const fim = async (recebido: string) => (await linhas<{ v: string }>(
      "select to_char(privado.arrependimento_prazo_ate($1::timestamptz) at time zone 'America/Sao_Paulo', 'YYYY-MM-DD HH24:MI:SS') as v", [recebido]))[0]?.v;
    expect(await fim("2026-12-01T00:00:00-03:00")).toBe("2026-12-09 00:00:00");
    expect(await fim("2026-12-01T23:59:59-03:00")).toBe("2026-12-09 00:00:00");
    expect(await fim("2026-12-02T02:30:00Z")).toBe("2026-12-09 00:00:00"); // 01/12, 23:30 em São Paulo
    expect(await fim("2026-12-02T03:00:00Z")).toBe("2026-12-10 00:00:00"); // 02/12, 00:00 em São Paulo
    expect(await fim("2026-12-28T15:00:00-03:00")).toBe("2027-01-05 00:00:00"); // a virada do ano
    const vale = async (quando: string) => (await linhas<{ v: boolean }>(
      "select $1::timestamptz < privado.arrependimento_prazo_ate('2026-12-01T10:00:00-03:00') as v", [quando]))[0]?.v;
    expect(await vale("2026-12-08T23:59:59.999-03:00")).toBe(true); // o 7º dia inteiro
    expect(await vale("2026-12-09T00:00:00-03:00")).toBe(false); // o 8º, não
  });

  it("no último dia vale (retirada 7 dias atrás, logo depois da meia-noite); um segundo antes do 8º dia atrás, fora do prazo: fica registrada como recusada, uma vez só", async () => {
    const ana = await vendedoraComCaixa();
    const dentro = await pedidoPago([cat.capa]);
    await retiradaEm(await retirar(dentro, ana), diaEmSaoPaulo(7, "1 second"));
    const hoje = (await linhas<{ v: string }>("select to_char((now() at time zone 'America/Sao_Paulo')::date, 'YYYY-MM-DD') as v"))[0]?.v;
    expect(await consultar(dentro)).toMatchObject({ pago_pelo_site: true, motivo: null, ultimo_dia: hoje, devolucao: null });
    expect(await desistir(dentro)).toMatchObject({ repetida: false, devolucao: { situacao: "pedida", retirado: true, valor_centavos: 7_900, provedor: "asaas" } });

    const fora = await pedidoPago([cat.capa]);
    await retiradaEm(await retirar(fora, ana), diaEmSaoPaulo(7, "-1 second")); // 23:59:59 do dia de 8 dias atrás
    expect(await consultar(fora)).toMatchObject({ motivo: "fora_do_prazo", devolucao: null });
    const r = await desistir(fora);
    const ultimo = (await linhas<{ v: string }>(`select to_char((now() at time zone 'America/Sao_Paulo')::date - 1, 'DD/MM/YYYY') as v`))[0]?.v;
    expect(r).toMatchObject({ motivo: "fora_do_prazo", repetida: false, devolucao: {
      situacao: "recusada", motivo_recusa: "fora_do_prazo", explicacao_recusa: `Pedida depois do prazo de 7 dias da retirada (valia até 23:59 de ${ultimo})` } });
    expect(await desistir(fora)).toMatchObject({ repetida: true, devolucao: { situacao: "recusada" } });
    expect(await devolucoesDo(fora.pedido)).toEqual([expect.objectContaining({ situacao: "recusada", motivo_recusa: "fora_do_prazo", recusada_por: null })]);
    expect(await unidadesDa((await devolucoesDo(fora.pedido))[0]?.id as string)).toEqual([]);
  });

  it("o pedido reservado no site e pago no balcão fica fora (D-026); o já estornado também; nada se grava", async () => {
    const ana = await vendedoraComCaixa();
    const whatsapp = "41986699999";
    const balcao = await visitante<PedidoDoSite>("select public.loja_pedir($1, $2, $3::jsonb, $4, $5, $6) as v",
      [ids.organizacao, ids.lojaA, JSON.stringify([{ variante: cat.capa }]), "Cliente do Balcão", whatsapp, chave("p")]);
    const pedido = (await linhas<{ id: string }>("select id from public.loja_pedidos where codigo = $1", [balcao.codigo]))[0]?.id as string;
    const venda = await atender(ana, pedido);
    await comoLoja(ana, CONCLUIR, [venda, JSON.stringify([{ meio: "dinheiro", valor: 7_900 }]), chave("concluir")]);
    const doBalcao = { codigo: balcao.codigo, whatsapp };
    expect(await consultar(doBalcao)).toMatchObject({ pago_pelo_site: false, provedor: null, valor_centavos: null, motivo: "nao_pago_pelo_site" });
    expect(await desistir(doBalcao)).toMatchObject({ motivo: "nao_pago_pelo_site", devolucao: null, repetida: false });
    expect(await devolucoesDo(pedido)).toEqual([]);

    const estornado = await pedidoPago([cat.capa]);
    await estornar(estornado);
    expect(await desistir(estornado)).toMatchObject({ motivo: "ja_estornado", devolucao: null });
    expect(await devolucoesDo(estornado.pedido)).toEqual([]);
  });

  it("o visitante só com o código e o WhatsApp do pedido, juntos: outro WhatsApp, outro código ou outra rede dão nulo e nada se grava", async () => {
    const p = await pedidoPago([cat.capa]);
    expect(await consultar({ codigo: p.codigo, whatsapp: "41999990000" })).toBeNull();
    expect(await desistir({ codigo: p.codigo, whatsapp: "41999990000" })).toBeNull();
    expect(await desistir({ codigo: "ZZZZZZ", whatsapp: p.whatsapp })).toBeNull();
    expect(await desistir(p, ids.outraOrganizacao)).toBeNull();
    expect(await devolucoesDo(p.pedido)).toEqual([]);
    // Como o "Meu pedido": o código em minúsculas e o WhatsApp com +55 e máscara valem.
    const comMascara = { codigo: p.codigo.toLowerCase(), whatsapp: `+55 (${p.whatsapp.slice(0, 2)}) ${p.whatsapp.slice(2, 7)}-${p.whatsapp.slice(7)}` };
    expect(await consultar(comMascara)).toMatchObject({ codigo: p.codigo, pago_pelo_site: true, motivo: null, retirado_em: null, prazo_ate: null });
  });

  it("antes da retirada: sem prazo; dois cliques, uma desistência; só o gerente da loja aprova, com a senha recente; o pedido se cancela, as reservas voltam e o estorno vai para a fila da Asaas", async () => {
    const antes = await saldo(cat.capa);
    const p = await pedidoPago([cat.capa]);
    expect((await saldo(cat.capa))?.reservado).toBe((antes?.reservado ?? 0) + 1);
    const pedida = await desistir(p);
    expect(pedida).toMatchObject({ repetida: false, motivo: null, devolucao: { situacao: "pedida", retirado: false, valor_centavos: 7_900 } });
    expect(await desistir(p)).toMatchObject({ repetida: true, devolucao: { numero: pedida?.devolucao?.numero } });
    const [d] = await devolucoesDo(p.pedido);
    expect(await devolucoesDo(p.pedido)).toHaveLength(1);
    expect(await unidadesDa(d?.id as string)).toEqual([]);

    const ana = await vendedoraComCaixa();
    expect(await recusaALoja(ana, APROVAR, [d?.id])).toBe("42501");
    expect(await recusaALoja(await naLoja(ids.gerenteB, ids.lojaB), APROVAR, [d?.id])).toBe("P0002");
    expect(await recusaALoja(await naLoja(ids.dono, ids.lojaB), APROVAR, [d?.id])).toBe("P0002"); // fora da loja do turno
    expect(await recusaALoja(await naLoja(ids.dono, ids.lojaA, amrDaSenha(3 * 3600)), APROVAR, [d?.id])).toBe("OR033");
    expect(await recusaALoja(ana, RECUSAR, [d?.id, "Sem unidade"])).toBe("42501");
    const dono = await naLoja(ids.dono, ids.lojaA);
    expect(await recusaALoja(dono, RECUSAR, [d?.id, "Não retirado"])).toBe("22023"); // sem unidade, não há o que recusar

    const r = await comoLoja<Aprovada>(dono, APROVAR, [d?.id]);
    expect(r).toMatchObject({ situacao: "reembolso_aprovado", venda_devolucao: null, repetida: false });
    expect(await comoLoja<Aprovada>(dono, APROVAR, [d?.id])).toMatchObject({ situacao: "reembolso_aprovado", repetida: true });
    expect(await linhas("select situacao, motivo_cancelamento from public.loja_pedidos where id = $1", [p.pedido])).toEqual([
      { situacao: "cancelado", motivo_cancelamento: `Desistência nº ${d?.numero} pelo site (direito de arrependimento, art. 49 do CDC)` }]);
    expect(await linhas("select situacao from public.loja_reservas where pedido_id = $1", [p.pedido])).toEqual([{ situacao: "cancelada" }]);
    expect(await saldo(cat.capa)).toEqual(antes);
    expect(await filaAsaas(d?.id as string)).toEqual([{ situacao: "a_enviar", tentativas: 0, ultima_falha: null, pedido_por: ids.dono }]);
    expect((await pagamento(p.pagamento))?.situacao).toBe("pago"); // o dinheiro só volta pela Asaas
    expect(await consultar(p)).toMatchObject({ devolucao: { situacao: "reembolso_aprovado" } });
  });

  it("avaria bloqueada na loja, inclusive ao repetir a operação", async () => {
    const p = await pedidoPago([cat.aparelho, cat.capa]);
    const ana = await vendedoraComCaixa();
    await retirar(p, ana);
    const capaAntes = await saldo(cat.capa);
    const aparelhoAntes = await saldo(cat.aparelho);
    expect(await desistir(p)).toMatchObject({ devolucao: { situacao: "pedida", retirado: true, valor_centavos: 157_800 } });
    const [d] = await devolucoesDo(p.pedido);
    const unidades = await unidadesDa(d?.id as string);
    expect(unidades.map((u) => [u.tipo, u.situacao])).toEqual([["acessorio", "aguardando"], ["aparelho", "aguardando"]]);
    const [capa, aparelho] = unidades;
    const imei = aparelho?.imei as string;
    const dono = await naLoja(ids.dono, ids.lojaA);
    await comoLoja(ana, CONFERIR, [d?.id, aparelho?.id, imei, "avariado"]);
    await comoLoja(ana, CONFERIR, [d?.id, capa?.id, "", "avariado"]);
    expect(await saldo(cat.capa)).toEqual(capaAntes);
    expect(await comoLoja<Aprovada>(dono, APROVAR, [d?.id])).toMatchObject({ repetida: false });
    expect(await comoLoja<Aprovada>(dono, APROVAR, [d?.id])).toMatchObject({ repetida: true });
    for (const [variante, antes] of [[cat.capa, capaAntes], [cat.aparelho, aparelhoAntes]] as const) {
      expect(await saldo(variante)).toEqual({ quantidade: (antes?.quantidade ?? 0) + 1, reservado: (antes?.reservado ?? 0) + 1 });
    }
    expect(await linhas("select situacao, condicao from public.itens_serializados where imei = $1", [imei]))
      .toEqual([{ situacao: "reservado", condicao: "avariado" }]);
    await criarDefeitos(db);
    const [bloqueio] = await linhas<{ id: string }>("select id from public.estoque_reservas where variante_id = $1 and origem = 'avaria' and situacao = 'ativa'", [cat.capa]);
    const encaminhar = "select public.avaria_encaminhar($1, 'Capa danificada') as v";
    expect(await recusaALoja(await naLoja(ids.gerenteB, ids.lojaB), encaminhar, [bloqueio?.id])).toBe("P0002");
    const pedido = await comoLoja<string>(dono, encaminhar, [bloqueio?.id]);
    const protegido = { quantidade: (capaAntes?.quantidade ?? 0) + 1, reservado: (capaAntes?.reservado ?? 0) + 1 };
    expect(await saldo(cat.capa)).toEqual(protegido);
    expect(await comoLoja(dono, "select public.transferencia_encerrar($1, 'recusada', 'Rever a avaria') as v", [pedido])).toBe("recusada");
    expect(await saldo(cat.capa)).toEqual(protegido);
    expect(await linhas("select origem from public.estoque_reservas where variante_id = $1 and situacao = 'ativa' and origem = 'avaria'", [cat.capa])).toEqual([{ origem: "avaria" }]);
  });


  it("J07/J08 SITE: pedido pago e devolvido avariado gera baixa pelo Dono ao custo original, sem novo reembolso", async () => {
    const p=await pedidoPago([cat.capa]);
    const ana=await vendedoraComCaixa();
    const venda=await retirar(p,ana);
    const [saldoRetirado, item] = await Promise.all([
      saldo(cat.capa),
      linhas<{id:string;custo:number}>("select i.id, k.custo_unitario_centavos::int as custo from public.venda_itens i join public.venda_itens_custos k on k.item_id=i.id where i.venda_id=$1",[venda]),
    ]);
    expect(p.total_centavos).toBe(7900);
    expect(item).toEqual([{id:expect.any(String),custo:1800}]);
    // A alteração de catálogo entre a venda e o descarte não reprecifica o custo histórico.
    await db.query("insert into public.custos(organizacao_id,variante_id,valor_centavos,inicio,origem) values($1,$2,2500,now()+interval '1 second','manual')",[ids.organizacao,cat.capa]);
    expect(await desistir(p)).toMatchObject({devolucao:{situacao:"pedida",retirado:true,valor_centavos:7900}});
    const [d]=await devolucoesDo(p.pedido);
    const [u]=await unidadesDa(d?.id as string);
    const dono=await naLoja(ids.dono,ids.lojaA);
    await comoLoja(ana,CONFERIR,[d?.id,u?.id,"","avariado"]);
    expect(await comoLoja<Aprovada>(dono,APROVAR,[d?.id])).toMatchObject({repetida:false});
    expect(await comoLoja<Aprovada>(dono,APROVAR,[d?.id])).toMatchObject({repetida:true});
    const [reserva]=await linhas<{id:string;chave_idempotencia:string}>("select id,chave_idempotencia from public.estoque_reservas where variante_id=$1 and origem='avaria' and situacao='ativa'",[cat.capa]);
    expect(reserva?.chave_idempotencia).toBe("avaria:site:"+u?.id);
    expect(await saldo(cat.capa)).toEqual({quantidade:(saldoRetirado?.quantidade??0)+1,reservado:(saldoRetirado?.reservado??0)+1});
    // A confirmação simulada do estorno ocorre antes da baixa; nenhuma rede ou provedor real é chamado.
    await estornar(p);
    expect((await devolucoesDo(p.pedido)).map(x=>x.situacao)).toEqual(["reembolsada"]);
    type Painel = {dre:{receita_liquida:number;cmv:number;itens_sem_custo:number;perda_avaria:number};movimentos:object[];reembolsos:object[];estornos:object[]};
    const painel = () => comoLoja<Painel>(dono,"select public.financeiro_painel(now()-interval '1 day',now()+interval '1 day',$1) as v",[ids.lojaA]);
    const antes=await painel();
    expect(antes.dre).toEqual({receita_liquida:0,cmv:0,itens_sem_custo:0,perda_avaria:0});
    const pgAntes=await pagamento(p.pagamento);
    const filaAntes=await filaAsaas(d?.id as string);
    const baixa="select public.avaria_baixar($1,'Capa devolvida sem recuperação') as v";
    expect(await recusaALoja(ana,baixa,[reserva?.id])).toBe("42501");
    const movimento=await comoLoja<number>(dono,baixa,[reserva?.id]);
    expect(await comoLoja(dono,baixa,[reserva?.id])).toBe(movimento);
    expect(await linhas("select reserva_id,unidade_id,venda_item_id,custo_unitario_centavos::int as custo,fonte_custo,movimento_id::int from public.perdas_avaria"))
      .toEqual([{reserva_id:reserva?.id,unidade_id:ids.lojaA,venda_item_id:item[0]?.id,custo:1800,fonte_custo:"venda",movimento_id:movimento}]);
    expect(await linhas("select quantidade,tipo from public.estoque_movimentos where id=$1",[movimento])).toEqual([{quantidade:-1,tipo:"perda"}]);
    expect(await saldo(cat.capa)).toEqual(saldoRetirado);
    expect(await linhas("select regra from privado.divergencias_estoque()")).toEqual([]);
    expect(await pagamento(p.pagamento)).toEqual(pgAntes);
    expect(await filaAsaas(d?.id as string)).toEqual(filaAntes);
    const depois=await painel();
    expect(depois.dre).toEqual({...antes.dre,perda_avaria:1800});
    expect(depois.movimentos).toEqual(antes.movimentos);
    expect(depois.reembolsos).toEqual(antes.reembolsos);
    expect(depois.estornos).toEqual(antes.estornos);
  });

  it("depois da retirada: cada unidade conferida (o IMEI do vendido) antes da aprovação; só a aprovação devolve ao estoque; a venda ganha a devolução, o reembolso pelo pago pelo site e o estorno externo, no financeiro", async () => {
    const p = await pedidoPago([cat.aparelho, cat.capa]);
    const ana = await vendedoraComCaixa();
    const venda = await retirar(p, ana);
    const capaAntes = await saldo(cat.capa);
    const aparelhoAntes = await saldo(cat.aparelho);
    expect(await desistir(p)).toMatchObject({ devolucao: { situacao: "pedida", retirado: true, valor_centavos: 157_800 } });
    const [d] = await devolucoesDo(p.pedido);
    const unidades = await unidadesDa(d?.id as string);
    expect(unidades.map((u) => [u.tipo, u.situacao])).toEqual([["acessorio", "aguardando"], ["aparelho", "aguardando"]]);
    const [capa, aparelho] = unidades;
    const imei = aparelho?.imei as string;
    expect(imei).toMatch(/^\d{15}$/);

    const dono = await naLoja(ids.dono, ids.lojaA);
    expect(await recusaALoja(dono, APROVAR, [d?.id])).toBe("22023"); // falta conferir
    const outroImei = (await linhas<{ imei: string }>("select imei from public.itens_serializados where variante_id = $1 and imei <> $2 limit 1", [cat.aparelho, imei]))[0]?.imei;
    expect(await recusaALoja(ana, CONFERIR, [d?.id, aparelho?.id, outroImei, "novo"])).toBe("22023");
    expect(await recusaALoja(ana, CONFERIR, [d?.id, aparelho?.id, imei, "quebrado"])).toBe("22023");
    expect(await recusaALoja(await naLoja(ids.gerenteB, ids.lojaB), CONFERIR, [d?.id, aparelho?.id, imei, "novo"])).toBe("P0002");
    expect(await comoLoja(ana, CONFERIR, [d?.id, aparelho?.id, imei.replace(/(\d{5})/, "$1 "), "seminovo"])).toBe("conferida");
    expect(await comoLoja(ana, CONFERIR, [d?.id, aparelho?.id, imei, "seminovo"])).toBe("ja_conferida");
    expect(await saldo(cat.aparelho)).toEqual(aparelhoAntes); // conferida não é devolvida: o estoque espera a aprovação
    expect(await comoLoja(ana, CONFERIR, [d?.id, capa?.id, "", "novo"])).toBe("recebida");
    expect(await saldo(cat.capa)).toEqual(capaAntes);
    expect(await recusaALoja(ana, APROVAR, [d?.id])).toBe("42501");

    const r = await comoLoja<Aprovada>(dono, APROVAR, [d?.id]);
    expect(r).toMatchObject({ situacao: "reembolso_aprovado", repetida: false });
    expect(r.venda_devolucao).toEqual(expect.any(Number));
    expect(await comoLoja<Aprovada>(dono, APROVAR, [d?.id])).toMatchObject({ repetida: true });
    expect(await saldo(cat.capa)).toEqual({ quantidade: (capaAntes?.quantidade ?? 0) + 1, reservado: capaAntes?.reservado });
    expect(await saldo(cat.aparelho)).toEqual({ quantidade: (aparelhoAntes?.quantidade ?? 0) + 1, reservado: aparelhoAntes?.reservado });
    expect(await linhas("select situacao, condicao, em_estoque from public.itens_serializados where imei = $1", [imei]))
      .toEqual([{ situacao: "disponivel", condicao: "seminovo", em_estoque: true }]);
    expect(await linhas("select valor_centavos::int as valor, motivo, caixa_id from public.venda_devolucoes where venda_id = $1", [venda])).toEqual([
      { valor: 157_800, motivo: `Desistência nº ${d?.numero} pelo site (direito de arrependimento, art. 49 do CDC)`, caixa_id: null }]);
    expect(await linhas(`select r.meio, r.valor_centavos::int as valor from public.venda_devolucao_reembolsos r
      join public.venda_devolucoes d on d.id = r.devolucao_id where d.venda_id = $1`, [venda])).toEqual([{ meio: "link_pagamento", valor: 157_800 }]);
    expect(await linhas("select meio, valor_centavos::int as valor, situacao from public.estornos_externos where venda_id = $1", [venda]))
      .toEqual([{ meio: "link_pagamento", valor: 157_800, situacao: "pendente" }]);
    expect(await linhas("select devolvido_centavos::int as v from public.vendas where id = $1", [venda])).toEqual([{ v: 157_800 }]);
    expect(await filaAsaas(d?.id as string)).toHaveLength(1);
    const painel = await comoLoja<{ reembolsos: object[]; estornos: object[] }>(dono,
      "select public.financeiro_painel(now() - interval '1 day', now() + interval '1 day', $1) as v", [ids.lojaA]);
    expect(painel.reembolsos).toContainEqual(expect.objectContaining({ meio: "link_pagamento", quantidade: 1, valor: 157_800 }));
    expect(painel.estornos).toContainEqual(expect.objectContaining({ situacao: "pendente", quantidade: 1, valor: 157_800 }));

    // O estorno feito no painel da Asaas (o aviso e a reconsulta de sempre) fecha a devolução e confirma o estorno externo.
    await estornar(p);
    expect((await devolucoesDo(p.pedido)).map((x) => x.situacao)).toEqual(["reembolsada"]);
    expect(await linhas("select situacao, confirmado_por, comprovante from public.estornos_externos where venda_id = $1", [venda]))
      .toEqual([{ situacao: "confirmado", confirmado_por: ids.dono, comprovante: `Estorno Asaas ${p.id}` }]);
    expect((await filaAsaas(d?.id as string))[0]?.situacao).toBe("feito");
    expect(await consultar(p)).toMatchObject({ motivo: "ja_estornado", devolucao: { situacao: "reembolsada" } });
  });

  it("a fila da Asaas: só a chave secreta; envia uma vez; o incerto vai para a conciliação e só o Dono pede de novo; a conferência que mostra o estorno fecha a devolução", async () => {
    const p = await pedidoPago([cat.capa]);
    await desistir(p);
    const [d] = await devolucoesDo(p.pedido);
    const dono = await naLoja(ids.dono, ids.lojaA);
    await comoLoja(dono, APROVAR, [d?.id]);
    const ana = await vendedoraComCaixa();
    expect(await recusaALoja(ana, "select public.devolucao_estornos_a_enviar(10)")).toBe("42501");
    expect(await recusaALoja(ana, "select public.devolucao_estorno_conferido($1, '{}'::jsonb)", [d?.id])).toBe("42501");

    const lote = await servico<object[]>("select public.devolucao_estornos_a_enviar(10) as v");
    expect(lote).toEqual([{ id: d?.id, pagamento: p.id, valor_centavos: 7_900, tentativa: 1, descricao: `Desistência nº ${d?.numero} (art. 49 do CDC)` }]);
    expect(await servico("select public.devolucao_estornos_a_enviar(10) as v")).toEqual([]); // reservado
    expect(await servico("select public.devolucao_estorno_enviando($1) as v", [d?.id])).toBe(true);
    expect(await servico("select public.devolucao_estorno_enviando($1) as v", [d?.id])).toBe(false);
    expect(await servico("select public.devolucao_estorno_resultado($1, 'incerto', 'sem resposta da Asaas') as v", [d?.id])).toBe("incerto");
    expect((await pagamento(p.pagamento))?.divergencia).toBe("estorno da desistência sem resposta da Asaas: confira no painel antes de pedir de novo");
    const conciliacao = await comoLoja<{ provedores: { provedor: string; em_conferencia: number }[] }>(dono,
      "select public.pagamentos_do_site_por_provedor(now() - interval '1 day', now() + interval '1 day', $1) as v", [ids.lojaA]);
    expect(conciliacao.provedores).toContainEqual(expect.objectContaining({ provedor: "asaas", em_conferencia: 1 }));
    const fila = await comoLoja<{ id: string; pode_pedir_de_novo: boolean; estorno: { situacao: string } }[]>(dono, "select public.loja_devolucoes_da_loja() as v");
    expect(fila.find((x) => x.id === d?.id)).toMatchObject({ pode_pedir_de_novo: true, estorno: { situacao: "incerto" } });

    expect(await recusaALoja(ana, DE_NOVO, [d?.id, "Cliente cobrou"])).toBe("42501");
    expect(await recusaALoja(await naLoja(ids.gerenteB, ids.lojaB), DE_NOVO, [d?.id, "Cliente cobrou"])).toBe("42501");
    expect(await recusaALoja(await naLoja(ids.dono, ids.lojaA, amrDaSenha(3 * 3600)), DE_NOVO, [d?.id, "Cliente cobrou"])).toBe("OR033");
    expect(await comoLoja(dono, DE_NOVO, [d?.id, "Conferido no painel: não estornou"])).toBe("pedido_de_novo");
    expect(await comoLoja(dono, DE_NOVO, [d?.id, "Conferido no painel: não estornou"])).toBe("ja_pedido");
    expect((await pagamento(p.pagamento))?.divergencia).toBeNull();

    expect(await servico("select public.devolucao_estornos_a_enviar(10) as v")).toEqual([expect.objectContaining({ id: d?.id, tentativa: 2 })]);
    expect(await servico("select public.devolucao_estorno_enviando($1) as v", [d?.id])).toBe(true);
    expect(await servico("select public.devolucao_estorno_resultado($1, 'enviado', 'aceito pela Asaas') as v", [d?.id])).toBe("enviado");
    expect(await servico("select public.devolucao_estornos_a_conferir(10) as v")).toEqual([{ id: d?.id, pagamento: p.id, valor_centavos: 7_900, situacao: "enviado" }]);
    const consulta = (situacao: string, extra: object = {}) => JSON.stringify({ id_no_provedor: p.id, valor_centavos: 7_900, situacao, estornado_centavos: 0, ...extra });
    expect(await recusaAoServico("select public.devolucao_estorno_conferido($1, $2::jsonb)",
      [d?.id, JSON.stringify({ id_no_provedor: "pay_de_outro", valor_centavos: 7_900, situacao: "estornado", estornado_centavos: 7_900 })])).toBe("22023");
    expect(await servico("select public.devolucao_estorno_conferido($1, $2::jsonb) as v", [d?.id, consulta("desconhecida", { motivo: "estorno_em_andamento" })])).toBe("em_andamento");
    expect((await filaAsaas(d?.id as string))[0]?.situacao).toBe("enviado");
    expect(await servico("select public.devolucao_estorno_conferido($1, $2::jsonb) as v",
      [d?.id, consulta("estornado", { estornado_centavos: 7_900, status: "REFUNDED" })])).toBe("estornado");
    expect((await devolucoesDo(p.pedido)).map((x) => x.situacao)).toEqual(["reembolsada"]);
    expect(await pagamento(p.pagamento)).toMatchObject({ situacao: "estornado", divergencia: null });
    expect((await filaAsaas(d?.id as string))[0]?.situacao).toBe("feito");
    expect(await servico("select public.devolucao_estorno_conferido($1, $2::jsonb) as v",
      [d?.id, consulta("estornado", { estornado_centavos: 7_900 })])).toBe("ja_registrado");
    expect(await recusaALoja(dono, DE_NOVO, [d?.id, "De novo"])).toBe("22023"); // já reembolsada
  });

  it("o enviado que a Asaas não mostra vira incerto; o envio que caiu no meio também; sem resposta, nada sai de novo sozinho", async () => {
    const p = await pedidoPago([cat.capa]);
    await desistir(p);
    const [d] = await devolucoesDo(p.pedido);
    await comoLoja(await naLoja(ids.dono, ids.lojaA), APROVAR, [d?.id]);
    await servico("select public.devolucao_estornos_a_enviar(10) as v");
    await servico("select public.devolucao_estorno_enviando($1) as v", [d?.id]);
    await servico("select public.devolucao_estorno_resultado($1, 'enviado', 'aceito pela Asaas') as v", [d?.id]);
    expect(await servico("select public.devolucao_estorno_conferido($1, $2::jsonb) as v",
      [d?.id, JSON.stringify({ id_no_provedor: p.id, valor_centavos: 7_900, situacao: "pago", estornado_centavos: 0 })])).toBe("sem_estorno");
    expect((await filaAsaas(d?.id as string))[0]?.situacao).toBe("incerto");
    expect((await pagamento(p.pagamento))?.divergencia).toMatch(/sem resposta da Asaas/);
    expect(await servico("select public.devolucao_estornos_a_enviar(10) as v")).toEqual([]);

    // O worker caiu no meio do envio: passada a reserva, "enviando" vira incerto.
    const q = await pedidoPago([cat.capa]);
    await desistir(q);
    const [e] = await devolucoesDo(q.pedido);
    await comoLoja(await naLoja(ids.dono, ids.lojaA), APROVAR, [e?.id]);
    await servico("select public.devolucao_estornos_a_enviar(10) as v");
    await servico("select public.devolucao_estorno_enviando($1) as v", [e?.id]);
    await db.query("update privado.devolucao_estornos_asaas set reservado_ate = now() - interval '1 second' where devolucao_id = $1", [e?.id]);
    expect(await servico("select public.devolucao_estornos_a_enviar(10) as v")).toEqual([]);
    expect(await filaAsaas(e?.id as string)).toEqual([expect.objectContaining({ situacao: "incerto", ultima_falha: "o envio não terminou: confira no painel da Asaas" })]);
    expect((await pagamento(q.pagamento))?.divergencia).toMatch(/sem resposta da Asaas/);
  });

  it("a PicPay: a aprovação pede o estorno pela fila que já existe (sem a fila da Asaas); o recusado volta ao Dono pelo pedido de estorno dela; a consulta da PicPay fecha a devolução", async () => {
    const p = await pedidoPicPay([cat.capa]);
    expect(await desistir(p)).toMatchObject({ devolucao: { situacao: "pedida", provedor: "picpay", valor_centavos: 7_900 } });
    const [d] = await devolucoesDo(p.pedido);
    const dono = await naLoja(ids.dono, ids.lojaA);
    expect(await comoLoja<Aprovada>(dono, APROVAR, [d?.id])).toMatchObject({ situacao: "reembolso_aprovado" });
    expect(await pagamento(p.pagamento)).toMatchObject({ situacao: "pago", estorno_situacao: "pedido", estorno_pedido_por: ids.dono,
      estorno_motivo: `Desistência nº ${d?.numero} pelo site (direito de arrependimento, art. 49 do CDC)` });
    expect(await filaAsaas(d?.id as string)).toEqual([]);
    expect(await servico("select public.devolucao_estornos_a_enviar(10) as v")).toEqual([]);

    expect(await servico("select public.picpay_estornos_a_fazer(10) as v")).toEqual([{ id: p.pagamento, cobranca: p.link, valor_centavos: 7_900 }]);
    expect(await servico("select public.picpay_estorno_enviando($1) as v", [p.pagamento])).toBe(true);
    expect(await servico("select public.picpay_estorno_resultado($1, 'recusado', 'saldo insuficiente na PicPay') as v", [p.pagamento])).toBe("recusado");
    const fila = await comoLoja<{ id: string; pode_pedir_de_novo: boolean; estorno: { situacao: string; falha: string | null } }[]>(dono, "select public.loja_devolucoes_da_loja() as v");
    expect(fila.find((x) => x.id === d?.id)).toMatchObject({ pode_pedir_de_novo: true, estorno: { situacao: "recusado", falha: "saldo insuficiente na PicPay" } });
    const ana = await vendedoraComCaixa();
    expect(await recusaALoja(ana, DE_NOVO, [d?.id, "Saldo reposto"])).toBe("42501");
    expect(await comoLoja(dono, DE_NOVO, [d?.id, "Saldo reposto na PicPay"])).toBe("pedido_de_novo");
    expect((await pagamento(p.pagamento))?.estorno_situacao).toBe("pedido");

    expect(await servico("select public.picpay_estorno_enviando($1) as v", [p.pagamento])).toBe(true);
    expect(await servico("select public.picpay_consulta_aplicar($1, $2::jsonb) as v", [p.pagamento, JSON.stringify({
      id_no_provedor: p.id, cobranca: p.link, valor_centavos: 7_900, estornado_centavos: 7_900, situacao: "estornado" })])).toBe("estorno_registrado");
    expect((await devolucoesDo(p.pedido)).map((x) => x.situacao)).toEqual(["reembolsada"]);
    expect(await consultar(p)).toMatchObject({ devolucao: { situacao: "reembolsada", provedor: "picpay" } });
  });

  it("a desistência antes da retirada segura a conclusão da venda do pedido (OR075), antes e depois da aprovação", async () => {
    const p = await pedidoPicPay([cat.capa]);
    const ana = await vendedoraComCaixa();
    const venda = await atender(ana, p.pedido);
    expect(await desistir(p)).toMatchObject({ devolucao: { situacao: "pedida", retirado: false } });
    expect(await recusaALoja(ana, CONCLUIR, [venda, "[]", chave("concluir")])).toBe("OR075");
    const [d] = await devolucoesDo(p.pedido);
    await comoLoja(await naLoja(ids.dono, ids.lojaA), APROVAR, [d?.id]);
    expect(await linhas("select situacao from public.loja_pedidos where id = $1", [p.pedido])).toEqual([{ situacao: "atendido" }]);
    expect(await recusaALoja(ana, CONCLUIR, [venda, "[]", chave("concluir")])).toBe("OR075");
    expect(await linhas("select situacao from public.vendas where id = $1", [venda])).toEqual([{ situacao: "rascunho" }]);
  });

  it("a recusa: só o gerente, com o motivo; a desistência fica recusada, o estoque não muda e o cliente pode pedir de novo dentro do prazo", async () => {
    const p = await pedidoPago([cat.capa]);
    const ana = await vendedoraComCaixa();
    await retirar(p, ana);
    const capaAntes = await saldo(cat.capa);
    await desistir(p);
    const [d] = await devolucoesDo(p.pedido);
    const dono = await naLoja(ids.dono, ids.lojaA);
    expect(await recusaALoja(ana, RECUSAR, [d?.id, "Trouxe outra capa"])).toBe("42501");
    expect(await recusaALoja(dono, RECUSAR, [d?.id, " "])).toBe("22023");
    expect(await comoLoja(dono, RECUSAR, [d?.id, "Trouxe outra capa, não a vendida"])).toBe(true);
    expect(await comoLoja(dono, RECUSAR, [d?.id, "Trouxe outra capa, não a vendida"])).toBe(false);
    expect(await recusaALoja(dono, APROVAR, [d?.id])).toBe("22023");
    expect(await saldo(cat.capa)).toEqual(capaAntes);
    expect(await consultar(p)).toMatchObject({ motivo: null, devolucao: {
      situacao: "recusada", motivo_recusa: "unidade_divergente", explicacao_recusa: "Trouxe outra capa, não a vendida" } });
    expect(await desistir(p)).toMatchObject({ repetida: false, devolucao: { situacao: "pedida" } });
    expect((await devolucoesDo(p.pedido)).map((x) => [x.situacao, x.recusada_por])).toEqual([["recusada", ids.dono], ["pedida", null]]);
    expect(await erroDe(() => db.query("delete from public.loja_devolucoes where id = $1", [d?.id]))).toBe("42501");
  });

  it("a fila da loja: só a do turno; quem vende vê as unidades (o IMEI só com o final), o estorno e os contratos acessórios; decidir é do gerente", async () => {
    const p = await pedidoPago([cat.aparelho]);
    const ana = await vendedoraComCaixa();
    await retirar(p, ana);
    await desistir(p);
    const [d] = await devolucoesDo(p.pedido);
    const [aparelho] = await unidadesDa(d?.id as string);
    type Linha = { id: string; numero: number; pode_decidir: boolean; pedido: { codigo: string; whatsapp_mascarado: string }; unidades: { tipo: string; final_do_identificador: string; produto: string }[]; contratos: unknown[]; estorno: { pagamento: string; situacao: string | null } };
    const daAna = await comoLoja<Linha[]>(ana, "select public.loja_devolucoes_da_loja() as v");
    expect(daAna).toEqual([expect.objectContaining({ id: d?.id, numero: d?.numero, pode_decidir: false, contratos: [],
      pedido: expect.objectContaining({ codigo: p.codigo }), estorno: expect.objectContaining({ pagamento: "pago", situacao: null }),
      unidades: [expect.objectContaining({ tipo: "aparelho", produto: "Galaxy A15", final_do_identificador: aparelho?.imei?.slice(-4) })] })]);
    expect(JSON.stringify(daAna)).not.toContain(aparelho?.imei as string);
    expect(JSON.stringify(daAna)).not.toContain(p.whatsapp);
    expect((await comoLoja<Linha[]>(await naLoja(ids.dono, ids.lojaA), "select public.loja_devolucoes_da_loja() as v"))[0]?.pode_decidir).toBe(true);
    expect(await comoLoja(await naLoja(ids.gerenteB, ids.lojaB), "select public.loja_devolucoes_da_loja() as v")).toEqual([]);
    expect(await recusaALoja(await naLoja(ids.tecnico, ids.assistencia), "select public.loja_devolucoes_da_loja()")).toBe("P0002");
  });

  it("a auditoria: quem pediu (o cliente, sem login), quem conferiu, quem aprovou, quando e o valor; o pedido do estorno pela Asaas também", async () => {
    const p = await pedidoPago([cat.capa]);
    const ana = await vendedoraComCaixa();
    await retirar(p, ana);
    await desistir(p);
    const [d] = await devolucoesDo(p.pedido);
    const [capa] = await unidadesDa(d?.id as string);
    await comoLoja(ana, CONFERIR, [d?.id, capa?.id, "", "novo"]);
    const dono = await naLoja(ids.dono, ids.lojaA);
    await comoLoja(dono, APROVAR, [d?.id]);
    const trilha = await linhas<{ acao: string; usuario_id: string | null; motivo: string; situacao: string; valor: number }>(`
      select acao, usuario_id, motivo, depois ->> 'situacao' as situacao, (depois ->> 'valor_centavos')::int as valor
      from public.auditoria where alvo_id = $1 and acao like 'loja_devolucoes.%' order by id`, [d?.id]);
    expect(trilha).toEqual([
      { acao: "loja_devolucoes.criado", usuario_id: null, situacao: "pedida", valor: 7_900,
        motivo: "Desistência pedida pelo cliente no site (art. 49 do CDC), com o código e o WhatsApp do pedido" },
      { acao: "loja_devolucoes.alterado", usuario_id: ids.vendedorA, situacao: "recebida", valor: 7_900,
        motivo: `Desistência nº ${d?.numero}: todas as unidades conferidas na loja` },
      { acao: "loja_devolucoes.alterado", usuario_id: ids.dono, situacao: "reembolso_aprovado", valor: 7_900,
        motivo: `Reembolso aprovado: Desistência nº ${d?.numero} pelo site (direito de arrependimento, art. 49 do CDC)` },
    ]);
    expect(await linhas("select acao, usuario_id, motivo from public.auditoria where alvo_id = $1 and acao = 'loja_devolucao_unidades.alterado'", [capa?.id]))
      .toEqual([{ acao: "loja_devolucao_unidades.alterado", usuario_id: ids.vendedorA, motivo: `Unidade da desistência nº ${d?.numero} conferida na loja` }]);
    expect(await linhas(`select usuario_id, (depois ->> 'valor_centavos')::int as valor from public.auditoria
      where acao = 'devolucao_estornos_asaas.criado' and depois ->> 'devolucao_id' = $1`, [d?.id])).toEqual([{ usuario_id: ids.dono, valor: 7_900 }]);
  });
});
