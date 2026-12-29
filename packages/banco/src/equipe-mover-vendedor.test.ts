// ORA-ORG-002: o Dono muda a loja do vendedor; o gerente consulta a equipe da loja. A mudança é feita de uma
// vez (a loja de agora fecha e a nova abre na mesma transação, com quem, quando e o motivo na auditoria). A loja de destino
// deve ser uma loja física ativa da rede do Dono. Recusa com o caixa do
// vendedor aberto na loja de agora. Banco em memória com todas as migrations; pessoas e lojas fictícias. Cada teste roda
// numa transação desfeita no fim.
import type { PGlite } from "@electric-sql/pglite";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { amrDaSenha, comoUsuario, criarBanco, reversao, type Sessao } from "./banco-de-teste";
import { ids, montarCenario } from "./cenario";

let db: PGlite;
beforeAll(async () => {
  db = await criarBanco();
  await montarCenario(db);
});
beforeEach(async () => { await db.exec("begin"); });
afterEach(async () => { await db.exec("rollback"); });
afterAll(async () => { await db.close(); });

let sessoes = 0;
const nova = (usuario: string, amr?: Sessao["amr"]): Sessao =>
  ({ usuario, sessao: `4e000000-0000-4000-8000-${String(++sessoes).padStart(12, "0")}`, ...(amr === undefined ? {} : { amr }) });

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
const como = async <T = Record<string, unknown>>(s: Sessao, sql: string, params: unknown[] = []) =>
  comoUsuario(db, s, async () => (await db.query<T>(sql, params)).rows);
const valor = async <T>(s: Sessao, sql: string, params: unknown[] = []) => (await como<{ v: T }>(s, sql, params))[0]?.v as T;
const errou = (s: Sessao, sql: string, params: unknown[] = []) => comoUsuario(db, s, () => erroDe(() => db.query(sql, params)));
async function naLoja(usuario: string, unidade: string, amr?: Sessao["amr"]) {
  const s = nova(usuario, amr);
  expect(await valor<boolean>(s, "select public.selecionar_unidade($1) as v", [unidade])).toBe(true);
  return s;
}

const MOVER = "select public.equipe_mover_vendedor($1, $2, $3) as v";
const LISTA = "select vinculo_id, usuario_id, nome from public.equipe_vendedores_da_loja($1) order by nome";
const MOTIVO = "Cobrir as férias da loja";
/** O vínculo aberto da pessoa na loja, com o papel (vendedor, se não disser). */
const vinculo = async (usuario: string, unidade: string, papel = "vendedor") =>
  (await db.query<{ id: string }>("select id from public.vinculos where usuario_id = $1 and unidade_id = $2 and papel = $3 and fim is null",
    [usuario, unidade, papel])).rows[0]?.id ?? "";
/** As lojas em que a pessoa tem vínculo de vendedor aberto, em ordem. */
const lojasDe = async (usuario: string) =>
  (await db.query<{ unidade_id: string }>("select unidade_id from public.vinculos where usuario_id = $1 and papel = 'vendedor' and fim is null order by unidade_id",
    [usuario])).rows.map((r) => r.unidade_id);
const abertos = async () => Number((await db.query<{ n: string }>("select count(*) as n from public.vinculos where fim is null")).rows[0]?.n);
/** Um vínculo a mais, começado há uma hora (o "fim" da troca precisa vir depois do "início"). */
const darVinculo = (usuario: string, papel: string, unidade: string) => db.query(
  "insert into public.vinculos (usuario_id, organizacao_id, papel, escopo, unidade_id, inicio) values ($1, $2, $3, 'unidade', $4, now() - interval '1 hour')",
  [usuario, ids.organizacao, papel, unidade]);

