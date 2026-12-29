// Central de integrações do Dono (INTEG-CENTRAL, 03/12/2026; ADR-026; migration 20261203203349_central_de_integracoes):
// a chave colada pelo Dono vai para o cofre (o Supabase Vault, simulado em supabase-simulado.sql) e nunca volta ao
// aplicativo; a tela vê o nome, o final e a data; a auditoria guarda quem, quando e o nome, sem o valor; só a chave
// secreta (o worker) lê os valores e relata o que conferiu. Valores FICTÍCIOS; cada teste numa transação desfeita.
import type { PGlite } from "@electric-sql/pglite";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { amrDaSenha, comoUsuario, criarBanco, reversao, type Sessao } from "./banco-de-teste";
import { ids, montarCenario } from "./cenario";

const VALOR = "valor-ficticio-da-central-para-o-teste-wxyz";
const OUTRO_VALOR = "outro-valor-ficticio-da-central-1234";

let db: PGlite;
beforeAll(async () => {
  db = await criarBanco();
  await montarCenario(db);
});
beforeEach(async () => { await db.exec("begin"); });
afterEach(async () => { await db.exec("rollback"); });
afterAll(async () => { await db.close(); });

let sessoes = 0;
async function naLoja(usuario: string, unidade: string, extra: Partial<Sessao> = {}): Promise<Sessao> {
  const s: Sessao = { usuario, sessao: `4c000000-0000-4000-8000-${String(++sessoes).padStart(12, "0")}`, ...extra };
  await comoUsuario(db, s, () => db.query("select public.selecionar_unidade($1)", [unidade]));
  return s;
}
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
const valor = <T>(s: Sessao, sql: string, params: unknown[] = []) =>
  comoUsuario(db, s, async () => (await db.query<{ v: T }>(sql, params)).rows[0]?.v as T, { criarSessao: false });
const recusa = (s: Sessao | null, sql: string, params: unknown[] = []) =>
  comoUsuario(db, s, () => erroDe(() => db.query(sql, params)), { criarSessao: false });
const comoServico = async <T>(acao: () => Promise<T>) => {
  await db.exec("set role service_role");
  try { return await acao(); } finally { await db.exec("reset role"); }
};
const naChaveSecreta = <T>(sql: string, params: unknown[] = []) => comoServico(async () => (await db.query<{ v: T }>(sql, params)).rows[0]?.v as T);

const GRAVAR = "select public.integracoes_gravar_chave($1, $2) as v";
const CENTRAL = "select public.integracoes_central() as v";
const LER = "select public.integracoes_cofre_ler($1, $2::text[]) as v";
const RELATAR = "select public.integracoes_relatar($1, $2::jsonb) as v";
type Gravada = { nome: string; final: string | null; gravada_em: string; trocada: boolean };
type Central = { chaves: { nome: string; final: string | null; gravada_em: string; gravada_por: string | null }[]; relato: { relatado_em: string; integracoes: unknown[] } | null };

/** Tudo o que as tabelas do sistema guardam, em texto: o valor colado não pode aparecer em lugar nenhum. */
async function tudoNoSistema() {
  const { rows } = await db.query<{ t: string }>(`
    select string_agg(x, '|') as t from (
      select c::text as x from privado.integracoes_chaves c
      union all select r::text from privado.integracoes_relatos r
      union all select a::text from public.auditoria a
    ) linhas`);
  return rows[0]?.t ?? "";
}

