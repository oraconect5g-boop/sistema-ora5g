// MDM-F1: cadastro patrimonial corporativo, sem inscrição ou comando remoto. Fixtures fictícias.
import type { PGlite } from "@electric-sql/pglite";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { comoUsuario, criarBanco, reversao, type Sessao } from "./banco-de-teste";
import { ids, montarCenario } from "./cenario";

let db: PGlite;
beforeAll(async () => { db = await criarBanco(); await montarCenario(db); });
beforeEach(async () => { await db.exec("begin"); });
afterEach(async () => { await db.exec("rollback"); });
afterAll(async () => { await db.close(); });
let n = 0;
async function naLoja(usuario: string, unidade: string): Promise<Sessao> {
  const s = { usuario, sessao: `aa710000-0000-4000-8000-${String(++n).padStart(12,"0")}` };
  await comoUsuario(db,s,()=>db.query("select public.selecionar_unidade($1)",[unidade]));
  return s;
}
const rpc = "select public.mdm_registrar_ativo($1,$2,$3,$4,$5,$6) as v";
const args = ["ORA-TESTE-001","android","TERMO-TESTE-001",true,"chave-teste-001",ids.lojaA];
const ler = (s: Sessao, sql: string, p: unknown[] = []) => comoUsuario(db,s,()=>db.query<{v:unknown}>(sql,p),{criarSessao:false});
async function recusa(s: Sessao|null, sql: string, p: unknown[] = []) {
  return comoUsuario(db,s,async()=>{
    await db.exec("savepoint tentativa");
    try { await db.query(sql,p); return null; }
    catch(e) { return (e as {code?:string}).code; }
    finally { await db.exec("rollback to savepoint tentativa"); await db.exec("release savepoint tentativa"); }
  },{criarSessao:false});
}
const ficha = async (s:Sessao, p:unknown[]=args) => (await ler(s,rpc,p)).rows[0]?.v;
const lista = async (s:Sessao) => (await ler(s,"select public.mdm_listar_ativos() as v")).rows[0]?.v;

