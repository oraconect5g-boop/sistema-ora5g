// Banco descartável; pares e códigos fictícios, só cifra arbitrária. Nenhuma transferência ou estoque.
import { randomUUID } from "node:crypto";
import type { PGlite } from "@electric-sql/pglite";
import { afterAll, afterEach, beforeAll, beforeEach, expect,it } from "vitest";
import { comoUsuario, criarBanco, type Sessao, reversao } from "./banco-de-teste";
import { ids,montarCenario } from "./cenario";
let db:PGlite;
beforeAll(async()=>{db=await criarBanco();await montarCenario(db);});
beforeEach(async()=>{await db.exec("begin");});
afterEach(async()=>{await db.exec("rollback");});
afterAll(async()=>{await db.close();});
const criar={chave:"a".repeat(64),receber:"b".repeat(64),rascunho:"c".repeat(64),origem:ids.lojaA,destino:ids.lojaB};
const receber={chave:criar.receber,rascunho:criar.rascunho};
const cifra="1".repeat(24)+"."+"2".repeat(40);
const enviar={chave:criar.chave,cifra};
async function entrar(usuario=ids.dono,loja=ids.lojaA):Promise<Sessao>{
  const s={usuario,sessao:randomUUID()};
  await comoUsuario(db,s,()=>db.query("select public.selecionar_unidade($1)",[loja]));
  return s;
}
async function chamar(s:Sessao|null,acao:string,dados:unknown){
  return comoUsuario(db,s,async()=>{
    await db.exec("savepoint chamada");
    try{
      const r=await db.query<{v:unknown}>("select public.transferencia_leitura($1,$2::jsonb) as v",[acao,JSON.stringify(dados)]);
      await db.exec("release savepoint chamada"); return r.rows[0]?.v;
    }catch(e){await db.exec("rollback to savepoint chamada");await db.exec("release savepoint chamada");return (e as {code:string}).code;}
  },{criarSessao:false});
}
const qtd=()=>db.query<{n:number}>("select count(*)::int as n from privado.transferencia_leitura_temporaria").then(r=>r.rows[0]?.n);
it("duas sessões da mesma pessoa/loja: envio idempotente, leitura única, sem fatos comerciais",async()=>{
  const desktop=await entrar(),celular=await entrar();
  expect(await chamar(desktop,"criar",criar)).toEqual({estado:"aguardando"});
  expect(await chamar(desktop,"ler",receber)).toEqual({estado:"aguardando"});
  expect(await chamar(celular,"enviar",enviar)).toEqual({estado:"enviada"});
  expect(await chamar(desktop,"estado",receber)).toEqual({estado:"pronta"});
  expect(await chamar(celular,"enviar",enviar)).toEqual({estado:"enviada"});
  expect(await chamar(celular,"enviar",{...enviar,cifra:cifra+"00"})).toBe("42501");
  const linha=(await db.query<{enviar_hash:string;receber_hash:string;cifra:string}>("select encode(enviar_hash,'hex') as enviar_hash, encode(receber_hash,'hex') as receber_hash,cifra from privado.transferencia_leitura_temporaria")).rows[0]!;
  expect(linha.cifra).toBe(cifra);
  expect(linha.enviar_hash).not.toBe(criar.chave);expect(linha.receber_hash).not.toBe(criar.receber);
  expect(await chamar(desktop,"ler",receber)).toEqual({estado:"recebida",cifra});
  expect(await chamar(desktop,"ler",receber)).toBe("42501");
  expect(await chamar(celular,"enviar",enviar)).toBe("42501");
  expect(await qtd()).toBe(0);
  for(const tab of ["transferencias","transferencia_remessas","estoque_movimentos"])expect((await db.query<{n:number}>(`select count(*)::int as n from public.${tab}`)).rows[0]?.n).toBe(0);
});
it("recusa anônimo, outra pessoa, outra loja/rede, mesma sessão emissora, outro rascunho e token trocado",async()=>{
  const desktop=await entrar(),celular=await entrar(),outraPessoa=await entrar(ids.administrador),outraLoja=await entrar(ids.dono,ids.lojaB),outraRede=await entrar(ids.donoOutraOrg,ids.lojaOutraOrg);
  expect(await chamar(desktop,"criar",criar)).toEqual({estado:"aguardando"});
  for(const s of [null,outraPessoa,outraLoja,outraRede,desktop])expect(await chamar(s,"enviar",enviar)).toBe("42501");
  expect(await chamar(celular,"ler",receber)).toBe("42501");
  expect(await chamar(desktop,"ler",{...receber,rascunho:"e".repeat(64)})).toBe("42501");
  expect(await chamar(celular,"enviar",{chave:criar.receber,cifra})).toBe("42501");
  expect(await chamar(desktop,"ler",{...receber,chave:criar.chave})).toBe("42501");
  expect(await chamar(desktop,"criar",{...criar,destino:ids.lojaOutraOrg})).toBe("42501");
  expect(await chamar(celular,"enviar",enviar)).toEqual({estado:"enviada"});
  expect(await chamar(desktop,"ler",receber)).toEqual({estado:"recebida",cifra});
});
it("expiração, revogação, substituição e mudança ou revogação de sessão descartam cifra",async()=>{
  const desktop=await entrar(),celular=await entrar();
  await chamar(desktop,"criar",criar);await chamar(celular,"enviar",enviar);
  await db.exec("update privado.transferencia_leitura_temporaria set expira_em=clock_timestamp()-interval '1 second'");
  expect(await chamar(desktop,"ler",receber)).toEqual({estado:"encerrada"});expect(await qtd()).toBe(0);
  await chamar(desktop,"criar",criar);await chamar(celular,"enviar",enviar);
  expect(await chamar(desktop,"revogar",receber)).toEqual({estado:"encerrada"});expect(await qtd()).toBe(0);
  await chamar(desktop,"criar",criar);
  expect(await chamar(desktop,"criar",{...criar,chave:"d".repeat(64),receber:"e".repeat(64)})).toEqual({estado:"aguardando"});
  expect(await chamar(celular,"enviar",enviar)).toBe("42501");
  await chamar(desktop,"criar",criar);await chamar(celular,"enviar",enviar);
  await db.query("update public.contexto_sessao set trocado_em=trocado_em+interval '1 second' where sessao_id=$1",[desktop.sessao]);
  expect(await chamar(celular,"enviar",enviar)).toEqual({estado:"encerrada"});expect(await qtd()).toBe(0);
  await chamar(desktop,"criar",criar);await chamar(celular,"enviar",enviar);
  await db.query("update public.contexto_sessao set trocado_em=trocado_em+interval '1 second' where sessao_id=$1",[celular.sessao]);
  expect(await chamar(desktop,"ler",receber)).toEqual({estado:"encerrada"});expect(await qtd()).toBe(0);
  await chamar(desktop,"criar",criar);
  await db.query("delete from auth.sessions where id=$1",[desktop.sessao]);
  expect(await chamar(celular,"enviar",enviar)).toEqual({estado:"encerrada"});expect(await qtd()).toBe(0);
});
it("cifra malformada rejeitada, tabelas privadas sem grants, reversão elimina somente o envelope",async()=>{
  const desktop=await entrar(),celular=await entrar();
  await chamar(desktop,"criar",criar);
  expect(await chamar(celular,"enviar",{...enviar,cifra:"123456789012345"})).toBe("22023");
  expect(await chamar(desktop,"ler",receber)).toEqual({estado:"aguardando"});
  expect((await db.query<{s:boolean}>("select has_table_privilege('authenticated','privado.transferencia_leitura_temporaria','select') as s")).rows[0]?.s).toBe(false);
  expect((await db.query<{e:boolean}>("select has_function_privilege('service_role','public.transferencia_leitura(text,jsonb)','execute') as e")).rows[0]?.e).toBe(false);
  await db.exec(reversao("20261229173000_transferencia_leitura_temporaria.sql"));
  expect((await db.query<{t:string|null}>("select to_regclass('privado.transferencia_leitura_temporaria')::text as t")).rows[0]?.t).toBeNull();
});