describe("o Dono cola a chave e ela vai para o cofre", () => {
  it("grava no cofre, devolve só o nome, o final e a data, e a auditoria guarda quem e quando, sem o valor", async () => {
    const dono = await naLoja(ids.dono, ids.lojaA);
    const marca = Number((await db.query<{ v: string }>("select coalesce(max(id), 0) as v from public.auditoria")).rows[0]?.v);
    const r = await valor<Gravada>(dono, GRAVAR, ["nogle_access_key ", `  ${VALOR}  `]);
    expect(r).toEqual({ nome: "NOGLE_ACCESS_KEY", final: "wxyz", gravada_em: expect.any(String), trocada: false });
    expect(JSON.stringify(r)).not.toContain(VALOR);

    // No cofre, aberto só pela visão do Vault; na tabela do sistema, só o id do segredo e o final.
    const linha = (await db.query<{ segredo_id: string; final: string; gravada_por: string }>(
      "select segredo_id, final, gravada_por from privado.integracoes_chaves where organizacao_id = $1 and nome = 'NOGLE_ACCESS_KEY'", [ids.organizacao])).rows[0];
    expect(linha).toMatchObject({ final: "wxyz", gravada_por: ids.dono });
    const noCofre = (await db.query<{ name: string; secret: string; decrypted_secret: string }>(
      "select name, secret, decrypted_secret from vault.decrypted_secrets where id = $1", [linha?.segredo_id])).rows[0];
    expect(noCofre).toMatchObject({ name: `ora.integracoes.${ids.organizacao}.NOGLE_ACCESS_KEY`, decrypted_secret: VALOR });
    expect(noCofre?.secret).not.toContain(VALOR);
    expect(await tudoNoSistema()).not.toContain(VALOR);

    const auditoria = (await db.query<{ usuario_id: string; organizacao_id: string; acao: string; alvo_id: string; antes: unknown; depois: unknown; ocorrido_em: string }>(
      "select usuario_id, organizacao_id, acao, alvo_id, antes, depois, ocorrido_em from public.auditoria where id > $1 order by id", [marca])).rows;
    expect(auditoria).toEqual([{
      usuario_id: ids.dono, organizacao_id: ids.organizacao, acao: "integracoes.chave_gravada", alvo_id: "NOGLE_ACCESS_KEY",
      antes: null, depois: { nome: "NOGLE_ACCESS_KEY" }, ocorrido_em: expect.anything(),
    }]);
    expect(JSON.stringify(auditoria)).not.toContain("wxyz");
  });

  it("trocar a chave troca o mesmo segredo, muda o final e fica na auditoria como troca", async () => {
    const dono = await naLoja(ids.dono, ids.lojaA);
    await valor(dono, GRAVAR, ["ASAAS_API_KEY", VALOR]);
    const antes = (await db.query<{ segredo_id: string }>("select segredo_id from privado.integracoes_chaves where nome = 'ASAAS_API_KEY'")).rows[0]?.segredo_id;
    const r = await valor<Gravada>(dono, GRAVAR, ["ASAAS_API_KEY", OUTRO_VALOR]);
    expect(r).toMatchObject({ nome: "ASAAS_API_KEY", final: "1234", trocada: true });
    const depois = (await db.query<{ segredo_id: string }>("select segredo_id from privado.integracoes_chaves where nome = 'ASAAS_API_KEY'")).rows[0]?.segredo_id;
    expect(depois).toBe(antes);
    expect((await db.query<{ n: number }>("select count(*)::int as n from vault.secrets where name like 'ora.integracoes.%'")).rows[0]?.n).toBe(1);
    expect((await db.query<{ v: string }>("select decrypted_secret as v from vault.decrypted_secrets where id = $1", [depois])).rows[0]?.v).toBe(OUTRO_VALOR);
    expect((await db.query<{ acao: string }>("select acao from public.auditoria where alvo_id = 'ASAAS_API_KEY' order by id")).rows.map((l) => l.acao))
      .toEqual(["integracoes.chave_gravada", "integracoes.chave_trocada"]);
    expect(await tudoNoSistema()).not.toContain(OUTRO_VALOR);
  });

  it("tipo Nogle: enum no RPC, não altera a chave existente nem expõe valor; RBAC e reautenticação", async () => {
    const dono=await naLoja(ids.dono,ids.lojaA);
    await valor(dono,GRAVAR,["NOGLE_ACCESS_KEY",VALOR]);
    for(const tipo of ["Marca","mvno",OUTRO_VALOR,""]) expect(await recusa(dono,GRAVAR,["NOGLE_AUTH_KEY_TYPE",tipo])).toBe("22023");
    const gerente=await naLoja(ids.gerenteB,ids.lojaB);
    expect(await recusa(gerente,GRAVAR,["NOGLE_AUTH_KEY_TYPE","marca"])).toBe("42501");
    const antigo=await naLoja(ids.dono,ids.lojaA,{amr:amrDaSenha(31*60)});
    expect(await recusa(antigo,GRAVAR,["NOGLE_AUTH_KEY_TYPE","marca"])).toBe("OR033");
    for(const tipo of ["franquia","pdv","marca"]){
      const r=await valor<Gravada>(dono,GRAVAR,["NOGLE_AUTH_KEY_TYPE",tipo]);
      expect(r).toMatchObject({nome:"NOGLE_AUTH_KEY_TYPE",final:null});
      expect(JSON.stringify(r)).not.toContain(`"${tipo}"`);
    }
    const outra=await naLoja(ids.donoOutraOrg,ids.lojaOutraOrg);
    expect((await valor<Central>(outra,CENTRAL)).chaves).toEqual([]);
    expect(await naChaveSecreta(LER,[ids.organizacao,["NOGLE_ACCESS_KEY","NOGLE_AUTH_KEY_TYPE","NOGLE_SECONDARY_KEY"]])).toEqual({NOGLE_ACCESS_KEY:VALOR,NOGLE_AUTH_KEY_TYPE:"marca"});
    expect(JSON.stringify(await valor<Central>(dono,CENTRAL))).not.toContain(VALOR);
    expect(await tudoNoSistema()).not.toContain(OUTRO_VALOR);
    await db.exec(reversao("20261229175000_integracoes_tipo_nogle.sql"));
    expect(await valor<Gravada>(dono,GRAVAR,["NOGLE_AUTH_KEY_TYPE","tipo-historico"])).toMatchObject({nome:"NOGLE_AUTH_KEY_TYPE",trocada:true});
    expect(await naChaveSecreta(LER,[ids.organizacao,["NOGLE_ACCESS_KEY"]])).toEqual({NOGLE_ACCESS_KEY:VALOR});
  });

  it("valor curto (menos de 8 caracteres) não mostra final: os 4 últimos seriam quase o valor inteiro", async () => {
    const dono = await naLoja(ids.dono, ids.lojaA);
    expect(await valor<Gravada>(dono, GRAVAR, ["SHOPEE_ENVIRONMENT", "sandbox"])).toMatchObject({ final: null });
    expect(await valor<Gravada>(dono, GRAVAR, ["META_PIXEL_ID", "12345678"])).toMatchObject({ final: "5678" });
  });

  it("a central mostra os nomes, os finais, as datas e quem gravou; nunca o valor", async () => {
    const dono = await naLoja(ids.dono, ids.lojaA);
    await valor(dono, GRAVAR, ["WHATSAPP_ACCESS_TOKEN", VALOR]);
    await valor(dono, GRAVAR, ["NOGLE_API_BASE_URL", "https://exemplo.invalid/api"]);
    const central = await valor<Central>(dono, CENTRAL);
    expect(central.chaves).toEqual([
      { nome: "NOGLE_API_BASE_URL", final: "/api", gravada_em: expect.any(String), gravada_por: "dono" },
      { nome: "WHATSAPP_ACCESS_TOKEN", final: "wxyz", gravada_em: expect.any(String), gravada_por: "dono" },
    ]);
    expect(central.relato).toBeNull();
    expect(JSON.stringify(central)).not.toContain(VALOR);
    expect(JSON.stringify(central)).not.toContain("exemplo.invalid");
    // Em outra loja da rede, a mesma central (a organização é a da loja do turno).
    expect((await valor<Central>(await naLoja(ids.dono, ids.lojaB), CENTRAL)).chaves).toHaveLength(2);
  });
});

