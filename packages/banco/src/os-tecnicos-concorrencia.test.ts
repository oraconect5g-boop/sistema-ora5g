// ORA-OS-003. Migração de uma OS já orçada e dois encaminhamentos concorrentes em PostgreSQL 17 descartável.
import { randomUUID } from "node:crypto";
import type pg from "pg";
import { afterAll, afterEach, beforeAll, expect, it } from "vitest";

import { amrDaSenha, cpf, migrations } from "./banco-de-teste";
import { ids, montarCenario } from "./cenario";
import { executor, iniciarPostgresReal, type PostgresReal } from "./postgres-real";

const versao = "20261220121000_responsavel_individual_da_os.sql";
const encaminhar = "select public.os_encaminhar($1,$2,$3,null) as v";
const atribuir = "select public.os_atribuir_tecnico($1,$2) as v";
const custodia = "select public.os_custodia($1,$2,$3,null) as v";
type Sessao = { usuario: string; sessao: string };
let servidor: PostgresReal;
let admin: pg.Client, c1: pg.Client, c2: pg.Client;
let loja: Sessao, dono: Sessao, gerente: Sessao, tecnicoA: Sessao, tecnicoB: Sessao;
let clienteId: string, antiga: string, semDono: string, propostaAntiga: string;
let assinadaNoLegado: string, emNomeNoLegado: string, propostaEmNome: string;

async function entrar(c: pg.Client, s: Sessao) {
  await c.query("begin");
  await c.query("select set_config('request.jwt.claims',$1,true)", [
    JSON.stringify({ sub: s.usuario, session_id: s.sessao, role: "authenticated", amr: amrDaSenha() }),
  ]);
  await c.query("set local role authenticated");
}

async function pela<T>(s: Sessao, sql: string, args: unknown[] = []): Promise<T> {
  await entrar(admin, s);
  try {
    const r = await admin.query<{ v: T }>(sql, args);
    await admin.query("commit");
    return r.rows[0]!.v;
  } catch (e) {
    await admin.query("rollback");
    throw e;
  }
}

async function naUnidade(usuario: string, unidade: string): Promise<Sessao> {
  const s = { usuario, sessao: randomUUID() };
  await admin.query("insert into auth.sessions(id,user_id) values ($1,$2)", [s.sessao,usuario]);
  expect(await pela(s, "select public.selecionar_unidade($1) as v", [unidade])).toBe(true);
  return s;
}

async function abrirOrdem() {
  return (await pela<{ id: string }>(loja,
    "select public.os_abrir($1::jsonb || jsonb_build_object('prazo',current_date + 5),$2) as v",
    [JSON.stringify({ cliente: clienteId, aparelho:"Aparelho fictício", serie:randomUUID(), defeito:"Visor apagado", estado:"Sem riscos" }), randomUUID()])).id;
}

