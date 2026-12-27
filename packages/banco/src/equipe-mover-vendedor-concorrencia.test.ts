// T5e (ORA-ORG-002), correções da revisão de 15/12/2026: abrir o caixa e mudar o vendedor de loja ao mesmo tempo, em duas
// conexões num PostgreSQL 17 de verdade (o banco em memória tem uma conexão só; as regras em sequência estão em
// equipe-mover-vendedor.test.ts). A mudança trava o vínculo do vendedor e confere o caixa dele na loja de agora; o
// abrir_caixa trava o mesmo vínculo, em modo compartilhado, antes de gravar (migration 20261218101639). O que chega depois
// espera o outro terminar, e nunca fica caixa aberto na loja velha de quem já saiu dela:
//   * a mudança grava primeiro: o caixa espera e é recusado (42501), também quando a chamada do caixa começou antes da
//     mudança (a mudança grava o fim do vínculo com a hora em que ela começou, depois do começo da chamada do caixa);
//   * o caixa grava primeiro: a mudança espera e encontra o caixa aberto (55000).
// A segunda conexão só segue depois de o teste ver que ela está parada esperando a trava da primeira (pg_stat_activity).
// Cada teste usa um vendedor próprio. Cada chamada é uma transação, como na API. Dados FICTÍCIOS; o banco é descartado no fim.
import type pg from "pg";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";

import { amrDaSenha } from "./banco-de-teste";
import { ids, montarCenario } from "./cenario";
import { executor, iniciarPostgresReal, type PostgresReal } from "./postgres-real";

// Só deste arquivo: um vendedor da loja B, fora dos outros testes.
const VENDEDOR_B = "00000000-0000-4000-8000-000000000170";
// J01/J08 (27/12): duas pessoas só dos testes de encerrar o vínculo, cada uma com um vínculo de vendedor só.
const SO_A = "00000000-0000-4000-8000-000000000171";
const SO_B = "00000000-0000-4000-8000-000000000172";

let servidor: PostgresReal;
let admin: pg.Client;
let a: pg.Client;
let b: pg.Client;
const pid = new Map<pg.Client, number>();

beforeAll(async () => {
  servidor = await iniciarPostgresReal();
  admin = await servidor.conectar();
  await montarCenario(executor(admin));
  await admin.query("insert into auth.users (id, email) values ($1, 'vendedor.b@teste.invalid')", [VENDEDOR_B]);
  await admin.query("insert into public.perfis_usuario (id, nome, email) values ($1, 'vendedor.b', 'vendedor.b@teste.invalid')", [VENDEDOR_B]);
  await admin.query(`insert into public.vinculos (usuario_id, organizacao_id, papel, escopo, unidade_id, inicio)
    values ($1, $2, 'vendedor', 'unidade', $3, now() - interval '1 day')`, [VENDEDOR_B, ids.organizacao, ids.lojaB]);
  for (const [usuario, nome, loja] of [[SO_A, "so.a", ids.lojaA], [SO_B, "so.b", ids.lojaB]] as const) {
    await admin.query("insert into auth.users (id, email) values ($1, $2)", [usuario, `${nome}@teste.invalid`]);
    await admin.query("insert into public.perfis_usuario (id, nome, email) values ($1, $2, $3)", [usuario, nome, `${nome}@teste.invalid`]);
    await admin.query(`insert into public.vinculos (usuario_id, organizacao_id, papel, escopo, unidade_id, inicio)
      values ($1, $2, 'vendedor', 'unidade', $3, now() - interval '1 day')`, [usuario, ids.organizacao, loja]);
  }
  for (const cliente of [(a = await servidor.conectar()), (b = await servidor.conectar())]) {
    pid.set(cliente, (await cliente.query<{ pid: number }>("select pg_backend_pid() as pid")).rows[0]?.pid ?? 0);
  }
}, 120_000);
// Um teste que falha no meio não deixa transação aberta (e travas) para o próximo.
afterEach(async () => { for (const cliente of [a, b]) await cliente.query("rollback").catch(() => {}); });
afterAll(async () => {
  for (const cliente of [a, b, admin]) await cliente?.end().catch(() => {});
  await servidor?.parar();
});

type Sessao = { usuario: string; sessao: string };
let sessoes = 0;