describe("só o Dono, com a senha digitada há pouco", () => {
  it("gerente, vendedor, administrador e técnico não colam nem veem a central (42501)", async () => {
    const quem: [string, string][] = [[ids.gerenteB, ids.lojaB], [ids.vendedorA, ids.lojaA], [ids.administrador, ids.lojaA], [ids.tecnico, ids.assistencia]];
    for (const [usuario, loja] of quem) {
      const s = await naLoja(usuario, loja);
      expect(await recusa(s, GRAVAR, ["NOGLE_ACCESS_KEY", VALOR]), usuario).toBe("42501");
      expect(await recusa(s, CENTRAL), usuario).toBe("42501");
    }
    expect((await db.query<{ n: number }>("select count(*)::int as n from vault.secrets")).rows[0]?.n).toBe(0);
  });

  it("o administrador segue com integracoes.gerir e o Dono ganha só integracoes.chaves (emenda do ADR-002 pedida pelo proprietário)", async () => {
    const papeis = (await db.query<{ papel: string; permissao: string }>(
      "select papel, permissao from public.papel_permissoes where permissao like 'integracoes.%' order by 1, 2")).rows;
    expect(papeis).toEqual([{ papel: "administrador", permissao: "integracoes.gerir" }, { papel: "dono", permissao: "integracoes.chaves" }]);
  });

  it("sem a senha digitada nos últimos 30 minutos, o banco pede a confirmação (OR033) e nada grava", async () => {
    const dono = await naLoja(ids.dono, ids.lojaA, { amr: amrDaSenha(31 * 60) });
    expect(await recusa(dono, GRAVAR, ["NOGLE_ACCESS_KEY", VALOR])).toBe("OR033");
    expect((await db.query<{ n: number }>("select count(*)::int as n from privado.integracoes_chaves")).rows[0]?.n).toBe(0);
  });

  it("sem loja escolhida, sem login ou anônimo: recusado", async () => {
    const semLoja: Sessao = { usuario: ids.dono, sessao: "4c000000-0000-4000-8000-0000000f0001" };
    await comoUsuario(db, semLoja, async () => undefined);
    expect(await recusa(semLoja, GRAVAR, ["NOGLE_ACCESS_KEY", VALOR])).toBe("42501");
    expect(await recusa(null, GRAVAR, ["NOGLE_ACCESS_KEY", VALOR])).toBe("42501");
    expect(await recusa(null, CENTRAL)).toBe("42501");
  });

  it("nome fora do formato ou da infraestrutura, valor vazio, com quebra de linha ou grande demais: recusado (22023)", async () => {
    const dono = await naLoja(ids.dono, ids.lojaA);
    for (const nome of ["SUPABASE_SECRET_KEY", "NEXT_PUBLIC_SUPABASE_URL", "ORA_ORGANIZACAO_ID", "DATABASE_URL", "APP_ENCRYPTION_KEY", "WEB_PUSH_PRIVATE_KEY", "CRON_SECRET", "X", "NOME COM ESPACO", "1ABC", ""]) {
      expect(await recusa(dono, GRAVAR, [nome, VALOR]), nome).toBe("22023");
    }
    for (const v of ["", "   ", "linha1\nlinha2", "com\ttab", "x".repeat(8193)]) {
      expect(await recusa(dono, GRAVAR, ["NOGLE_ACCESS_KEY", v]), JSON.stringify(v.slice(0, 20))).toBe("22023");
    }
    expect((await db.query<{ n: number }>("select count(*)::int as n from vault.secrets")).rows[0]?.n).toBe(0);
  });
});

