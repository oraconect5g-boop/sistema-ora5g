// Banco descartável; pares e códigos fictícios, só cifra arbitrária. Nenhuma transferência ou estoque.
import { randomUUID } from "node:crypto";
import type { PGlite } from "@electric-sql/pglite";
import { afterAll, afterEach, beforeAll, beforeEach, expect,it } from "vitest";
import { comoUsuario, criarBanco, type Sessao, reversao, migrations } from "./banco-de-teste";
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

it("job exclusivo coleta envelopes expirados sem novo pareamento, preserva vigentes e outros jobs na reversão",async()=>{
  const nome="ora5g-expirar-leituras-transferencia";
  const jobs=async()=>(await db.query("select jobname,schedule,command,username,database,active from cron.job order by jobname")).rows;
  const antes=await jobs();
  const job=(await db.query<{schedule:string;command:string;dono:boolean;banco:boolean;active:boolean}>(
    "select schedule,command,username=current_user as dono,database=current_database() as banco,active from cron.job where jobname=$1",[nome])).rows;
  expect(job).toEqual([{schedule:"* * * * *",command:"select privado.rodar_rotina('expirar_leituras_transferencia')",dono:true,banco:true,active:true}]);
  await db.exec("savepoint antes_do_uso");
  const d1=await entrar(),d2=await entrar(),celular=await entrar();
  await chamar(d1,"criar",criar);await chamar(celular,"enviar",enviar);
  await chamar(d2,"criar",{...criar,chave:"d".repeat(64),receber:"e".repeat(64)});
  await db.query("update privado.transferencia_leitura_temporaria set expira_em=clock_timestamp()-interval '1 second' where sessao_id=$1",[d1.sessao]);
  expect(await qtd()).toBe(2);
  expect((await db.query<{r:string}>("select privado.rodar_rotina('expirar_leituras_transferencia') as r")).rows[0]?.r).toBe("ok");
  expect((await db.query("select situacao,quantidade,erro from privado.rotinas_execucoes where rotina='expirar_leituras_transferencia'")).rows).toEqual([{situacao:"ok",quantidade:1,erro:null}]);
  expect(await qtd()).toBe(1);
  expect((await db.query<{sessao_id:string}>("select sessao_id from privado.transferencia_leitura_temporaria")).rows).toEqual([{sessao_id:d2.sessao}]);
  expect(await jobs()).toEqual(antes);
  for(const papel of ["anon","authenticated","service_role"]){
    expect((await db.query<{e:boolean}>("select has_function_privilege($1,'privado.expirar_leituras_transferencia()','execute') as e",[papel])).rows[0]?.e).toBe(false);
  }
  // Histórico da rotina impede reversão: não perde job, registros nem catálogo.
  await db.exec("savepoint reversao_com_uso");
  await expect(db.exec(reversao("20261229173000_transferencia_leitura_temporaria.sql"))).rejects.toThrow(/Expurgo tem histórico/);
  await db.exec("rollback to savepoint reversao_com_uso");
  expect(await jobs()).toEqual(antes);
  expect((await db.query("select situacao,quantidade,erro from privado.rotinas_execucoes where rotina='expirar_leituras_transferencia'")).rows).toEqual([{situacao:"ok",quantidade:1,erro:null}]);
  await db.exec("rollback to savepoint antes_do_uso");
  // Mesmo sem registro interno, histórico próprio do agendador impede a reversão.
  await db.query("insert into cron.job_run_details(jobid,status,start_time,end_time) select jobid,'succeeded',now(),now() from cron.job where jobname<>$1",[nome]);
  const outrosHistoricos=(await db.query("select jobid::text as id from cron.job_run_details order by jobid")).rows;
  await db.exec("savepoint antes_cron");
  await db.query("insert into cron.job_run_details(jobid,status,start_time,end_time) select jobid,'failed',now(),now() from cron.job where jobname=$1",[nome]);
  await db.exec("savepoint reversao_com_cron");
  await expect(db.exec(reversao("20261229173000_transferencia_leitura_temporaria.sql"))).rejects.toThrow(/Expurgo tem histórico/);
  await db.exec("rollback to savepoint reversao_com_cron");
  expect(await jobs()).toEqual(antes);
  expect((await db.query("select status from cron.job_run_details d join cron.job j on j.jobid=d.jobid where j.jobname=$1",[nome])).rows).toEqual([{status:"failed"}]);
  await db.exec("rollback to savepoint antes_cron");
  // Fixture sem uso: restaura somente o job/catálogo que criamos e deixa os outros históricos.
  await db.exec(reversao("20261229173000_transferencia_leitura_temporaria.sql"));
  expect(await jobs()).toEqual(antes.filter(j=>(j as {jobname:string}).jobname!==nome));
  expect((await db.query("select jobid::text as id from cron.job_run_details order by jobid")).rows).toEqual(outrosHistoricos);
  expect((await db.query("select nome from privado.rotinas where nome='expirar_leituras_transferencia'")).rows).toEqual([]);
  expect((await db.query("select rotina from privado.rotinas_execucoes where rotina='expirar_leituras_transferencia'")).rows).toEqual([]);
  expect((await db.query<{f:string|null}>("select to_regprocedure('privado.expirar_leituras_transferencia()')::text as f")).rows[0]?.f).toBeNull();
});

