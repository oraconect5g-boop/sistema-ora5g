// Duas sessões sintéticas sobre PostgreSQL 17 descartável, somente em loopback.
import type pg from "pg";
import { afterAll, beforeAll, expect, it } from "vitest";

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

afterAll(async () => {
  for (const cliente of [a, b, admin]) await cliente?.end().catch(() => {});
  await servidor?.parar();
});

let sessoes = 0;
type Sessao = { usuario: string; sessao: string };

// A unidade da sessão é gravada antes (como no login), fora da disputa.
async function sessaoNaLoja(usuario: string, unidade: string): Promise<Sessao> {
  const sessao = { usuario, sessao: `42000000-0000-4000-8000-${String(++sessoes).padStart(12, "0")}` };
  await admin.query("insert into auth.sessions (id, user_id) values ($1, $2)", [sessao.sessao, usuario]);
  await admin.query("begin");
  await admin.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: usuario, session_id: sessao.sessao, role: "authenticated", amr: amrDaSenha() })]);
  await admin.query("set local role authenticated");
  const { rows } = await admin.query<{ ok: boolean }>("select public.selecionar_unidade($1) as ok", [unidade]);
  await admin.query("commit");
  expect(rows[0]?.ok).toBe(true);
  return sessao;
}

// Abre a transação na conexão; com sessão, como o usuário logado (papel authenticated).
async function abrir(cliente: pg.Client, sessao?: Sessao) {
  await cliente.query("begin");
  if (sessao) {
    await cliente.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: sessao.usuario, session_id: sessao.sessao, role: "authenticated", amr: amrDaSenha() })]);
    await cliente.query("set local role authenticated");
  }
}

async function esperarTrava(cliente: pg.Client) {
  for (let i = 0; i < 400; i++) {
    const { rows } = await admin.query<{ espera: string | null }>("select wait_event_type as espera from pg_stat_activity where pid = $1", [pid.get(cliente)]);
    if (rows[0]?.espera === "Lock") return;
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error("a segunda conexão não ficou esperando a trava da primeira");
}

// A primeira faz e segura; a segunda tenta, fica esperando; a primeira confirma; a segunda termina.
async function disputa<T>(primeira: () => Promise<unknown>, segunda: () => Promise<T>): Promise<{ ok: T } | { erro: string }> {
  await primeira();
  const resultado = segunda().then((ok) => ({ ok }), (e: { code?: string }) => ({ erro: e.code ?? "sem-codigo" }));
  await esperarTrava(b);
  await a.query("commit");
  const final = await resultado;
  await b.query("erro" in final ? "rollback" : "commit");
  return final;
}

const valor = async <T>(cliente: pg.Client, sql: string, params: unknown[]) => (await cliente.query<{ v: T }>(sql, params)).rows[0]?.v;
const contar = async (sql: string, params: unknown[] = []) => Number((await admin.query<{ n: string }>(sql, params)).rows[0]?.n);

it("cadastro rápido B2 não deixa cliente órfão com dois envios concorrentes", async () => {
  const sessaoA = await sessaoNaLoja(ids.vendedorA, ids.lojaA);
  const sessaoB = await sessaoNaLoja(ids.vendedorA, ids.lojaA);
  await abrir(a, sessaoA);
  await valor(a, "select public.abrir_caixa(10000, $1) as v", ["nfe:conc:caixa"]);
  const venda = await valor<string>(a, "select public.criar_venda($1) as v", ["nfe:conc:venda"]);
  await valor(a, "select public.adicionar_item($1, $2, null, 1, $3) as v", [venda, cat.capa, "nfe:conc:item"]);
  await valor(a, "select public.concluir_venda($1, $2::jsonb, '{}'::jsonb, $3) as v",
    [venda, JSON.stringify([{ meio: "dinheiro", valor: 7_900 }]), "nfe:conc:concluir"]);
  await a.query("commit");

  const anterior = await contar("select count(*) as n from public.clientes", []);
  const sql = "select public.venda_cadastrar_cliente($1,$2::jsonb,$3) as v";
  const dadosA = JSON.stringify({tipo:"pessoa_fisica",nome:"Cliente Fictício Primeiro",telefone:"41987650958"});
  const dadosB = JSON.stringify({tipo:"pessoa_fisica",nome:"Cliente Fictício Segundo",telefone:"41987650959"});
  await abrir(a, sessaoA);
  await abrir(b, sessaoB);
  let cliente: string | undefined;
  const tentativa = await disputa(
    async () => { cliente = await valor<string>(a,sql,[venda,dadosA,"nfe:conc:primeira"]); },
    () => valor(b,sql,[venda,dadosB,"nfe:conc:segunda"]),
  );
  expect(tentativa).toEqual({erro:"22023"});
  expect(await valor(admin,"select cliente_id as v from public.vendas where id=$1",[venda])).toBe(cliente);
  expect(await contar("select count(*) as n from public.clientes",[])).toBe(anterior+1);
});