describe("cada rede com o seu cofre", () => {
  it("o dono da outra rede grava o mesmo nome no cofre dele; um não vê nem lê o do outro", async () => {
    await valor(await naLoja(ids.dono, ids.lojaA), GRAVAR, ["NOGLE_ACCESS_KEY", VALOR]);
    await valor(await naLoja(ids.donoOutraOrg, ids.lojaOutraOrg), GRAVAR, ["NOGLE_ACCESS_KEY", OUTRO_VALOR]);
    expect((await valor<Central>(await naLoja(ids.donoOutraOrg, ids.lojaOutraOrg), CENTRAL)).chaves.map((c) => c.final)).toEqual(["1234"]);
    expect((await valor<Central>(await naLoja(ids.dono, ids.lojaA), CENTRAL)).chaves.map((c) => c.final)).toEqual(["wxyz"]);
    expect(await naChaveSecreta(LER, [ids.organizacao, ["NOGLE_ACCESS_KEY"]])).toEqual({ NOGLE_ACCESS_KEY: VALOR });
    expect(await naChaveSecreta(LER, [ids.outraOrganizacao, ["NOGLE_ACCESS_KEY"]])).toEqual({ NOGLE_ACCESS_KEY: OUTRO_VALOR });
    // O dono da outra rede não escolhe a loja desta (a sessão fica sem loja) e é recusado.
    const intruso = await naLoja(ids.donoOutraOrg, ids.lojaA);
    expect(await recusa(intruso, GRAVAR, ["NOGLE_ACCESS_KEY", "valor-do-intruso-ficticio"])).toBe("42501");
    expect(await naChaveSecreta(LER, [ids.organizacao, ["NOGLE_ACCESS_KEY"]])).toEqual({ NOGLE_ACCESS_KEY: VALOR });
  });
});