beforeAll(async () => {
  servidor = await iniciarPostgresReal({ antesDe: versao });
  admin = await servidor.conectar();
  c1 = await servidor.conectar();
  c2 = await servidor.conectar();
  await montarCenario(executor(admin));
  loja = await naUnidade(ids.vendedorAB, ids.lojaB);
  gerente = await naUnidade(ids.gerenteB, ids.lojaB);
  dono = await naUnidade(ids.dono, ids.lojaB);
  tecnicoA = await naUnidade(ids.tecnico, ids.assistencia);
  const cliente = {tipo:"pessoa_fisica", nome:"Cliente fictício da oficina", documento:cpf("172841039"), telefone:"41987650001"};
  clienteId = (await pela<{id: string}>(loja, "select public.cliente_salvar(null,$1::jsonb,null,$2) as v", [JSON.stringify(cliente),randomUUID()])).id;
  antiga = await abrirOrdem();
  semDono = await abrirOrdem();
  for (const id of [antiga,semDono]) await pela(loja,custodia,[id,"enviar_ao_tecnico",ids.assistencia]);
  await pela(tecnicoA,custodia,[antiga,"tecnico_recebeu",null]);
  const orcamento = {diagnostico:"Visor de teste",mao_de_obra:2500,pecas:[],prazo_dias:3};
  propostaAntiga = (await pela<{id:string}>(tecnicoA,"select public.os_orcar($1,$2::jsonb,$3) as v",[antiga,JSON.stringify(orcamento),randomUUID()])).id;
  // Estas duas aprovações são registradas pelas RPCs antigas, quando ainda não existia
  // tecnico_responsavel_id. A gerência só identifica o técnico da primeira OS depois da migração.
  assinadaNoLegado = await abrirOrdem();
  emNomeNoLegado = await abrirOrdem();
  for (const [id, autor] of [[assinadaNoLegado, tecnicoA], [emNomeNoLegado, gerente]] as const) {
    await pela(loja, custodia, [id, "enviar_ao_tecnico", ids.assistencia]);
    await pela(tecnicoA, custodia, [id, "tecnico_recebeu", null]);
    const proposta = await pela<{ id: string }>(autor, "select public.os_orcar($1,$2::jsonb,$3) as v",
      [id, JSON.stringify({ ...orcamento, observacao: "Confirmação por ligação" }), randomUUID()]);
    await pela(loja, "select public.os_responder_orcamento($1,'aprovado','loja',null) as v", [proposta.id]);
    if (id === emNomeNoLegado) propostaEmNome = proposta.id;
  }
  await admin.query("insert into public.vinculos(usuario_id,organizacao_id,papel,escopo,unidade_id,inicio) values ($1,$2,'tecnico','unidade',$3,now()-interval '1 day')",
    [ids.semVinculo,ids.organizacao,ids.assistencia]);
  tecnicoB = await naUnidade(ids.semVinculo, ids.assistencia);
  const restantes = migrations().filter(m => m.nome >= versao);
  expect(restantes[0]?.nome).toBe(versao);
  for (const m of restantes) {
    await admin.query(m.sql);
    if (m.nome === versao) {
      expect(await pela(gerente, atribuir, [assinadaNoLegado, tecnicoA.usuario])).toBe(true);
    }
  }
}, 120_000);

afterEach(async () => {
  for (const c of [c1,c2]) await c?.query("rollback");
});
afterAll(async () => {
  for (const c of [c1,c2,admin]) await c?.end();
  await servidor?.parar();
});

it("mantém a proposta antiga com a loja e deixa à gerência a atribuição individual da OS", async () => {
  const fila = "select count(*)::int as v from public.ordens_servico where id=$1";
  const historico = "select count(*)::int as v from public.os_orcamentos where id=$1";
  expect((await admin.query("select tecnico_responsavel_id from public.ordens_servico where id=$1", [antiga])).rows)
    .toEqual([{tecnico_responsavel_id:null}]);
  expect(await pela(loja,historico,[propostaAntiga])).toBe(1);
  expect(await pela(tecnicoA,fila,[antiga])).toBe(0);
  expect(await pela(tecnicoB,fila,[antiga])).toBe(0);
  expect(await pela(gerente,atribuir,[antiga,tecnicoB.usuario])).toBe(true);
  expect(await pela(tecnicoB,fila,[antiga])).toBe(1);
  expect(await pela(tecnicoB,historico,[propostaAntiga])).toBe(0);
  expect(await pela(loja,historico,[propostaAntiga])).toBe(1);
  expect((await admin.query(
    "select registrado_por,diagnostico,mao_de_obra_centavos::int as valor from public.os_orcamentos where id=$1", [propostaAntiga])).rows)
    .toEqual([{registrado_por:tecnicoA.usuario,diagnostico:"Visor de teste",valor:2500}]);
});

it("reconhece a autoria individual demonstrada no legado e conserva a aprovação sem autoria com a loja", async () => {
  const escopo = "select orcamento_do_responsavel as v from public.ordens_servico where id=$1";
  expect(await pela(tecnicoA, escopo, [assinadaNoLegado])).toBe(true);
  expect(await pela(gerente, escopo, [emNomeNoLegado])).toBe(false);
  await expect(pela(gerente, "select public.os_concluir_servico($1,'Confirmação do serviço') as v", [emNomeNoLegado]))
    .rejects.toMatchObject({ code: "22023" });
  expect(await pela(gerente, atribuir, [emNomeNoLegado, tecnicoA.usuario])).toBe(true);
  expect(await pela(tecnicoA, escopo, [emNomeNoLegado])).toBe(false);
  expect(await pela(tecnicoA, "select count(*)::int as v from public.os_orcamentos where id=$1", [propostaEmNome])).toBe(0);
  expect(await pela(loja, "select situacao as v from public.os_orcamentos where id=$1", [propostaEmNome])).toBe("aprovado");
});

