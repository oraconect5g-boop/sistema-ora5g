// PostgreSQL 17 descartável: dois vínculos de contas fictícias, sem provedor.
import type pg from "pg";
import { afterAll, beforeAll, expect, it } from "vitest";
import { ids, montarCenario } from "./cenario";
import { executor, iniciarPostgresReal, type PostgresReal } from "./postgres-real";

let servidor: PostgresReal, admin: pg.Client, a: pg.Client, b: pg.Client;
let apid: number, bpid: number, numero = 0;
const rpc = "select public.marketplace_worker_autorizacao_concluir($1, $2::jsonb, null) as v";
const cifrado = (n: number) => `v1.${"A".repeat(15)}${n % 10}.${"B".repeat(22)}.${"C".repeat(20 + n)}`;
const payload = (externa: string, n: number) => ({
  conta_externa: externa, nome: "Conta fictícia " + n, cifra_da_loja: null, acesso_cifrado: cifrado(n), renovacao_cifrado: cifrado(n + 1),
  acesso_vence_em: "2027-01-01T00:00:00Z", renovacao_vence_em: null,
});
const vincular = (c: pg.Client, id: string, contas: ReturnType<typeof payload>[]) =>
  c.query(rpc, [id, JSON.stringify(contas)]).then(r => r.rows[0]?.v);
const solicitar = async (org: string, dono: string) => {
  const r = await admin.query(`insert into privado.marketplace_autorizacoes
    (organizacao_id, canal, impressao_do_estado, criada_por, expira_em, recebida_em, situacao, codigo, verificador)
    values ($1, 'tiktok_shop', $2, $3, now()+interval '15 minutes', now(), 'recebida', 'codigo-ficticio', repeat('v',64)) returning id`,
  [org, String(++numero).padStart(64, "0"), dono]);
  return r.rows[0]?.id as string;
};
const bloqueou = () => expect.poll(async () =>
  (await admin.query("select $1::int=any(pg_blocking_pids($2)) as v", [apid, bpid])).rows[0]?.v, { timeout: 5000 }).toBe(true);
const estado = (id: string) => admin.query("select situacao,motivo,codigo is null as codigo_limpo,verificador is null as verificador_limpo,conta_id from privado.marketplace_autorizacoes where id=$1", [id]).then(r => r.rows[0]);
const contas = (ext: string[]) => admin.query("select id,organizacao_id,conta_externa,acesso_cifrado,renovacao_cifrado,conectada_por,consultado_ate from privado.marketplace_contas where conta_externa=any($1::text[]) order by conta_externa", [ext]).then(r => r.rows);
const auditoria = (org: string, ext: string[]) => admin.query(`select alvo_id,organizacao_id,usuario_id from public.auditoria
  where organizacao_id=$1 and acao='marketplace_contas.conectada' and depois->>'conta_externa'=any($2::text[]) order by id`, [org, ext]).then(r => r.rows);

beforeAll(async () => {
  servidor = await iniciarPostgresReal(); admin = await servidor.conectar(); a = await servidor.conectar(); b = await servidor.conectar();
  await montarCenario(executor(admin));
  apid = Number((await a.query("select pg_backend_pid() as p")).rows[0]?.p);
  bpid = Number((await b.query("select pg_backend_pid() as p")).rows[0]?.p);
  await b.query("set role service_role");
}, 120000);
afterAll(async () => { for (const c of [a,b,admin]) await c?.end().catch(() => {}); await servidor?.parar(); });

it("o upsert protege a rede mesmo contra escritor que não usa lock; lote conflitante reverte tudo", async () => {
  const idB = await solicitar(ids.outraOrganizacao, ids.donoOutraOrg);
  expect(await estado(idB)).toMatchObject({situacao:"recebida",codigo_limpo:false,verificador_limpo:false});
  const primeiro = payload("conta-exclusiva-b", 3), disputada = payload("conta-disputada", 7);
  const titular = payload(disputada.conta_externa, 1);
  await a.query("begin");
  // Simula escritor anterior: a linha ainda está invisível ao precheck de B.
  const reg = await a.query(`insert into privado.marketplace_contas
    (organizacao_id,canal,conta_externa,acesso_cifrado,renovacao_cifrado,acesso_vence_em,conectada_por,consultado_ate)
    values ($1,'tiktok_shop',$2,$3,$4,$5,$6,now()) returning id,organizacao_id,conta_externa,acesso_cifrado,renovacao_cifrado,conectada_por,consultado_ate`,
  [ids.organizacao,titular.conta_externa,titular.acesso_cifrado,titular.renovacao_cifrado,titular.acesso_vence_em,ids.dono]);
  const rodada = vincular(b,idB,[primeiro,disputada]);
  const resultado = rodada.then(v => ({v}), erro => ({erro}));
  try { await bloqueou(); } finally { await a.query("commit"); }
  expect(await resultado).toEqual({v:{situacao:"falhou",repetido:false}});
  expect(await contas([primeiro.conta_externa,disputada.conta_externa])).toEqual(reg.rows);
  expect(await auditoria(ids.outraOrganizacao,[primeiro.conta_externa,disputada.conta_externa])).toEqual([]);
  expect(await estado(idB)).toEqual({situacao:"falhou",motivo:"conta_de_outra_rede",codigo_limpo:true,verificador_limpo:true,conta_id:null});
  expect(await vincular(b,idB,[primeiro,disputada])).toEqual({situacao:"falhou",repetido:true});
  expect(await estado(idB)).toMatchObject({codigo_limpo:true,verificador_limpo:true});
});