describe("mudar o vendedor de loja (T5e: ORA-ORG-002)", () => {
  it("a permissão de alocar vendedor é só do Dono", async () => {
    const { rows } = await db.query<{ papel: string }>("select papel from public.papel_permissoes where permissao = 'equipe.mover_vendedor' order by papel");
    expect(rows.map((r) => r.papel)).toEqual(["dono"]);
  });

  it("o dono muda de uma vez: a loja de agora fecha e a nova abre na mesma ação, com quem fez e o motivo na auditoria", async () => {
    const dono = await naLoja(ids.dono, ids.lojaA);
    const velho = await vinculo(ids.vendedorA, ids.lojaA);
    const marca = Number((await db.query<{ v: string }>("select coalesce(max(id), 0) as v from public.auditoria")).rows[0]?.v ?? 0);
    const novo = await valor<string>(dono, MOVER, [velho, ids.lojaC, MOTIVO]);

    const linhas = (await db.query<{ id: string; unidade_id: string; fim: Date | null; criado_por: string | null; motivo: string | null; papel: string; escopo: string }>(
      "select id, unidade_id, fim, criado_por, motivo, papel, escopo from public.vinculos where usuario_id = $1 order by inicio", [ids.vendedorA])).rows;
    expect(linhas).toHaveLength(2);
    expect(linhas[0]).toMatchObject({ id: velho, unidade_id: ids.lojaA });
    expect(linhas[0]?.fim).not.toBeNull();
    expect(linhas[1]).toMatchObject({ id: novo, unidade_id: ids.lojaC, fim: null, criado_por: ids.dono, papel: "vendedor", escopo: "unidade",
      motivo: `Mudança de loja, de Loja A para Loja C: ${MOTIVO}` });

    const auditoria = (await db.query<{ acao: string; alvo_id: string; usuario_id: string; unidade_id: string; organizacao_id: string; motivo: string }>(
      "select acao, alvo_id, usuario_id, unidade_id, organizacao_id, motivo from public.auditoria where id > $1 and alvo_tipo = 'vinculos' order by id",
      [marca])).rows;
    expect(auditoria).toEqual([
      { acao: "vinculos.encerrado", alvo_id: velho, usuario_id: ids.dono, unidade_id: ids.lojaA, organizacao_id: ids.organizacao,
        motivo: `Mudança de loja, de Loja A para Loja C: ${MOTIVO}` },
      { acao: "vinculos.criado", alvo_id: novo, usuario_id: ids.dono, unidade_id: ids.lojaC, organizacao_id: ids.organizacao,
        motivo: `Mudança de loja, de Loja A para Loja C: ${MOTIVO}` },
    ]);
  });

  it("vale na hora para o vendedor: a loja velha some da sessão dele e ele escolhe a nova", async () => {
    const vendedor = await naLoja(ids.vendedorA, ids.lojaA);
    expect(await valor<boolean>(vendedor, "select public.tem_permissao('venda.registrar', $1) as v", [ids.lojaA])).toBe(true);
    await valor(await naLoja(ids.dono, ids.lojaA), MOVER, [await vinculo(ids.vendedorA, ids.lojaA), ids.lojaC, MOTIVO]);

    // A mesma sessão do vendedor, sem entrar de novo: a loja do turno deixa de valer e a velha não volta.
    const naMesma = <T>(sql: string, params: unknown[] = []) =>
      comoUsuario(db, vendedor, async () => (await db.query<{ v: T }>(sql, params)).rows[0]?.v as T, { criarSessao: false });
    expect(await naMesma<string | null>("select public.unidade_atual() as v")).toBeNull();
    expect(await naMesma<boolean>("select public.tem_permissao('venda.registrar', $1) as v", [ids.lojaA])).toBe(false);
    expect(await naMesma<boolean>("select public.selecionar_unidade($1) as v", [ids.lojaA])).toBe(false);
    expect(await naMesma<boolean>("select public.selecionar_unidade($1) as v", [ids.lojaC])).toBe(true);
    expect(await naMesma<boolean>("select public.tem_permissao('venda.registrar', $1) as v", [ids.lojaC])).toBe(true);
  });

  it("o dono muda o vendedor de qualquer loja, fora da loja do turno; o vendedor de duas lojas continua na outra (DEC-U34)", async () => {
    const dono = await naLoja(ids.dono, ids.lojaA);
    await valor(dono, MOVER, [await vinculo(ids.vendedorAB, ids.lojaB), ids.lojaC, MOTIVO]);
    expect(await lojasDe(ids.vendedorAB)).toEqual([ids.lojaA, ids.lojaC].sort());
  });

  it("o gerente consulta a equipe e não altera vendedor em nenhuma loja", async () => {
    const gerente = await naLoja(ids.gerenteB, ids.lojaB);
    expect(await errou(gerente, MOVER, [await vinculo(ids.vendedorA, ids.lojaA), ids.lojaC, MOTIVO])).toBe("42501");
    expect(await lojasDe(ids.vendedorA)).toEqual([ids.lojaA]);
    expect(await errou(gerente, MOVER, [await vinculo(ids.vendedorAB, ids.lojaB), ids.lojaC, MOTIVO])).toBe("42501");
    expect(await lojasDe(ids.vendedorAB)).toEqual([ids.lojaA, ids.lojaB].sort());
  });

  it("o gerente de duas lojas não aloca nem na loja do turno", async () => {
    await darVinculo(ids.gerenteB, "gerente", ids.lojaA);
    const naB = await naLoja(ids.gerenteB, ids.lojaB);
    expect(await errou(naB, MOVER, [await vinculo(ids.vendedorA, ids.lojaA), ids.lojaC, MOTIVO])).toBe("42501");
    const naA = await naLoja(ids.gerenteB, ids.lojaA);
    expect(await errou(naA, MOVER, [await vinculo(ids.vendedorA, ids.lojaA), ids.lojaC, MOTIVO])).toBe("42501");
  });

  it("quem soma papéis segue a regra de cada vínculo, a mesma da tela (correções da revisão)", async () => {
    // Acumular administração e gerência não torna a pessoa Dono.
    await darVinculo(ids.administrador, "gerente", ids.lojaA);
    const administradorGerente = await naLoja(ids.administrador, ids.lojaA);
    expect(await errou(administradorGerente, MOVER, [await vinculo(ids.vendedorAB, ids.lojaB), ids.lojaC, MOTIVO])).toBe("42501");
    expect(await errou(administradorGerente, MOVER, [await vinculo(ids.vendedorA, ids.lojaA), ids.lojaC, MOTIVO])).toBe("42501");

    // O dono desta rede que também é administrador da outra (onde há um vendedor): só o vendedor da rede de que é dono, com o
    // turno numa loja de qualquer das duas.
    await db.query(`insert into public.vinculos (usuario_id, organizacao_id, papel, escopo, unidade_id, inicio) values
      ($1, $3, 'administrador', 'organizacao', null, now() - interval '1 hour'),
      ($2, $3, 'vendedor', 'unidade', $4, now() - interval '1 hour')`, [ids.dono, ids.vendedorAB, ids.outraOrganizacao, ids.lojaOutraOrg]);
    const donoNaA = await naLoja(ids.dono, ids.lojaA);
    expect(await errou(donoNaA, MOVER, [await vinculo(ids.vendedorAB, ids.lojaOutraOrg), ids.lojaC, MOTIVO])).toBe("42501");
    const donoNaOutra = await naLoja(ids.dono, ids.lojaOutraOrg);
    expect(await errou(donoNaOutra, MOVER, [await vinculo(ids.vendedorAB, ids.lojaA), ids.lojaC, MOTIVO])).toBeNull();
    expect(await lojasDe(ids.vendedorAB)).toEqual([ids.lojaB, ids.lojaC, ids.lojaOutraOrg].sort());
  });

  it("o gerente não muda gerente nem a si mesmo; vendedor, técnico, administrador e o dono de outra rede não mudam ninguém", async () => {
    await darVinculo(ids.gerenteB, "vendedor", ids.lojaB);
    await darVinculo(ids.vendedorA, "gerente", ids.lojaB);
    const antes = await abertos();
    const gerente = await naLoja(ids.gerenteB, ids.lojaB);
    expect(await errou(gerente, MOVER, [await vinculo(ids.gerenteB, ids.lojaB), ids.lojaC, MOTIVO])).toBe("42501");
    expect(await errou(gerente, MOVER, [await vinculo(ids.gerenteB, ids.lojaB, "gerente"), ids.lojaC, MOTIVO])).toBe("42501");
    expect(await errou(gerente, MOVER, [await vinculo(ids.vendedorA, ids.lojaB, "gerente"), ids.lojaC, MOTIVO])).toBe("42501");

    const alvo = await vinculo(ids.vendedorAB, ids.lojaA);
    for (const s of [await naLoja(ids.vendedorA, ids.lojaA), await naLoja(ids.tecnico, ids.assistencia), await naLoja(ids.administrador, ids.lojaA),
      await naLoja(ids.donoOutraOrg, ids.lojaOutraOrg)]) {
      expect(await errou(s, MOVER, [alvo, ids.lojaC, MOTIVO]), s.usuario).toBe("42501");
    }
    expect(await abertos()).toBe(antes);
  });

  it("o destino é outra loja física ativa da mesma rede; sem motivo, não muda", async () => {
    const dono = await naLoja(ids.dono, ids.lojaA);
    const alvo = await vinculo(ids.vendedorA, ids.lojaA);
    for (const destino of [ids.lojaOutraOrg, ids.online, ids.assistencia, "00000000-0000-4000-8000-00000000ffff", null]) {
      expect(await errou(dono, MOVER, [alvo, destino, MOTIVO]), String(destino)).toBe("22023");
    }
    await db.query("update public.unidades set status = 'inativa' where id = $1", [ids.lojaC]);
    expect(await errou(dono, MOVER, [alvo, ids.lojaC, MOTIVO])).toBe("22023");
    await db.query("update public.unidades set status = 'ativa' where id = $1", [ids.lojaC]);
    for (const motivo of [null, "", "ok"]) expect(await errou(dono, MOVER, [alvo, ids.lojaC, motivo]), String(motivo)).toBe("22023");
    // Para a loja em que já está (a de agora, ou a outra do vendedor de duas lojas): nada a mudar.
    expect(await errou(dono, MOVER, [alvo, ids.lojaA, MOTIVO])).toBe("23505");
    expect(await errou(dono, MOVER, [await vinculo(ids.vendedorAB, ids.lojaA), ids.lojaB, MOTIVO])).toBe("23505");
    expect(await lojasDe(ids.vendedorA)).toEqual([ids.lojaA]);
  });

  it("com o caixa do vendedor aberto na loja de agora, não muda; fechado o caixa, muda (o caixa de outra loja não segura)", async () => {
    const vendedorNaB = await naLoja(ids.vendedorAB, ids.lojaB);
    await valor(vendedorNaB, "select public.abrir_caixa(0, 'teste:caixa-do-vendedor') as v");
    const donoNaB = await naLoja(ids.dono, ids.lojaB);
    const naB = await vinculo(ids.vendedorAB, ids.lojaB);
    expect(await errou(donoNaB, MOVER, [naB, ids.lojaC, MOTIVO])).toBe("55000");
    expect(await lojasDe(ids.vendedorAB)).toEqual([ids.lojaA, ids.lojaB].sort());

    // O caixa aberto na loja B não segura a mudança da loja A.
    const dono = await naLoja(ids.dono, ids.lojaA);
    expect(await errou(dono, MOVER, [await vinculo(ids.vendedorAB, ids.lojaA), ids.lojaC, MOTIVO])).toBeNull();

    await como(vendedorNaB, "select * from public.fechar_caixa(0, 'Fechamento antes de mudar de loja')");
    expect(await errou(donoNaB, MOVER, [naB, ids.lojaA, MOTIVO])).toBeNull();
    expect(await lojasDe(ids.vendedorAB)).toEqual([ids.lojaA, ids.lojaC].sort());
  });

  it("vínculo já encerrado ou que não existe e pessoa bloqueada não mudam; sem a senha digitada há pouco, o banco pede a confirmação", async () => {
    const dono = await naLoja(ids.dono, ids.lojaA);
    const encerrado = (await db.query<{ id: string }>("select id from public.vinculos where usuario_id = $1", [ids.encerrado])).rows[0]?.id;
    expect(await errou(dono, MOVER, [encerrado, ids.lojaC, MOTIVO])).toBe("P0002");
    expect(await errou(dono, MOVER, ["00000000-0000-4000-8000-00000000eeee", ids.lojaC, MOTIVO])).toBe("P0002");

    // Mudado uma vez, o vínculo velho já não muda de novo (a tela de outra pessoa, aberta antes, recebe "não encontrado").
    const velho = await vinculo(ids.vendedorA, ids.lojaA);
    await valor(dono, MOVER, [velho, ids.lojaC, MOTIVO]);
    expect(await errou(dono, MOVER, [velho, ids.lojaB, MOTIVO])).toBe("P0002");

    await db.query("update public.perfis_usuario set status = 'bloqueado' where id = $1", [ids.bloqueado]);
    expect(await errou(dono, MOVER, [await vinculo(ids.bloqueado, ids.lojaA), ids.lojaC, MOTIVO])).toBe("22023");

    const semSenha = await naLoja(ids.dono, ids.lojaA, amrDaSenha(31 * 60));
    expect(await errou(semSenha, MOVER, [await vinculo(ids.vendedorAB, ids.lojaA), ids.lojaC, MOTIVO])).toBe("OR033");
    expect(await lojasDe(ids.vendedorAB)).toEqual([ids.lojaA, ids.lojaB].sort());
  });
});

