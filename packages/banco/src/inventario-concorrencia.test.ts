// J03 (27/12): contagem e aprovação de inventário disputando o mesmo item da loja, num PostgreSQL 17 de verdade. O par
// aberto antes de 20261227013000 (dois inventários da loja com o mesmo item) é gravado direto no banco. As duas funções
// pegam a trava da loja (inventário → loja → item/saldo) e gravam a hora de depois dela:
//   * a aprovação A segura a trava; a contagem B espera, lê o saldo já ajustado e o 2º inventário aprova com ajuste zero;
//   * a contagem B segura a trava (lê o saldo de antes); a aprovação A espera; o 2º inventário é recusado (OR001).
// Nos dois, uma perda só. Dados FICTÍCIOS; o banco é descartado no fim.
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

beforeAll(async () => {
  servidor = await iniciarPostgresReal();
  admin = await servidor.conectar();
  await montarCenario(executor(admin));
  await montarCatalogo(executor(admin));
  for (const cliente of [(a = await servidor.conectar()), (b = await servidor.conectar())]) {
    pid.set(cliente, (await cliente.query<{ pid: number }>("select pg_backend_pid() as pid")).rows[0]?.pid ?? 0);
  }
}, 120_000);
afterEach(async () => { for (const cliente of [a, b]) await cliente.query("rollback").catch(() => {}); });
afterAll(async () => {
  for (const cliente of [a, b, admin]) await cliente?.end().catch(() => {});
  await servidor?.parar();
});

type Sessao = { usuario: string; sessao: string };
let sessoes = 0;
let chaves = 0;
async function abrir(cliente: pg.Client, s: Sessao) {
  await cliente.query("begin");
  await cliente.query("select set_config('request.jwt.claims', $1, true)",
    [JSON.stringify({ sub: s.usuario, session_id: s.sessao, role: "authenticated", amr: amrDaSenha() })]);
  await cliente.query("set local role authenticated");
}
async function naLoja(usuario: string, unidade: string): Promise<Sessao> {
  const s = { usuario, sessao: `4e710000-0000-4000-8000-${String(++sessoes).padStart(12, "0")}` };
  await admin.query("insert into auth.sessions (id, user_id) values ($1, $2)", [s.sessao, usuario]);
  await abrir(admin, s);
  await admin.query("select public.selecionar_unidade($1)", [unidade]);
  await admin.query("commit");
  return s;
}
async function esperarTrava(cliente: pg.Client) {
  for (let i = 0; i < 400; i++) {
    const { rows } = await admin.query<{ espera: string | null }>("select wait_event_type as espera from pg_stat_activity where pid = $1", [pid.get(cliente)]);
    if (rows[0]?.espera === "Lock") return;
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error("a segunda conexão não ficou esperando a trava da primeira");
}
async function chamada<T>(cliente: pg.Client, s: Sessao, sql: string, params: unknown[]): Promise<T> {
  await abrir(cliente, s);
  try {
    const r = await cliente.query<{ v: T }>(sql, params);
    await cliente.query("commit");
    return r.rows[0]?.v as T;
  } catch (e) {
    await cliente.query("rollback").catch(() => {});
    throw e;
  }
}

const CONTAR = "select public.inventario_contar($1, $2, $3, null) as v";
const ENVIAR = "select public.inventario_enviar($1, 'Contagem') as v";
const DECIDIR = "select public.inventario_decidir($1, true, 'Conferido') as v";
const saldo = async () => Number((await admin.query<{ q: number }>(
  "select quantidade as q from public.estoque_saldos where unidade_id = $1 and variante_id = $2", [ids.lojaB, cat.capa])).rows[0]?.q);
const perdas = async () => Number((await admin.query<{ n: string }>(
  "select count(*) as n from public.estoque_movimentos where unidade_id = $1 and variante_id = $2 and tipo = 'perda'", [ids.lojaB, cat.capa])).rows[0]?.n);
/** O par de antes desta versão: dois inventários da loja B com a capa, em contagem. */
async function parAntigo(): Promise<[string, string]> {
  const par: string[] = [];
  for (let i = 0; i < 2; i++) {
    const { rows } = await admin.query<{ id: string }>(`insert into public.inventarios (organizacao_id, unidade_id, descricao, chave, criado_por)
      values ($1, $2, 'Capas', $3, $4) returning id`, [ids.organizacao, ids.lojaB, `form:inv:conc:${++chaves}`, ids.gerenteB]);
    par.push(rows[0]?.id ?? "");
    await admin.query("insert into public.inventario_itens (inventario_id, organizacao_id, variante_id, tipo) values ($1, $2, $3, 'acessorio')",
      [par[i], ids.organizacao, cat.capa]);
  }
  return [par[0] ?? "", par[1] ?? ""];
}

describe("J03: inventário sem perda repetida no PostgreSQL 17", () => {
  it("a aprovação segura a trava; a contagem espera, lê o saldo ajustado e o 2º aprova com ajuste zero", async () => {
    const [gerente, dono] = [await naLoja(ids.gerenteB, ids.lojaB), await naLoja(ids.dono, ids.lojaA)];
    const [primeiro, segundo] = await parAntigo();
    const [s0, p0] = [await saldo(), await perdas()];
    await chamada(a, gerente, CONTAR, [primeiro, cat.capa, s0 - 1]);
    await chamada(a, gerente, ENVIAR, [primeiro]);
    await abrir(a, dono);
    await a.query(DECIDIR, [primeiro]);
    await abrir(b, gerente);
    const contagem = b.query(CONTAR, [segundo, cat.capa, s0 - 1]);
    await esperarTrava(b);
    await a.query("commit");
    expect((await contagem).rows[0]?.v).toEqual({ sistema: s0 - 1, contado: s0 - 1 });
    await b.query("commit");
    await chamada(b, gerente, ENVIAR, [segundo]);
    expect(await chamada(b, dono, DECIDIR, [segundo])).toMatchObject({ situacao: "aprovado", ajustes: 0 });
    expect([await saldo(), await perdas()]).toEqual([s0 - 1, p0 + 1]);
  });

  it("a contagem segura a trava (saldo de antes); a aprovação espera; o 2º é recusado (OR001) e não há 2ª perda", async () => {
    const [gerente, dono] = [await naLoja(ids.gerenteB, ids.lojaB), await naLoja(ids.dono, ids.lojaA)];
    const [primeiro, segundo] = await parAntigo();
    const [s0, p0] = [await saldo(), await perdas()];
    await chamada(a, gerente, CONTAR, [primeiro, cat.capa, s0 - 1]);
    await chamada(a, gerente, ENVIAR, [primeiro]);
    await abrir(b, gerente);
    expect((await b.query(CONTAR, [segundo, cat.capa, s0 - 1])).rows[0]?.v).toEqual({ sistema: s0, contado: s0 - 1 });
    await abrir(a, dono);
    const aprovacao = a.query(DECIDIR, [primeiro]);
    await esperarTrava(a);
    await b.query("commit");
    await aprovacao;
    await a.query("commit");
    await chamada(b, gerente, ENVIAR, [segundo]);
    await expect(chamada(b, dono, DECIDIR, [segundo])).rejects.toMatchObject({ code: "OR001" });
    expect([await saldo(), await perdas()]).toEqual([s0 - 1, p0 + 1]);
  });
});
