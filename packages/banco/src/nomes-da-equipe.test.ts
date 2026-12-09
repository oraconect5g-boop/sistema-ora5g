// O nome da equipe para o gerente (achado 18 da bateria de testes de 06/12; migration 20261208120000). A
// public.nomes_da_equipe dá SÓ id e nome: ao gerente, de quem tem ou teve vínculo com a loja do turno (e do dono e do
// administrador da rede, que agem em todas as lojas); ao dono e ao administrador, o mesmo que a perfis_ler já dá; ao
// vendedor e ao técnico, só o próprio nome (a decisão P3 continua aberta). A tabela perfis_usuario continua fechada para
// o gerente: o e-mail, a situação e o último acesso dos colegas não saem. Dados fictícios.
import type { PGlite } from "@electric-sql/pglite";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { comoUsuario, criarBanco, type Sessao } from "./banco-de-teste";
import { ids, montarCenario } from "./cenario";

let db: PGlite;
// Duas pessoas só deste arquivo: a gerente da loja A (que também é vendedora na loja B) e quem só começa amanhã na loja A.
const gerenteA = "00000000-0000-4000-8000-000000000301";
const futuroA = "00000000-0000-4000-8000-000000000302";

beforeAll(async () => {
  db = await criarBanco();
  await montarCenario(db);
  for (const [id, nome] of [[gerenteA, "gerente.a"], [futuroA, "futuro.a"]] as const) {
    await db.query("insert into auth.users (id, email) values ($1, $2)", [id, `${nome}@teste.invalid`]);
    await db.query("insert into public.perfis_usuario (id, nome, email) values ($1, $2, $3)", [id, nome, `${nome}@teste.invalid`]);
  }
  await db.query(`insert into public.vinculos (usuario_id, organizacao_id, papel, escopo, unidade_id, inicio) values
    ($1, $3, 'gerente', 'unidade', $4, now() - interval '1 day'),
    ($1, $3, 'vendedor', 'unidade', $5, now() - interval '1 day'),
    ($2, $3, 'vendedor', 'unidade', $4, now() + interval '1 day')`, [gerenteA, futuroA, ids.organizacao, ids.lojaA, ids.lojaB]);
});
beforeEach(async () => { await db.exec("begin"); });
afterEach(async () => { await db.exec("rollback"); });
afterAll(async () => { await db.close(); });

let sessoes = 0;
async function naLoja(usuario: string, unidade: string): Promise<Sessao> {
  const s = { usuario, sessao: `83000000-0000-4000-8000-${String(++sessoes).padStart(12, "0")}` };
  const aceita = await comoUsuario(db, s, async () => (await db.query<{ v: boolean }>("select public.selecionar_unidade($1) as v", [unidade])).rows[0]?.v);
  if (!aceita) throw new Error(`${usuario} não entrou na loja ${unidade}`);
  return s;
}
// A sessão já existe (naLoja): sem recriá-la, a sessão encerrada continua encerrada.
const linhas = async <T>(s: Sessao | null, sql: string, params: unknown[] = []) =>
  comoUsuario(db, s, async () => {
    await db.exec("savepoint passo");
    try {
      const { rows } = await db.query<T>(sql, params);
      await db.exec("release savepoint passo");
      return rows;
    } catch (e) {
      await db.exec("rollback to savepoint passo");
      await db.exec("release savepoint passo");
      throw new Error(`${sql.slice(0, 70)} → ${(e as Error).message} (${(e as { code?: string }).code})`, { cause: e });
    }
  }, { criarSessao: false });
const erroDe = (s: Sessao | null, sql: string, params: unknown[]) =>
  linhas(s, sql, params).then(() => null, (e: { cause?: { code?: string } }) => e.cause?.code ?? "sem-codigo");
const lidas = (s: Sessao | null, pessoas: string[] | null) =>
  linhas<Record<string, unknown>>(s, "select * from public.nomes_da_equipe($1::uuid[]) order by id", [pessoas]);
const nomesDe = async (s: Sessao | null, pessoas: string[]) => (await lidas(s, pessoas)).map((p) => String(p.nome)).sort();

