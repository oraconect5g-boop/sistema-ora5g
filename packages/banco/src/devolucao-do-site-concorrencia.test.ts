// A desistência do pedido pago pelo site (ORA-ONLINE-005; ADR-032) num PostgreSQL 17 de verdade: dois cliques ou duas abas
// não devolvem duas vezes.
//   * duas abas do cliente desistem ao mesmo tempo: a segunda espera a trava do pedido e volta a mesma desistência;
//   * duas abas do gerente aprovam ao mesmo tempo: a segunda espera a trava da desistência e volta "repetida" (uma devolução
//     na venda, a unidade de volta ao estoque uma vez, um reembolso e um pedido de estorno);
//   * a desistência e a conclusão da venda do pedido disputando a trava do pagamento: a conclusão que chega depois da
//     desistência é recusada (OR075); a desistência que chega depois da conclusão vai para a conferência da unidade.
// Dados FICTÍCIOS (o pagamento pela PicPay gravado direto); o banco é descartado no fim.
import type pg from "pg";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";

import { amrDaSenha } from "./banco-de-teste";
import { ids, montarCenario } from "./cenario";
import { cat, montarCatalogo } from "./cenario-catalogo";
import { executor, iniciarPostgresReal, type PostgresReal } from "./postgres-real";

let servidor: PostgresReal;
let admin: pg.Client;
let a: pg.Client;
let b: pg.Client;
const pid = new Map<pg.Client, number>();
type Sessao = { usuario: string; sessao: string };
let vendedora: Sessao;
let dono: Sessao;

let sessoes = 0;
let numeros = 0;
let chaves = 0;
const chave = (p: string) => `${p}:arrep-conc:${String(++chaves).padStart(5, "0")}`;