describe("os vendedores da loja, a lista da tela do gerente (T5e)", () => {
  it("o gerente vê os vendedores ativos da loja do turno, sem ele mesmo; da outra loja, nada; só o vínculo, o id e o nome", async () => {
    await darVinculo(ids.gerenteB, "vendedor", ids.lojaB);
    await darVinculo(ids.vendedorA, "vendedor", ids.lojaB);
    await db.query("update public.perfis_usuario set status = 'bloqueado' where id = $1", [ids.vendedorA]);
    const gerente = await naLoja(ids.gerenteB, ids.lojaB);
    expect(await como(gerente, LISTA, [ids.lojaB])).toEqual([
      { vinculo_id: await vinculo(ids.vendedorAB, ids.lojaB), usuario_id: ids.vendedorAB, nome: "vendedor.ab" },
    ]);
    expect(await como(gerente, LISTA, [ids.lojaA])).toEqual([]);
    expect(Object.keys((await como(gerente, "select * from public.equipe_vendedores_da_loja($1)", [ids.lojaB]))[0] ?? {}).sort())
      .toEqual(["desde", "nome", "usuario_id", "vinculo_id"]);
  });

  it("o dono vê os de qualquer loja; vendedor, administrador e o dono de outra rede não veem", async () => {
    const dono = await naLoja(ids.dono, ids.lojaA);
    expect((await como<{ usuario_id: string }>(dono, LISTA, [ids.lojaA])).map((l) => l.usuario_id).sort())
      .toEqual([ids.vendedorA, ids.vendedorAB, ids.bloqueado].sort());
    expect((await como<{ usuario_id: string }>(dono, LISTA, [ids.lojaB])).map((l) => l.usuario_id)).toEqual([ids.vendedorAB]);
    for (const s of [await naLoja(ids.vendedorA, ids.lojaA), await naLoja(ids.administrador, ids.lojaA), await naLoja(ids.donoOutraOrg, ids.lojaOutraOrg)]) {
      expect(await como(s, LISTA, [ids.lojaA]), s.usuario).toEqual([]);
    }
  });
});