describe("nomes_da_equipe (achado 18): o gerente lê o nome de quem é da loja dele, e só o nome", () => {
  it("a gerente da loja A lê quem tem ou teve vínculo com a loja A, mesmo bloqueado; direto na tabela, continua lendo só o próprio perfil", async () => {
    // Quem saiu da loja (vínculo encerrado) e quem foi bloqueado continuam com o nome no histórico (caixa, vendas, auditoria).
    await db.query("update public.perfis_usuario set status = 'bloqueado' where id = $1", [ids.bloqueado]);
    const gerente = await naLoja(gerenteA, ids.lojaA);
    expect(await nomesDe(gerente, [ids.vendedorA, ids.vendedorAB, ids.bloqueado, ids.encerrado, gerenteA]))
      .toEqual(["bloqueado", "encerrado", "gerente.a", "vendedor.a", "vendedor.ab"]);
    // Só id e nome: nada do e-mail, da situação nem do último acesso.
    expect(await lidas(gerente, [ids.vendedorA])).toEqual([{ id: ids.vendedorA, nome: "vendedor.a" }]);
    // A perfis_ler não mudou: a linha inteira do colega (com o e-mail) continua fechada para o gerente.
    expect(await linhas(gerente, "select id from public.perfis_usuario where id = any($1::uuid[])", [[ids.vendedorA, gerenteA]])).toEqual([{ id: gerenteA }]);
  });

  it("o dono e o administrador da rede também têm nome (agem em todas as lojas); quem é só de outra loja, da assistência, de outra rede, sem vínculo ou ainda vai começar, não", async () => {
    const gerente = await naLoja(gerenteA, ids.lojaA);
    expect(await nomesDe(gerente, [ids.dono, ids.administrador])).toEqual(["admin", "dono"]);
    expect(await nomesDe(gerente, [ids.gerenteB, ids.tecnico, ids.donoOutraOrg, ids.semVinculo, futuroA])).toEqual([]);
  });

  it("vale só a loja do turno: na loja B, onde é vendedora, a mesma pessoa lê só o próprio nome; o gerente da loja B lê a equipe da B, não a da A", async () => {
    const vendedoraNaB = await naLoja(gerenteA, ids.lojaB);
    expect(await nomesDe(vendedoraNaB, [ids.vendedorAB, ids.gerenteB, ids.vendedorA, gerenteA])).toEqual(["gerente.a"]);
    const gerenteB = await naLoja(ids.gerenteB, ids.lojaB);
    expect(await nomesDe(gerenteB, [ids.gerenteB, ids.vendedorAB, gerenteA, ids.vendedorA, ids.bloqueado, ids.encerrado]))
      .toEqual(["gerente.a", "gerente.b", "vendedor.ab"]);
  });

  it("o vendedor e o técnico continuam só com o próprio nome (a decisão P3 continua aberta)", async () => {
    const vendedora = await naLoja(ids.vendedorA, ids.lojaA);
    expect(await nomesDe(vendedora, [ids.vendedorA, ids.vendedorAB, gerenteA, ids.dono])).toEqual(["vendedor.a"]);
    const tecnico = await naLoja(ids.tecnico, ids.assistencia);
    expect(await nomesDe(tecnico, [ids.tecnico, ids.vendedorA, ids.dono])).toEqual(["tecnico"]);
  });

  it("sem o acesso em dia, nada além do que a perfis_ler já dá: fora do turno ou com a sessão encerrada, só o próprio nome; bloqueada, nada; o visitante não executa", async () => {
    const pedido = [ids.vendedorA, ids.dono, gerenteA];
    const foraDoTurno = await naLoja(gerenteA, ids.lojaA);
    await db.query("update auth.sessions set created_at = now() - interval '13 hours' where id = $1", [foraDoTurno.sessao]);
    expect(await nomesDe(foraDoTurno, pedido)).toEqual(["gerente.a"]);
    const encerrada = await naLoja(gerenteA, ids.lojaA);
    await db.query("delete from auth.sessions where id = $1", [encerrada.sessao]);
    expect(await nomesDe(encerrada, pedido)).toEqual(["gerente.a"]);
    const bloqueada = await naLoja(gerenteA, ids.lojaA);
    await db.query("update public.perfis_usuario set status = 'bloqueado' where id = $1", [gerenteA]);
    expect(await nomesDe(bloqueada, pedido)).toEqual([]);
    expect(await erroDe(null, "select * from public.nomes_da_equipe($1::uuid[])", [pedido])).toBe("42501");
  });

  it("para o dono, o administrador e o dono de outra rede, nada muda: os mesmos nomes da leitura direta da tabela", async () => {
    const todos = [ids.dono, ids.administrador, ids.vendedorA, ids.vendedorAB, ids.bloqueado, ids.encerrado, ids.gerenteB, ids.tecnico, ids.semVinculo,
      ids.donoOutraOrg, gerenteA, futuroA];
    for (const [usuario, loja, quantos] of [[ids.dono, ids.lojaA, 10], [ids.administrador, ids.lojaB, 10], [ids.donoOutraOrg, ids.lojaOutraOrg, 1]] as const) {
      const s = await naLoja(usuario, loja);
      const pelaTabela = await linhas(s, "select id, nome from public.perfis_usuario where id = any($1::uuid[]) order by id", [todos]);
      expect(pelaTabela, usuario).toHaveLength(quantos);
      expect(await lidas(s, todos), usuario).toEqual(pelaTabela);
    }
  });

  it("lista vazia ou nula não devolve ninguém", async () => {
    const gerente = await naLoja(gerenteA, ids.lojaA);
    expect(await lidas(gerente, [])).toEqual([]);
    expect(await lidas(gerente, null)).toEqual([]);
  });
});