/** Abre a transação: com sessão, como quem trabalha na loja A logado; sem, como o visitante do site (papel anon). */
async function abrir(cliente: pg.Client, sessao?: Sessao) {
  await cliente.query("begin");
  if (sessao) {
    await cliente.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: sessao.usuario, session_id: sessao.sessao, role: "authenticated", amr: amrDaSenha() })]);
    await cliente.query("set local role authenticated");
  } else {
    await cliente.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ role: "anon" })]);
    await cliente.query("set local role anon");
  }
}
/** Uma chamada inteira (abre, chama, confirma; desfaz se der erro), como a API faz. */
async function chamada<T>(cliente: pg.Client, sessao: Sessao | undefined, sql: string, params: unknown[]): Promise<T> {
  await abrir(cliente, sessao);
  try {
    const r = await cliente.query<{ v: T }>(sql, params);
    await cliente.query("commit");
    return r.rows[0]?.v as T;
  } catch (e) {
    await cliente.query("rollback").catch(() => {});
    throw e;
  }
}
async function sessaoNaLoja(usuario: string): Promise<Sessao> {
  const sessao = { usuario, sessao: `4e600000-0000-4000-8000-${String(++sessoes).padStart(12, "0")}` };
  await admin.query("insert into auth.sessions (id, user_id) values ($1, $2)", [sessao.sessao, usuario]);
  await chamada(admin, sessao, "select public.selecionar_unidade($1) as v", [ids.lojaA]);
  return sessao;
}
async function esperarTrava(cliente: pg.Client) {
  for (let i = 0; i < 400; i++) {
    const { rows } = await admin.query<{ espera: string | null }>("select wait_event_type as espera from pg_stat_activity where pid = $1", [pid.get(cliente)]);
    if (rows[0]?.espera === "Lock") return;
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error("a segunda conexão não ficou esperando a trava da primeira");
}
const codigo = (e: unknown) => (e as { code?: string }).code ?? "sem-codigo";
const valor = async <T>(sql: string, params: unknown[] = []) => (await admin.query<{ v: T }>(sql, params)).rows[0]?.v as T;

type Pedido = { codigo: string; whatsapp: string; pedido: string };
/** Um pedido do site com uma capa, pago pela PicPay (a cobrança paga gravada direto, fictícia). */
async function pedidoPago(): Promise<Pedido> {
  const whatsapp = `4198${String(++numeros).padStart(7, "0")}`;
  const { codigo: c } = await chamada<{ codigo: string }>(a, undefined, "select public.loja_pedir($1, $2, $3::jsonb, 'Cliente do Site', $4, $5) as v",
    [ids.organizacao, ids.lojaA, JSON.stringify([{ variante: cat.capa }]), whatsapp, chave("p")]);
  const pedido = await valor<string>("select id as v from public.loja_pedidos where codigo = $1", [c]);
  await admin.query(`insert into public.loja_pagamentos (id, organizacao_id, unidade_id, pedido_id, provedor, valor_centavos, situacao, link_id,
      id_no_provedor, pix_copia_e_cola, pix_expira_em, pago_em)
    select x.id, p.organizacao_id, p.unidade_id, p.id, 'picpay', p.total_centavos, 'pago', x.id::text, $2, '00020101021226940014COM.PICPAY.P2B01-ficticio',
      now() + interval '1 hour', now()
    from public.loja_pedidos p cross join (select gen_random_uuid() as id) x where p.id = $1`, [pedido, `pp-conc-${numeros}`]);
  return { codigo: c, whatsapp, pedido };
}
const atender = async (p: Pedido) =>
  (await chamada<{ venda: string }>(a, vendedora, "select public.loja_pedido_atender($1, $2) as v", [p.pedido, chave("atender")])).venda;
const CONCLUIR = "select public.concluir_venda($1, '[]'::jsonb, '{}'::jsonb, $2) as v";
const PEDIR = "select public.loja_arrependimento_pedir($1, $2, $3) as v";
const APROVAR = "select public.loja_devolucao_aprovar($1) as v";
type Situacao = { repetida: boolean; devolucao: { numero: number; situacao: string; retirado: boolean } };
const capaNaLojaA = () => valor<number>("select quantidade as v from public.estoque_saldos where unidade_id = $1 and variante_id = $2", [ids.lojaA, cat.capa]);

beforeAll(async () => {
  servidor = await iniciarPostgresReal();
  admin = await servidor.conectar();
  await montarCenario(executor(admin));
  await montarCatalogo(executor(admin));
  await admin.query("update public.produtos set publicar_online = true where id = $1", [cat.produtoCapa]);
  await admin.query("select privado.lancar_movimento($1, $2, 20, 'entrada_importacao', null, null, null, null, 'arrep-conc:capas')", [ids.lojaA, cat.capa]);
  for (const cliente of [(a = await servidor.conectar()), (b = await servidor.conectar())]) {
    pid.set(cliente, (await cliente.query<{ pid: number }>("select pg_backend_pid() as pid")).rows[0]?.pid ?? 0);
  }
  vendedora = await sessaoNaLoja(ids.vendedorA);
  dono = await sessaoNaLoja(ids.dono);
  await chamada(a, vendedora, "select public.abrir_caixa(10000, $1) as v", [chave("caixa")]);
}, 120_000);

// Um teste que falha no meio não deixa transação aberta (e travas) para o próximo.
afterEach(async () => { for (const cliente of [a, b]) await cliente.query("rollback").catch(() => {}); });

afterAll(async () => {
  for (const cliente of [a, b, admin]) await cliente?.end().catch(() => {});
  await servidor?.parar();
});

describe("a desistência pelo site com duas abas no PostgreSQL 17 (ONLINE-005)", () => {
  it("duas abas do cliente desistem ao mesmo tempo: a segunda espera a trava do pedido e volta a mesma desistência", async () => {
    const p = await pedidoPago();
    await abrir(a);
    const primeira = (await a.query<{ v: Situacao }>(PEDIR, [ids.organizacao, p.codigo, p.whatsapp])).rows[0]?.v;
    await abrir(b);
    const segunda = b.query<{ v: Situacao }>(PEDIR, [ids.organizacao, p.codigo, p.whatsapp]).then((r) => r.rows[0]?.v);
    await esperarTrava(b);
    await a.query("commit");
    const depois = await segunda;
    await b.query("commit");
    expect(primeira).toMatchObject({ repetida: false, devolucao: { situacao: "pedida" } });
    expect(depois).toMatchObject({ repetida: true, devolucao: { numero: primeira?.devolucao.numero, situacao: "pedida" } });
    expect(await valor<number>("select count(*)::int as v from public.loja_devolucoes where pedido_id = $1", [p.pedido])).toBe(1);
  });

  it.each(["novo", "avariado"])("%s, duas abas do gerente aprovam ao mesmo tempo: uma devolução na venda, a unidade de volta uma vez, um reembolso e um pedido de estorno", async (condicao) => {
    const p = await pedidoPago();
    const venda = await atender(p);
    await chamada(a, vendedora, CONCLUIR, [venda, chave("concluir")]);
    await chamada(a, undefined, PEDIR, [ids.organizacao, p.codigo, p.whatsapp]);
    const devolucao = await valor<string>("select id as v from public.loja_devolucoes where pedido_id = $1", [p.pedido]);
    const unidade = await valor<string>("select id as v from public.loja_devolucao_unidades where devolucao_id = $1", [devolucao]);
    expect(await chamada(a, vendedora, "select public.loja_devolucao_conferir($1, $2, '', $3) as v", [devolucao, unidade, condicao])).toBe("recebida");
    const reservado = () => valor<number>("select reservado as v from public.estoque_saldos where unidade_id = $1 and variante_id = $2", [ids.lojaA, cat.capa]);
    const reservaAntes = await reservado();
    const antes = await capaNaLojaA();

    await abrir(a, dono);
    const primeira = (await a.query<{ v: { repetida: boolean; situacao: string } }>(APROVAR, [devolucao])).rows[0]?.v;
    await abrir(b, dono);
    const segunda = b.query<{ v: { repetida: boolean; situacao: string } }>(APROVAR, [devolucao]).then((r) => r.rows[0]?.v);
    await esperarTrava(b);
    await a.query("commit");
    const depois = await segunda;
    await b.query("commit");
    expect(primeira).toMatchObject({ repetida: false, situacao: "reembolso_aprovado" });
    expect(depois).toMatchObject({ repetida: true, situacao: "reembolso_aprovado" });
    expect(await valor<number>("select count(*)::int as v from public.venda_devolucoes where venda_id = $1", [venda])).toBe(1);
    expect(await valor<number>(`select count(*)::int as v from public.venda_devolucao_reembolsos r join public.venda_devolucoes d on d.id = r.devolucao_id
      where d.venda_id = $1`, [venda])).toBe(1);
    expect(await valor<number>("select count(*)::int as v from public.estornos_externos where venda_id = $1", [venda])).toBe(1);
    expect(await reservado()).toBe(reservaAntes + (condicao === "avariado" ? 1 : 0));
    expect(await capaNaLojaA()).toBe(antes + 1);
    expect(await valor<string>("select estorno_situacao as v from public.loja_pagamentos where pedido_id = $1", [p.pedido])).toBe("pedido");
  });

  it("a conclusão da venda que espera a desistência antes da retirada é recusada (OR075); a desistência que espera a conclusão vai para a conferência", async () => {
    const p = await pedidoPago();
    const venda = await atender(p);
    await abrir(a);
    expect((await a.query<{ v: Situacao }>(PEDIR, [ids.organizacao, p.codigo, p.whatsapp])).rows[0]?.v).toMatchObject({ devolucao: { retirado: false } });
    await abrir(b, vendedora);
    const conclusao = b.query(CONCLUIR, [venda, chave("concluir")]).then(() => "ok", codigo);
    await esperarTrava(b);
    await a.query("commit");
    expect(await conclusao).toBe("OR075");
    await b.query("rollback");
    expect(await valor<string>("select situacao as v from public.vendas where id = $1", [venda])).toBe("rascunho");

    const q = await pedidoPago();
    const outra = await atender(q);
    await abrir(a, vendedora);
    await a.query(CONCLUIR, [outra, chave("concluir")]);
    await abrir(b);
    const desistencia = b.query<{ v: Situacao }>(PEDIR, [ids.organizacao, q.codigo, q.whatsapp]).then((r) => r.rows[0]?.v);
    await esperarTrava(b);
    await a.query("commit");
    expect(await desistencia).toMatchObject({ repetida: false, devolucao: { situacao: "pedida", retirado: true } });
    await b.query("commit");
    expect(await valor<number>(`select count(*)::int as v from public.loja_devolucao_unidades u join public.loja_devolucoes d on d.id = u.devolucao_id
      where d.pedido_id = $1`, [q.pedido])).toBe(1);
  });
});