it("lotes em ordem inversa disputam apenas as mesmas contas; mesma rede preserva ordem, IDs e replay", async () => {
  const idA = await solicitar(ids.organizacao, ids.dono), idB = await solicitar(ids.organizacao, ids.dono);
  const x=payload("lote-z",1), y=payload("lote-a",2);
  await a.query("begin"); await a.query("set local role service_role");
  const ganhou=await vincular(a,idA,[x,y]);
  expect(ganhou).toMatchObject({situacao:"trocada",repetido:false,contas:[expect.any(String),expect.any(String)]});
  const resultado=vincular(b,idB,[y,x]).then(v=>({v}),erro=>({erro}));
  try { await bloqueou(); } finally { await a.query("commit"); }
  expect(await resultado).toEqual({v:{situacao:"trocada",repetido:false,contas:[ganhou.contas[1],ganhou.contas[0]]}});
  expect((await contas([x.conta_externa,y.conta_externa])).map(c=>c.id)).toEqual([ganhou.contas[1],ganhou.contas[0]]);
  expect((await estado(idB)).conta_id).toBe(ganhou.contas[1]);
  expect(await auditoria(ids.organizacao,[x.conta_externa,y.conta_externa])).toHaveLength(4);
  expect(await vincular(b,idB,[y,x])).toEqual({situacao:"trocada",repetido:true});
  expect(await auditoria(ids.organizacao,[x.conta_externa,y.conta_externa])).toHaveLength(4);
});

it("duas redes disputam por RPC sem afetar conta de outra chave nem auditar a rede perdedora", async () => {
  const idA=await solicitar(ids.organizacao,ids.dono), idB=await solicitar(ids.outraOrganizacao,ids.donoOutraOrg);
  expect(await estado(idB)).toMatchObject({situacao:"recebida",codigo_limpo:false,verificador_limpo:false});
  const independente=await solicitar(ids.outraOrganizacao,ids.donoOutraOrg);
  const x=payload("rede-x",1), y=payload("rede-y",2), livre=payload("outra-chave",3);
  await a.query("begin"); await a.query("set local role service_role");
  const ganhou=await vincular(a,idA,[x,y]);
  const c=await servidor.conectar();
  try {
    await c.query("set role service_role");
    await c.query("set lock_timeout='500ms'");
    expect(await vincular(c,independente,[livre])).toMatchObject({situacao:"trocada",repetido:false});
    const resultado=vincular(b,idB,[y,x]).then(v=>({v}),erro=>({erro}));
    try { await bloqueou(); } finally { await a.query("commit"); }
    expect(await resultado).toEqual({v:{situacao:"falhou",repetido:false}});
    expect((await contas([x.conta_externa,y.conta_externa])).map(c=>[c.id,c.organizacao_id,c.conectada_por]))
      .toEqual([[ganhou.contas[0],ids.organizacao,ids.dono],[ganhou.contas[1],ids.organizacao,ids.dono]]);
    expect(await auditoria(ids.organizacao,[x.conta_externa,y.conta_externa])).toHaveLength(2);
    expect(await auditoria(ids.outraOrganizacao,[x.conta_externa,y.conta_externa])).toEqual([]);
    expect(await estado(idB)).toEqual({situacao:"falhou",motivo:"conta_de_outra_rede",codigo_limpo:true,verificador_limpo:true,conta_id:null});
  } finally { await a.query("rollback"); await c.end(); }
});

it("recusa terminal do provedor descarta ambos; pedido inválido não terminal conserva material para retomar", async () => {
  const id=await solicitar(ids.organizacao,ids.dono);
  expect(await estado(id)).toMatchObject({situacao:"recebida",codigo_limpo:false,verificador_limpo:false});
  await expect(vincular(b,id,[])).rejects.toMatchObject({code:"22023"});
  expect(await estado(id)).toMatchObject({situacao:"recebida",codigo_limpo:false,verificador_limpo:false});
  expect((await b.query("select public.marketplace_worker_autorizacao_concluir($1,null,'recusa_ficticia') as v",[id])).rows[0]?.v)
    .toEqual({situacao:"falhou",repetido:false});
  expect(await estado(id)).toEqual({situacao:"falhou",motivo:"recusa_ficticia",codigo_limpo:true,verificador_limpo:true,conta_id:null});
  expect(await vincular(b,id,[payload("nunca-vinculada",1)])).toEqual({situacao:"falhou",repetido:true});
  expect(await contas(["nunca-vinculada"])).toEqual([]);
});