it("sem interface do cron ou nome ocupado a migration falha fechada sem alterar outros jobs",async()=>{
  const nome="20261229173000_transferencia_leitura_temporaria.sql";
  const sql=migrations().find(x=>x.nome===nome)!.sql;
  await db.exec(reversao(nome));
  const jobs=async()=>(await db.query("select jobname,schedule,command,username,database,active from cron.job order by jobname")).rows;
  const antes=await jobs();
  await db.exec("savepoint semcron");
  await db.exec("alter function cron.schedule(text,text,text) rename to schedule_indisponivel");
  await expect(db.exec(sql)).rejects.toThrow(/Agendador de expurgo indisponível/);
  await db.exec("rollback to savepoint semcron");
  expect(await jobs()).toEqual(antes);
  expect((await db.query<{t:string|null}>("select to_regclass('privado.transferencia_leitura_temporaria')::text as t")).rows[0]?.t).toBeNull();
  await db.exec("select cron.schedule('ora5g-expirar-leituras-transferencia','* * * * *','select 1')");
  const comConflito=await jobs();
  await db.exec("savepoint conflito");
  await expect(db.exec(sql)).rejects.toThrow(/Nome de job do expurgo já ocupado/);
  await db.exec("rollback to savepoint conflito");
  expect(await jobs()).toEqual(comConflito);
});
it("reversão recusa job próprio com comando divergente, sem remover nem tocar função",async()=>{
  await db.exec("update cron.job set command='select 1' where jobname='ora5g-expirar-leituras-transferencia'");
  await db.exec("savepoint reversao_drift");
  await expect(db.exec(reversao("20261229173000_transferencia_leitura_temporaria.sql"))).rejects.toThrow(/Comando do job de expurgo mudou/);
  await db.exec("rollback to savepoint reversao_drift");
  expect((await db.query<{command:string}>("select command from cron.job where jobname='ora5g-expirar-leituras-transferencia'")).rows).toEqual([{command:"select 1"}]);
  expect((await db.query<{f:string|null}>("select to_regprocedure('privado.expirar_leituras_transferencia()')::text as f")).rows[0]?.f).not.toBeNull();
});

it("expurgo monitorado: falha reverte delete e saúde só exibe estado/código, depois retoma",async()=>{
  const d=await entrar();
  await chamar(d,"criar",criar);
  await db.exec("update privado.transferencia_leitura_temporaria set expira_em=clock_timestamp()-interval '1 second'");
  await db.exec("savepoint quebrar");
  await db.exec(`create or replace function privado.expirar_leituras_transferencia() returns bigint
    language plpgsql volatile security invoker set search_path='' as $$
    begin delete from privado.transferencia_leitura_temporaria where expira_em<=clock_timestamp();
    raise exception 'conteúdo interno fictício' using errcode='57014'; end $$`);
  expect((await db.query<{r:string}>("select privado.rodar_rotina('expirar_leituras_transferencia') as r")).rows[0]?.r).toBe("falha");
  expect(await qtd()).toBe(1);
  const status=await comoUsuario(db,d,async()=>(await db.query("select nome,situacao,erro from public.rotinas_situacao() where nome='expirar_leituras_transferencia'")).rows,{criarSessao:false});
  expect(status).toEqual([{nome:"expirar_leituras_transferencia",situacao:"com_falha",erro:"57014"}]);
  await db.exec("rollback to savepoint quebrar");
  expect((await db.query<{r:string}>("select privado.rodar_rotina('expirar_leituras_transferencia') as r")).rows[0]?.r).toBe("ok");
  expect(await qtd()).toBe(0);
  expect(await comoUsuario(db,d,async()=>(await db.query("select nome,situacao,erro from public.rotinas_situacao() where nome='expirar_leituras_transferencia'")).rows,{criarSessao:false})).toEqual([{nome:"expirar_leituras_transferencia",situacao:"em_dia",erro:null}]);
});
