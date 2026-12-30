import { beforeAll, afterAll, beforeEach, afterEach, it, expect } from "vitest";
import { criarBanco, comoUsuario, cpf, comDigitoLuhn } from "./banco-de-teste";
import { ids, montarCenario } from "./cenario";
import { randomUUID } from "node:crypto";
const sessao = { usuario: ids.dono, sessao: randomUUID() };
let db: Awaited<ReturnType<typeof criarBanco>>;
beforeAll(async () => {
  db = await criarBanco();
  await montarCenario(db);
  await comoUsuario(db, sessao, () =>
    db.query("select public.selecionar_unidade($1)", [ids.lojaA]),
  );
});
beforeEach(async () => {
  await db.exec("begin");
});
afterEach(async () => {
  await db.exec("rollback");
});
afterAll(async () => {
  await db?.close();
});
const registrar = (codigo: string, termo = "TERMO-FICTICIO") =>
  comoUsuario(db, sessao, async () => {
    await db.exec("savepoint validar");
    try {
      await db.query(
        "select public.mdm_registrar_ativo($1,'android',$2,true,$3,$4)",
        [codigo, termo, randomUUID(), ids.lojaA],
      );
      return "aceito";
    } catch (erro) {
      return (erro as { code?: string }).code;
    } finally {
      await db.exec("rollback to savepoint validar");
    }
  });
it.each([
  ["CPF", cpf("258369147")],
  ["IMEI", comDigitoLuhn("35000000000000")],
])(
  "cadastro deve recusar formato de %s sintético no patrimônio",
  async (_, codigo) => {
    expect(await registrar(codigo)).toBe("22023");
  },
);
it("referência do termo deve conter algo além de separadores", async () => {
  expect(await registrar("ORA-TERMO", "------")).toBe("22023");
});
it("lista acima de 500 precisa de uma forma de identificar que há mais", async () => {
  await comoUsuario(db, sessao, () =>
    db.query(
      "select public.mdm_registrar_ativo('FROTA-'||lpad(i::text,4,'0'),'android','TERMO-FICTICIO',true,'rodada-chave-'||i,$1) from generate_series(1,501) i",
      [ids.lojaA],
    ),
  );
  const r = await comoUsuario(db, sessao, () =>
    db.query<{ lista: unknown }>("select public.mdm_listar_ativos() as lista"),
  );
  const lista = r.rows[0]?.lista;
  const quantidade = Array.isArray(lista) ? lista.length : 0;
  expect(quantidade).toBe(501);
  const codigos: string[] = [];
  const cursores = new Set<string>();
  let cursor: string | null = null;
  for (let i = 0; i < 11; i++) {
    const pagina: {id: string; patrimonio: string}[] = await comoUsuario(db, sessao, async () => {
      const resposta = await db.query<{itens: {id: string; patrimonio: string}[]}>(
        "select public.mdm_listar_pagina($1,$2) as itens", [ids.lojaA,cursor]);
      return resposta.rows[0]!.itens;
    });
    codigos.push(...pagina.slice(0,50).map(ativo=>ativo.patrimonio));
    if (pagina.length <= 50) break;
    expect(pagina).toHaveLength(51);
    cursor = pagina[49]!.id;
    expect(cursores.has(cursor)).toBe(false);
    cursores.add(cursor);
  }
  expect(codigos).toEqual(Array.from({length:501},(_,i)=>"FROTA-"+String(i+1).padStart(4,"0")));
});

it("preserva código numérico legítimo e recusa identificador pessoal no termo", async () => {
  expect(await registrar("12345")).toBe("aceito");
  expect(await registrar("ORA-TERMO", cpf("258369147"))).toBe("22023");
  expect(await registrar("ORA-TERMO", comDigitoLuhn("35000000000000"))).toBe("22023");
});

it("rejeita loja divergente e cursor desconhecido sem listar outra unidade", async () => {
  await comoUsuario(db, sessao, async () => {
    for (const [unidade, codigo] of [[ids.lojaB, "42501"], [ids.lojaA, "22023"]]) {
      await db.exec("savepoint cursor_invalido");
      await expect(db.query("select public.mdm_listar_pagina($1,$2)",[unidade,randomUUID()]))
        .rejects.toMatchObject({code:codigo});
      await db.exec("rollback to savepoint cursor_invalido");
    }
  });
});