describe("o worker lê com a chave secreta e relata o que conferiu", () => {
  it("lê só os nomes pedidos da organização pedida; nome que não está no cofre não volta", async () => {
    const dono = await naLoja(ids.dono, ids.lojaA);
    await valor(dono, GRAVAR, ["NOGLE_ACCESS_KEY", VALOR]);
    await valor(dono, GRAVAR, ["ASAAS_API_KEY", OUTRO_VALOR]);
    expect(await naChaveSecreta(LER, [ids.organizacao, ["NOGLE_ACCESS_KEY", "NOGLE_SECONDARY_KEY"]])).toEqual({ NOGLE_ACCESS_KEY: VALOR });
    expect(await naChaveSecreta(LER, [ids.organizacao, []])).toEqual({});
    expect(await comoServico(() => erroDe(() => db.query(LER, [ids.organizacao, Array.from({ length: 201 }, (_, i) => `NOME_${i}`)])))).toBe("22023");
  });

  it("o usuário logado (até o Dono) e o anônimo não executam a leitura nem o relato, nem alcançam o cofre e as tabelas", async () => {
    const dono = await naLoja(ids.dono, ids.lojaA);
    await valor(dono, GRAVAR, ["NOGLE_ACCESS_KEY", VALOR]);
    for (const s of [dono, null]) {
      expect(await recusa(s, LER, [ids.organizacao, ["NOGLE_ACCESS_KEY"]])).toBe("42501");
      expect(await recusa(s, RELATAR, [ids.organizacao, JSON.stringify({ integracoes: [] })])).toBe("42501");
      expect(await recusa(s, "select decrypted_secret from vault.decrypted_secrets")).toBe("42501");
      expect(await recusa(s, "select * from vault.secrets")).toBe("42501");
      expect(await recusa(s, "select * from privado.integracoes_chaves")).toBe("42501");
      expect(await recusa(s, "select vault.create_secret('x')")).toBe("42501");
    }
  });

  it("o relato guarda só nomes e códigos; a central mostra o último", async () => {
    const relato = { integracoes: [
      { id: "nogle", ligada: true, presentes: ["NOGLE_API_BASE_URL", "NOGLE_ACCESS_KEY"], erro: null },
      { id: "pagamento_online", ligada: false, presentes: ["ASAAS_AMBIENTE", "ASAAS_API_KEY"], erro: "formato" },
    ] };
    expect(await naChaveSecreta(RELATAR, [ids.organizacao, JSON.stringify(relato)])).toBe(true);
    const central = await valor<Central>(await naLoja(ids.dono, ids.lojaA), CENTRAL);
    expect(central.relato).toEqual({ relatado_em: expect.any(String), integracoes: relato.integracoes });
    // De novo: o relato novo substitui o anterior.
    expect(await naChaveSecreta(RELATAR, [ids.organizacao, JSON.stringify({ integracoes: [] })])).toBe(true);
    expect((await valor<Central>(await naLoja(ids.dono, ids.lojaA), CENTRAL)).relato?.integracoes).toEqual([]);
  });

  it("relato fora da forma (texto livre, valor no lugar do nome, campo a mais, organização desconhecida) é recusado (22023)", async () => {
    const um = (item: object) => JSON.stringify({ integracoes: [{ id: "nogle", ligada: true, presentes: [], erro: null, ...item }] });
    const ruins: [string, string][] = [
      ["erro com texto livre", um({ erro: "a chave abc123 falhou" })],
      ["valor no lugar do nome", um({ presentes: ["valor-ficticio"] })],
      ["campo a mais", um({ valor: VALOR })],
      ["id fora do formato", um({ id: "Nogle API" })],
      ["ligada que não é booleano", um({ ligada: "sim" })],
      ["campo a mais no relato", JSON.stringify({ integracoes: [], chaves: { A: VALOR } })],
      ["sem a lista", JSON.stringify({})],
    ];
    for (const [caso, relato] of ruins) {
      expect(await comoServico(() => erroDe(() => db.query(RELATAR, [ids.organizacao, relato]))), caso).toBe("22023");
    }
    expect(await comoServico(() => erroDe(() => db.query(RELATAR, ["00000000-0000-4000-8000-00000000dead", JSON.stringify({ integracoes: [] })])))).toBe("22023");
    expect((await db.query<{ n: number }>("select count(*)::int as n from privado.integracoes_relatos")).rows[0]?.n).toBe(0);
  });
});

describe("a reversão", () => {
  it("apaga do cofre os segredos da central, as tabelas, as funções e a permissão; a auditoria fica", async () => {
    await valor(await naLoja(ids.dono, ids.lojaA), GRAVAR, ["NOGLE_ACCESS_KEY", VALOR]);
    await db.query("select vault.create_secret('segredo-de-outro-uso-ficticio', 'outro.uso')");
    await db.exec(reversao("20261203203349_central_de_integracoes.sql"));
    expect((await db.query<{ name: string }>("select name from vault.secrets order by name")).rows.map((l) => l.name)).toEqual(["outro.uso"]);
    expect((await db.query<{ n: number }>("select count(*)::int as n from public.permissoes where codigo = 'integracoes.chaves'")).rows[0]?.n).toBe(0);
    expect((await db.query<{ n: number }>("select count(*)::int as n from pg_proc where proname like 'integracoes\\_%'")).rows[0]?.n).toBe(0);
    expect((await db.query<{ n: number }>("select count(*)::int as n from public.auditoria where acao = 'integracoes.chave_gravada'")).rows[0]?.n).toBe(1);
  });
});