async function disputar(sql: string, primeiro: unknown[], segundo: unknown[]) {
  const aPid = (await c1.query<{ pid: number }>("select pg_backend_pid() as pid")).rows[0]!.pid;
  const bPid = (await c2.query<{ pid: number }>("select pg_backend_pid() as pid")).rows[0]!.pid;
  await entrar(c1, gerente);
  await entrar(c2, dono);
  expect((await c1.query(sql, primeiro)).rows[0]?.v).toBe(true);
  const segunda = c2.query(sql, segundo).then(r => r.rows[0]?.v, (e: {code: string}) => e.code);
  try {
    await expect.poll(async () => (await admin.query<{ bloqueada: boolean }>(
      "select $1::int = any(pg_blocking_pids($2)) as bloqueada", [aPid,bPid])).rows[0]?.bloqueada, {timeout:5000}).toBe(true);
  } finally {
    await c1.query("commit");
  }
  return segunda;
}

it("dois envios simultâneos preservam o primeiro destino e geram um único evento", async () => {
  const id = await abrirOrdem();
  expect(await disputar(encaminhar, [id,ids.assistencia,tecnicoA.usuario], [id,ids.assistencia,tecnicoB.usuario])).toBe("22023");
  expect((await admin.query("select tecnico_responsavel_id, local from public.ordens_servico where id=$1", [id])).rows)
    .toEqual([{tecnico_responsavel_id:tecnicoA.usuario,local:"a_caminho_do_tecnico"}]);
  expect((await admin.query("select usuario_id from public.os_eventos where os_id=$1 and tipo='enviada_ao_tecnico'", [id])).rows)
    .toEqual([{usuario_id:gerente.usuario}]);
});

it("duas atribuições simultâneas de uma OS antiga preservam o responsável e registram uma mudança auditável", async () => {
  expect(await disputar(atribuir,[semDono,tecnicoA.usuario],[semDono,tecnicoB.usuario])).toBe("22023");
  expect((await admin.query("select tecnico_responsavel_id from public.ordens_servico where id=$1", [semDono])).rows)
    .toEqual([{tecnico_responsavel_id:tecnicoA.usuario}]);
  expect((await admin.query(`select usuario_id, unidade_id, motivo from public.auditoria
    where acao='ordens_servico.alterado' and alvo_id=$1 and antes->>'tecnico_responsavel_id' is null
      and depois->>'tecnico_responsavel_id'=$2`, [semDono,tecnicoA.usuario])).rows)
    .toEqual([{usuario_id:gerente.usuario,unidade_id:ids.lojaB,motivo:expect.any(String)}]);
});