/** Abre a transação como a pessoa logada (papel authenticated), com o token da sessão dela e a senha digitada agora. */
async function abrir(cliente: pg.Client, s: Sessao) {
  await cliente.query("begin");
  await cliente.query("select set_config('request.jwt.claims', $1, true)",
    [JSON.stringify({ sub: s.usuario, session_id: s.sessao, role: "authenticated", amr: amrDaSenha() })]);
  await cliente.query("set local role authenticated");
}
/** Entra e escolhe a loja do turno, como no login, fora da disputa. */
async function naLoja(usuario: string, unidade: string): Promise<Sessao> {
  const s = { usuario, sessao: `4e700000-0000-4000-8000-${String(++sessoes).padStart(12, "0")}` };
  await admin.query("insert into auth.sessions (id, user_id) values ($1, $2)", [s.sessao, usuario]);
  await abrir(admin, s);
  const { rows } = await admin.query<{ ok: boolean }>("select public.selecionar_unidade($1) as ok", [unidade]);
  await admin.query("commit");
  expect(rows[0]?.ok).toBe(true);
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
/** A primeira conexão já fez a parte dela e segura a trava; a chamada da segunda fica esperando; a primeira confirma. */
async function disputa(primeira: pg.Client, segunda: pg.Client, chamada: Promise<unknown>): Promise<string | null> {
  const resultado = chamada.then(() => null, (e: { code?: string }) => e.code ?? "sem-codigo");
  await esperarTrava(segunda);
  await primeira.query("commit");
  const erro = await resultado;
  await segunda.query(erro ? "rollback" : "commit");
  return erro;
}
/** A hora em que a transação aberta na conexão começou (o now() dela). */
const comeco = async (cliente: pg.Client) => (await cliente.query<{ v: Date }>("select now() as v")).rows[0]?.v.getTime() ?? 0;
const vinculo = async (usuario: string, unidade: string) =>
  (await admin.query<{ id: string }>("select id from public.vinculos where usuario_id = $1 and unidade_id = $2 and papel = 'vendedor' and fim is null",
    [usuario, unidade])).rows[0]?.id ?? null;
const caixasAbertos = async (usuario: string, unidade: string) =>
  Number((await admin.query<{ n: string }>("select count(*) as n from public.caixas where operador_id = $1 and unidade_id = $2 and situacao = 'aberto'",
    [usuario, unidade])).rows[0]?.n);

const MOVER = "select public.equipe_mover_vendedor($1, $2, $3) as v";
const ABRIR_CAIXA = "select public.abrir_caixa(0, $1) as v";
const MOTIVO = "Cobrir as férias da loja";

describe("abrir o caixa e mudar o vendedor de loja ao mesmo tempo, num PostgreSQL de verdade (T5e, ORA-ORG-002)", () => {
  it("a mudança grava primeiro: o caixa na loja velha espera, é recusado e não fica caixa aberto lá", async () => {
    const vendedora = await naLoja(ids.vendedorA, ids.lojaA);
    const dono = await naLoja(ids.dono, ids.lojaA);
    const velho = await vinculo(ids.vendedorA, ids.lojaA);
    await abrir(a, dono);
    await a.query(MOVER, [velho, ids.lojaC, MOTIVO]);
    await abrir(b, vendedora);
    expect(await disputa(a, b, b.query(ABRIR_CAIXA, ["conc:mover-caixa:1"]))).toBe("42501");
    expect(await caixasAbertos(ids.vendedorA, ids.lojaA)).toBe(0);
    expect(await vinculo(ids.vendedorA, ids.lojaA)).toBeNull();
    expect(await vinculo(ids.vendedorA, ids.lojaC)).not.toBeNull();
  });

  it("a chamada do caixa começou antes da mudança e chega à trava depois dela: também espera e é recusada", async () => {
    // A mudança grava o fim do vínculo com a hora em que ela começou, depois do começo da chamada do caixa: pela vigência
    // da sessão (fim depois de agora), o vínculo ainda valeria para o caixa. A releitura depois da espera não usa a hora.
    const vendedor = await naLoja(ids.vendedorAB, ids.lojaA);
    const dono = await naLoja(ids.dono, ids.lojaA);
    const velho = await vinculo(ids.vendedorAB, ids.lojaA);
    await abrir(b, vendedor);
    const doCaixa = await comeco(b);
    await new Promise((r) => setTimeout(r, 20));
    await abrir(a, dono);
    expect(await comeco(a)).toBeGreaterThan(doCaixa);
    await a.query(MOVER, [velho, ids.lojaC, MOTIVO]);
    expect(await disputa(a, b, b.query(ABRIR_CAIXA, ["conc:mover-caixa:2"]))).toBe("42501");
    expect(await caixasAbertos(ids.vendedorAB, ids.lojaA)).toBe(0);
    expect(await vinculo(ids.vendedorAB, ids.lojaA)).toBeNull();
    // A outra loja do vendedor de duas lojas não muda: ele continua na B e entra na C.
    expect(await vinculo(ids.vendedorAB, ids.lojaB)).not.toBeNull();
    expect(await vinculo(ids.vendedorAB, ids.lojaC)).not.toBeNull();
  });

  it("o caixa grava primeiro: a mudança espera e encontra o caixa aberto na loja de agora (55000); o vendedor fica lá", async () => {
    const vendedor = await naLoja(VENDEDOR_B, ids.lojaB);
    const dono = await naLoja(ids.dono, ids.lojaB);
    const naB = await vinculo(VENDEDOR_B, ids.lojaB);
    await abrir(b, vendedor);
    await b.query(ABRIR_CAIXA, ["conc:mover-caixa:3"]);
    await abrir(a, dono);
    expect(await disputa(b, a, a.query(MOVER, [naB, ids.lojaC, MOTIVO]))).toBe("55000");
    expect(await caixasAbertos(VENDEDOR_B, ids.lojaB)).toBe(1);
    expect(await vinculo(VENDEDOR_B, ids.lojaB)).toBe(naB);
    expect(await vinculo(VENDEDOR_B, ids.lojaC)).toBeNull();
  });

  it("sem mudança no meio, quem não é vendedor abre como antes: o gerente e o dono (papel da rede, sem vínculo de loja)", async () => {
    for (const [usuario, loja] of [[ids.gerenteB, ids.lojaB], [ids.dono, ids.lojaC]] as const) {
      const s = await naLoja(usuario, loja);
      await abrir(a, s);
      await a.query(ABRIR_CAIXA, [`conc:mover-caixa:sem-disputa:${usuario}`]);
      await a.query("commit");
      expect(await caixasAbertos(usuario, loja), usuario).toBe(1);
    }
  });
});

// J01/J08 (achado 3 da auditoria Codex de c6393a16; migração 20261227012000, local): encerrar o vínculo e abrir o caixa da
// mesma pessoa pegam a mesma trava (privado.trava_da_chave('equipe_caixa', rede, pessoa)) e releem depois da espera.
describe("encerrar o último vínculo e abrir o caixa ao mesmo tempo, num PostgreSQL de verdade (J01/J08)", () => {
  const ENCERRAR = "select public.encerrar_vinculo($1, 'Saiu da equipe') as v";

  it("o encerramento grava primeiro: o caixa espera a trava e é recusado (42501); não fica caixa sem dono", async () => {
    const pessoa = await naLoja(SO_A, ids.lojaA);
    const dono = await naLoja(ids.dono, ids.lojaA);
    const v = await vinculo(SO_A, ids.lojaA);
    await abrir(a, dono);
    expect((await a.query<{ v: boolean }>(ENCERRAR, [v])).rows[0]?.v).toBe(true);
    await abrir(b, pessoa);
    expect(await disputa(a, b, b.query(ABRIR_CAIXA, ["conc:j01:1"]))).toBe("42501");
    expect([await caixasAbertos(SO_A, ids.lojaA), await vinculo(SO_A, ids.lojaA)]).toEqual([0, null]);
  });

  it("o caixa grava primeiro: o encerramento espera e encontra o caixa aberto (55000); o vínculo fica; fechado, encerra", async () => {
    const pessoa = await naLoja(SO_B, ids.lojaB);
    const dono = await naLoja(ids.dono, ids.lojaB);
    const v = await vinculo(SO_B, ids.lojaB);
    await abrir(b, pessoa);
    await b.query(ABRIR_CAIXA, ["conc:j01:2"]);
    await abrir(a, dono);
    expect(await disputa(b, a, a.query(ENCERRAR, [v]))).toBe("55000");
    expect([await caixasAbertos(SO_B, ids.lojaB), await vinculo(SO_B, ids.lojaB)]).toEqual([1, v]);
    await abrir(b, pessoa);
    await b.query("select * from public.fechar_caixa(0, 'Fechamento antes de sair')");
    await b.query("commit");
    await abrir(a, dono);
    expect((await a.query<{ v: boolean }>(ENCERRAR, [v])).rows[0]?.v).toBe(true);
    await a.query("commit");
    expect([await caixasAbertos(SO_B, ids.lojaB), await vinculo(SO_B, ids.lojaB)]).toEqual([0, null]);
  });
});