// J01/J08 (achado 3 da auditoria Codex de c6393a16, 27/12): encerrar o último vínculo que deixa a pessoa abrir caixa numa
// loja onde o caixa dela está aberto deixaria o caixa sem quem o fechasse. Migração 20261227012000 (local).
describe("encerrar o vínculo com o caixa da pessoa aberto (J01/J08)", () => {
  const ENCERRAR = "select public.encerrar_vinculo($1, $2) as v";
  const MOT = "Saiu da equipe";
  const abrirCaixa = async (usuario: string, unidade: string) => {
    const s = await naLoja(usuario, unidade);
    await valor(s, "select public.abrir_caixa(0, $1) as v", [`teste:j01:${usuario}:${unidade}`]);
    return s;
  };
  const caixasAbertos = async (usuario: string) => Number((await db.query<{ n: string }>(
    "select count(*) as n from public.caixas where operador_id = $1 and situacao = 'aberto'", [usuario])).rows[0]?.n);

  it("o último vínculo da loja com o caixa aberto não se encerra (55000); fechado o caixa, encerra", async () => {
    const vendedor = await abrirCaixa(ids.vendedorA, ids.lojaA);
    const dono = await naLoja(ids.dono, ids.lojaA);
    const v = await vinculo(ids.vendedorA, ids.lojaA);
    expect(await errou(dono, ENCERRAR, [v, MOT])).toBe("55000");
    expect([await vinculo(ids.vendedorA, ids.lojaA), await caixasAbertos(ids.vendedorA)]).toEqual([v, 1]);
    // Nenhum caixa é fechado à força: ela fecha o próprio caixa, e então o vínculo se encerra.
    await como(vendedor, "select * from public.fechar_caixa(0, 'Fechamento antes de sair')");
    expect(await valor<boolean>(dono, ENCERRAR, [v, MOT])).toBe(true);
    expect([await vinculo(ids.vendedorA, ids.lojaA), await caixasAbertos(ids.vendedorA)]).toEqual(["", 0]);
  });

  it("outro escopo não é bloqueado: o vínculo da outra loja se encerra; o da loja do caixa, não", async () => {
    await abrirCaixa(ids.vendedorAB, ids.lojaB);
    const dono = await naLoja(ids.dono, ids.lojaA);
    expect(await valor<boolean>(dono, ENCERRAR, [await vinculo(ids.vendedorAB, ids.lojaA), MOT])).toBe(true);
    expect(await errou(dono, ENCERRAR, [await vinculo(ids.vendedorAB, ids.lojaB), MOT])).toBe("55000");
    expect(await lojasDe(ids.vendedorAB)).toEqual([ids.lojaB]);
  });

  it("outro papel vigente com caixa na mesma loja libera; o da outra loja não", async () => {
    await abrirCaixa(ids.vendedorA, ids.lojaA);
    const dono = await naLoja(ids.dono, ids.lojaA);
    const v = await vinculo(ids.vendedorA, ids.lojaA);
    await darVinculo(ids.vendedorA, "gerente", ids.lojaB);
    expect(await errou(dono, ENCERRAR, [v, MOT])).toBe("55000");
    await darVinculo(ids.vendedorA, "gerente", ids.lojaA);
    expect(await valor<boolean>(dono, ENCERRAR, [v, MOT])).toBe(true);
    expect(await caixasAbertos(ids.vendedorA)).toBe(1);
  });

  it("o bloqueio de emergência da pessoa continua livre com o caixa aberto; vínculo já encerrado devolve false", async () => {
    await abrirCaixa(ids.vendedorA, ids.lojaA);
    const dono = await naLoja(ids.dono, ids.lojaA);
    expect(await errou(dono, "select public.alterar_situacao_pessoa($1, 'bloqueado', 'Emergência') as v", [ids.vendedorA])).toBeNull();
    expect((await db.query<{ status: string }>("select status from public.perfis_usuario where id = $1", [ids.vendedorA])).rows[0]?.status).toBe("bloqueado");
    const v = await vinculo(ids.vendedorA, ids.lojaA);
    await db.query("update public.vinculos set fim = now() - interval '1 minute' where id = $1", [v]);
    expect(await valor<boolean>(dono, ENCERRAR, [v, MOT])).toBe(false);
  });

  it("a reversão volta o encerramento de antes (sem a recusa)", async () => {
    await abrirCaixa(ids.vendedorA, ids.lojaA);
    await db.exec(reversao("20261227012000_equipe_e_caixa_na_mesma_trava.sql"));
    const dono = await naLoja(ids.dono, ids.lojaA);
    expect(await valor<boolean>(dono, ENCERRAR, [await vinculo(ids.vendedorA, ids.lojaA), MOT])).toBe(true);
  });
});