it("J13 minuta A aguarda a trava da OS e recusa após B substituir o orçamento", async () => {
  const id=await abrirOrdem();
  await pela(gerente,encaminhar,[id,ids.assistencia,tecnicoA.usuario]);
  await pela(tecnicoA,custodia,[id,"tecnico_recebeu",null]);
  const orcar="select public.os_orcar($1,$2::jsonb,$3) as v";
  const a=await pela<{id:string;numero:number}>(tecnicoA,orcar,[id,JSON.stringify({diagnostico:"Avaliação A",mao_de_obra:2500,pecas:[],prazo_dias:3}),randomUUID()]);
  const p1=(await c1.query<{pid:number}>("select pg_backend_pid() as pid")).rows[0]!.pid;
  const p2=(await c2.query<{pid:number}>("select pg_backend_pid() as pid")).rows[0]!.pid;
  await entrar(c1,tecnicoA);
  const b=(await c1.query<{v:{id:string;numero:number}}>(orcar,[id,JSON.stringify({diagnostico:"Avaliação B",mao_de_obra:3500,pecas:[],prazo_dias:3}),randomUUID()])).rows[0]!.v;
  await entrar(c2,loja);
  const minuta="select public.os_minuta_whatsapp($1,'orcamento',$3,$2) as v";
  const tentativa=c2.query(minuta,[id,a.id,ids.lojaB]).then(r=>({v:r.rows[0]?.v}), (e:{code:string})=>({codigo:e.code}));
  try {
    await expect.poll(async()=>(await admin.query<{bloqueada:boolean}>("select $1::int=any(pg_blocking_pids($2)) as bloqueada",[p1,p2])).rows[0]?.bloqueada,{timeout:5000}).toBe(true);
  } finally {
    await c1.query("commit");
  }
  expect(await tentativa).toEqual({codigo:"22023"});
  await c2.query("rollback");
  expect((await admin.query("select count(*)::int n from public.os_eventos where os_id=$1 and tipo='aviso_whatsapp'",[id])).rows).toEqual([{n:0}]);
  expect(await pela(loja,minuta,[id,b.id,ids.lojaB])).toMatchObject({orcamento:{numero:b.numero,diagnostico:"Avaliação B",total_centavos:3500},os:{servico:"aguardando_cliente"}});
  expect((await admin.query("select observacao from public.os_eventos where os_id=$1 and tipo='aviso_whatsapp'",[id])).rows).toEqual([{observacao:`Orçamento nº ${b.numero}`}]);
});

it("J13 troca de loja do turno serializa nos dois sentidos e recusa botão anterior", async()=>{
  const id=await abrirOrdem();
  const sessao=await naUnidade(ids.dono,ids.lojaB);
  const pid1=(await c1.query<{pid:number}>("select pg_backend_pid() as pid")).rows[0]!.pid;
  const pid2=(await c2.query<{pid:number}>("select pg_backend_pid() as pid")).rows[0]!.pid;
  const minuta="select public.os_minuta_whatsapp($1,'comprovante',$2) as v";
  const troca="select public.selecionar_unidade($1) as v";
  const espera=async(a:number,b:number)=>expect.poll(async()=>(await admin.query<{bloqueada:boolean}>("select $1::int=any(pg_blocking_pids($2)) as bloqueada",[a,b])).rows[0]?.bloqueada,{timeout:5000}).toBe(true);
  await entrar(c1,sessao);
  expect((await c1.query(troca,[ids.lojaA])).rows[0]?.v).toBe(true);
  await entrar(c2,sessao);
  const velha=c2.query(minuta,[id,ids.lojaB]).then(r=>({v:r.rows[0]?.v}),(e:{code:string})=>({codigo:e.code}));
  try { await espera(pid1,pid2); } finally { await c1.query("commit"); }
  expect(await velha).toEqual({codigo:"P0002"});
  await c2.query("rollback");
  expect((await admin.query("select count(*)::int n from public.os_eventos where os_id=$1 and tipo='aviso_whatsapp'",[id])).rows).toEqual([{n:0}]);
  expect(await pela(sessao,troca,[ids.lojaB])).toBe(true);
  await entrar(c1,sessao);
  expect((await c1.query(minuta,[id,ids.lojaB])).rows[0]?.v).toMatchObject({telefone:"41987650001"});
  await entrar(c2,sessao);
  const mudar=c2.query(troca,[ids.lojaA]);
  try { await espera(pid1,pid2); } finally { await c1.query("commit"); }
  expect((await mudar).rows[0]?.v).toBe(true);
  await c2.query("commit");
  await expect(pela(sessao,minuta,[id,ids.lojaB])).rejects.toMatchObject({code:"P0002"});
  await expect(pela({usuario:sessao.usuario,sessao:randomUUID()},minuta,[id,ids.lojaB])).rejects.toMatchObject({code:"P0002"});
  expect((await admin.query("select count(*)::int n from public.auditoria where alvo_id=$1 and acao='os.contato_whatsapp'",[id])).rows).toEqual([{n:1}]);
});
