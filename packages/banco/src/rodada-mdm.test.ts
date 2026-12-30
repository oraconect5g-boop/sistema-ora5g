import { beforeAll, afterAll, beforeEach, afterEach, it, expect } from "vitest";
import { criarBanco, comoUsuario, cpf, comDigitoLuhn, reversao } from "./banco-de-teste";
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
it("RPC legada mantém 500 e a paginação percorre 501 em onze páginas", async () => {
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
  expect(quantidade).toBe(500); // Contrato anterior permanece limitado; a nova tela não usa esta RPC.
  const codigos: string[] = [];
  const cursores = new Set<string>();
  let cursor: string | null = null;
  let paginas = 0;
  for (let i = 0; i < 11; i++) {
    const pagina: {id: string; patrimonio: string}[] = await comoUsuario(db, sessao, async () => {
      const resposta = await db.query<{itens: {id: string; patrimonio: string}[]}>(
        "select public.mdm_listar_pagina($1,$2) as itens", [ids.lojaA,cursor]);
      return resposta.rows[0]!.itens;
    });
    paginas++;
    codigos.push(...pagina.slice(0,50).map(ativo=>ativo.patrimonio));
    if (pagina.length <= 50) break;
    expect(pagina).toHaveLength(51);
    cursor = pagina[49]!.id;
    expect(cursores.has(cursor)).toBe(false);
    cursores.add(cursor);
  }
  expect(paginas).toBe(11);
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

it("recusa CPF ou IMEI válido segmentado por hífen nos dois campos; não cria ativo", async () => {
  for (const bruto of [cpf("258369147"),comDigitoLuhn("35000000000000")]) {
    const codigo = bruto.slice(0,3)+"-"+bruto.slice(3);
    expect(await registrar(codigo)).toBe("22023");
    expect(await registrar("ORA-TERMO",codigo)).toBe("22023");
  }
  expect((await db.query<{n:number}>("select count(*)::int n from public.mdm_ativos")).rows[0]?.n).toBe(0);
});

it("cursor real de outra rede ou loja não atravessa escopo; vendedor não consulta", async () => {
  const sql="select public.mdm_listar_pagina($1,$2) as v";
  const ativo=await comoUsuario(db,sessao,async()=>
    (await db.query<{v:{id:string}}>("select public.mdm_registrar_ativo('ORA-ESCOPO','android','TERMO-FICTICIO',true,$1,$2) as v",[randomUUID(),ids.lojaA])).rows[0]!.v);
  async function naLoja(usuario:string,unidade:string){
    const s={usuario,sessao:randomUUID()};
    await comoUsuario(db,s,()=>db.query("select public.selecionar_unidade($1)",[unidade]));
    return s;
  }
  for(const [usuario,unidade,erro] of [
    [ids.dono,ids.lojaB,"22023"],[ids.donoOutraOrg,ids.lojaOutraOrg,"22023"],[ids.vendedorA,ids.lojaA,"42501"],
  ]){
    const s=await naLoja(usuario!,unidade!);
    await comoUsuario(db,s,async()=>{
      await db.exec("savepoint escopo");
      await expect(db.query(sql,[unidade,ativo.id])).rejects.toMatchObject({code:erro});
      await db.exec("rollback to savepoint escopo; release savepoint escopo");
      if(erro==="22023") expect((await db.query<{v:unknown}>(sql,[unidade,null])).rows[0]?.v).toEqual([]);
    });
  }
  expect((await db.query<{permitido:boolean}>("select has_function_privilege('anon','public.mdm_listar_pagina(uuid,uuid)','EXECUTE') permitido")).rows[0]?.permitido).toBe(false);
});

it("reversão das duas migrations preserva os ativos e a definição literal legada",async()=>{
  const ativo=await comoUsuario(db,sessao,async()=>
    (await db.query<{v:{id:string}}>("select public.mdm_registrar_ativo('ORA-REVERSAO','apple','TERMO-FICTICIO',true,$1,$2) as v",[randomUUID(),ids.lojaA])).rows[0]!.v);
  const legado=()=>db.query("select prosrc,proacl from pg_proc where oid='public.mdm_listar_ativos()'::regprocedure");
  const antes=await legado();
  await db.exec(reversao("20261230175000_mdm_paginacao_loja.sql"));
  await db.exec(reversao("20261230174000_mdm_identificadores_corporativos.sql"));
  expect(await legado()).toEqual(antes);
  expect((await db.query<{v:string|null}>("select to_regprocedure('public.mdm_listar_pagina(uuid,uuid)')::text as v")).rows[0]?.v).toBeNull();
  expect(await comoUsuario(db,sessao,async()=>(await db.query<{v:unknown[]}>("select public.mdm_listar_ativos() v")).rows[0]?.v)).toEqual([ativo]);
});