describe("MDM-F1 corporativo",()=>{
  it("reversão vazia remove apenas objetos novos",async()=>{
    // F1 é revertido na sua própria base: as migrations dependentes vêm depois e
    // são revertidas na ordem inversa pelos testes de esquema (sem CASCADE).
    const f1=await criarBanco({ate:"20261229020000_mdm_cadastro_corporativo.sql"});
    try {
      await f1.exec(reversao("20261229020000_mdm_cadastro_corporativo.sql"));
      expect((await f1.query<{v:string|null}>("select to_regclass('public.mdm_ativos') as v")).rows[0]?.v).toBeNull();
      expect((await f1.query<{v:string|null}>("select to_regclass('public.locacao_contratos') as v")).rows[0]?.v).toBe("locacao_contratos");
    } finally { await f1.close(); }
  });
  it("registra como não inscrito, replay é idêntico e gera uma auditoria; nada altera estoque",async()=>{
    const dono=await naLoja(ids.dono,ids.lojaA);
    const antes=await db.query("select (select count(*) from public.estoque_movimentos) estoque,(select count(*) from public.locacao_contratos) contratos");
    const a=await ficha(dono);
    expect(await db.query("select (select count(*) from public.estoque_movimentos) estoque,(select count(*) from public.locacao_contratos) contratos")).toEqual(antes);
    expect(a).toMatchObject({patrimonio:"ORA-TESTE-001",plataforma:"android",situacao:"inscricao_nao_verificada"});
    expect(await ficha(dono)).toEqual(a);
    expect(await lista(dono)).toEqual([a]);
    expect((await db.query<{n:number}>("select count(*)::int n from public.auditoria where acao='mdm.ativo_registrado'")).rows[0]?.n).toBe(1);
    expect(await recusa(dono,rpc,["ORA-TESTE-001","apple","TERMO-TESTE-001",true,"chave-teste-001",ids.lojaA])).toBe("OR004");
    expect(await recusa(dono,rpc,["ORA-TESTE-001","android","TERMO-TESTE-001",true,"chave-teste-002",ids.lojaA])).toBe("23505");
    await db.exec("savepoint reversao_ocupada");
    await expect(db.exec(reversao("20261229020000_mdm_cadastro_corporativo.sql"))).rejects.toThrow("reversão destrutiva recusada");
    await db.exec("rollback to savepoint reversao_ocupada");
    expect(await lista(dono)).toEqual([a]);
  });
  it("nega gerência, vendedor, técnico e outra rede no cadastro/consulta fora do escopo",async()=>{
    const dono=await naLoja(ids.dono,ids.lojaB);
    const gerente=await naLoja(ids.gerenteB,ids.lojaB);
    const vendedor=await naLoja(ids.vendedorA,ids.lojaA);
    const tecnico=await naLoja(ids.tecnico,ids.assistencia);
    const admin=await naLoja(ids.administrador,ids.lojaA);
    const outro=await naLoja(ids.donoOutraOrg,ids.lojaOutraOrg);
    const outraLoja=await naLoja(ids.dono,ids.lojaA);
    const a=await ficha(dono,[...args.slice(0,5),ids.lojaB]);
    expect(await lista(gerente)).toEqual([a]);
    expect(await lista(outro)).toEqual([]);
    expect(await lista(outraLoja)).toEqual([]);
    expect(await recusa(outraLoja,rpc,args)).toBe("OR004");
    for(const s of [gerente,vendedor,tecnico,admin,null]) expect(await recusa(s,rpc,args)).toBe("42501");
    for(const s of [vendedor,tecnico,admin,null]) expect(await recusa(s,"select public.mdm_listar_ativos()")).toBe("42501");
    expect((await ler(outro,"select id,patrimonio from public.mdm_ativos")).rows).toEqual([]);
    expect((await ler(outraLoja,"select id,patrimonio from public.mdm_ativos")).rows).toEqual([]);
    expect(await recusa(dono,"update public.mdm_ativos set situacao='inscrito'")).toBe("42501");
    expect(await recusa(gerente,"select termo_referencia from public.mdm_ativos")).toBe("42501");
    expect(await recusa(dono,"delete from public.mdm_ativos")).toBe("42501");
  });
  it("recusa cadastro sem declaração de uso corporativo, referência e dados válidos",async()=>{
    const dono=await naLoja(ids.dono,ids.lojaA);
    for(const p of [
      ["ORA-TESTE-001","android","TERMO-TESTE-001",false,"chave-teste-001",ids.lojaA],
      ["ORA-TESTE-001","android","",true,"chave-teste-001",ids.lojaA],
      ["ORA-TESTE-001","outro","TERMO-TESTE-001",true,"chave-teste-001",ids.lojaA],
      ["ORA-TESTE-001","android","TERMO-TESTE-001",true,"",ids.lojaA],
      ["---","android","TERMO-TESTE-001",true,"chave-teste-001",ids.lojaA],
    ]) expect(await recusa(dono,rpc,p)).toBe("22023");
    expect(await lista(dono)).toEqual([]);
    expect(await ficha(dono,["12345","android","TERMO-TESTE-001",true,"chave-teste-001",ids.lojaA])).toMatchObject({patrimonio:"12345"});
  });
  it("reversão da trava restaura o contrato anterior e preserva ativo e ACL",async()=>{
    const dono=await naLoja(ids.dono,ids.lojaA);
    const ativo=await ficha(dono);
    const assinatura="public.mdm_registrar_ativo(text,text,text,boolean,text,uuid)";
    const def=()=>db.query<{v:string}>("select pg_get_functiondef($1::regprocedure) v",[assinatura]);
    expect((await def()).rows[0]?.v).toContain("for share of cs,u");
    await db.exec(reversao("20261230061000_mdm_turno_travado.sql"));
    expect((await def()).rows[0]?.v).not.toContain("for share of cs,u");
    expect(await lista(dono)).toEqual([ativo]);
    expect(await ficha(dono)).toEqual(ativo);
    const gerente=await naLoja(ids.gerenteB,ids.lojaB);
    expect(await recusa(gerente,rpc,args)).toBe("42501");
    expect(await recusa(null,rpc,args)).toBe("42501");
  });
  it("formulário A antigo no mesmo turno agora em B recusa sem criar registro ou audit",async()=>{
    const dono=await naLoja(ids.dono,ids.lojaA);
    await ler(dono,"select public.selecionar_unidade($1) as v",[ids.lojaB]);
    expect(await recusa(dono,rpc,args)).toBe("42501");
    expect(await recusa(dono,rpc,[...args.slice(0,5),null])).toBe("42501");
    expect(await lista(dono)).toEqual([]);
    expect((await db.query<{n:number}>("select count(*)::int n from public.mdm_ativos")).rows[0]?.n).toBe(0);
    expect((await db.query<{n:number}>("select count(*)::int n from public.auditoria where acao='mdm.ativo_registrado'")).rows[0]?.n).toBe(0);
  });
});
