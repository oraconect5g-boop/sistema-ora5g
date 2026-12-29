import type { PGlite } from "@electric-sql/pglite";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { comoUsuario, criarBanco, migrations, reversao, type Sessao } from "./banco-de-teste";
import { ids, montarCenario } from "./cenario";

const MIG = "20261222171500_condicoes_comerciais_connect.sql";
const LER = "select pode_definir,valor_centavos,inicio::text,fim::text,proximo_valor_centavos,proximo_inicio::text,proximo_fim::text from public.connect_condicao_do_plano($1,$2,$3)";
const GRAVAR = "select public.connect_definir_condicao($1,$2,$3,$4,$5,$6,$7,$8) as id";
const MOTIVO = "Condição comercial fictícia para a loja";
let db: PGlite, dono: Sessao, gerente: Sessao, vendedor: Sessao;
let hoje: string, amanha: string, ontem: string;
let seq = 0;
const uuid = () => "62000000-0000-4000-8000-" + String(++seq).padStart(12, "0");
async function entrar(usuario: string, unidade: string) {
  const s = { usuario, sessao: uuid() };
  await comoUsuario(db, s, () => db.query("select public.selecionar_unidade($1)", [unidade]));
  return s;
}
const sql = (s: Sessao, consulta: string, dados: unknown[] = []) =>
  comoUsuario(db, s, async () => {
    await db.exec("savepoint chamada");
    try { const r = await db.query<Record<string, unknown>>(consulta, dados); await db.exec("release savepoint chamada"); return r.rows; }
    catch (erro) { await db.exec("rollback to savepoint chamada; release savepoint chamada"); throw erro; }
  });
function args(modo = "mensal", preco = 1799, inicio = hoje, fim: string | null = null) {
  return [ids.lojaA, "1718", modo, preco, inicio, fim, MOTIVO, uuid()];
}
const ler = async (s = vendedor, modo = "mensal", loja = ids.lojaA) => (await sql(s, LER, [loja, "1718", modo]))[0];
async function recusa(acao: () => Promise<unknown>, codigo: string) {
  await db.exec("savepoint recusa");
  try { await expect(acao()).rejects.toMatchObject({ code: codigo }); }
  finally { await db.exec("rollback to savepoint recusa; release savepoint recusa"); }
}
beforeAll(async () => {
  db = await criarBanco();
  await montarCenario(db);
  const dias = await db.query<{ h: string; a: string; o: string }>(
    "select d::text h,(d+1)::text a,(d-1)::text o from (select (now() at time zone 'America/Sao_Paulo')::date d) q",
  );
  ({ h: hoje, a: amanha, o: ontem } = dias.rows[0]!);
  await db.query("insert into public.connect_referencias(organizacao_id,tipo,codigo,nome,valor_centavos) values ($1,'plano','1718','Plano fictício',999),($2,'plano','1718','Outro plano',899)", [ids.organizacao, ids.outraOrganizacao]);
});
afterAll(async () => db.close());
beforeEach(async () => {
  await db.exec("begin");
  dono = await entrar(ids.dono,ids.lojaA);
  gerente = await entrar(ids.gerenteB,ids.lojaB);
  vendedor = await entrar(ids.vendedorA,ids.lojaA);
});
afterEach(async () => { await db.exec("rollback"); });

describe("condições comerciais da Ora Connect por loja e modalidade", () => {
  it("separa as três modalidades, o preço de face e os registros de operação", async () => {
    expect(await ler(dono)).toMatchObject({ pode_definir: true, valor_centavos: null });
    for (const [modo, valor] of [["mensal", 1799], ["anual_avista", 14900], ["anual_renovavel", 15300]] as const) {
      await sql(dono, GRAVAR, args(modo,valor));
      expect(await ler(vendedor,modo)).toMatchObject({ pode_definir: false, valor_centavos: valor, inicio: hoje });
    }
    expect((await db.query<{ valor_centavos: number }>("select valor_centavos from public.connect_referencias where organizacao_id=$1 and tipo='plano' and codigo='1718'", [ids.organizacao])).rows[0]?.valor_centavos).toBe(999);
    expect((await db.query<{ n: number }>("select count(*)::int n from public.connect_operacoes")).rows[0]?.n).toBe(0);
  });
  it("mantém histórico com motivo e trata o reenvio da mesma solicitação sem alterar a revisão", async () => {
    const primeira = args(), outra = args("mensal", 2250);
    expect(await sql(dono,GRAVAR,primeira)).toEqual(await sql(dono,GRAVAR,primeira));
    const igualComOutroValor = [...primeira]; igualComOutroValor[3] = 4999;
    await recusa(() => sql(dono,GRAVAR,igualComOutroValor),"22023");
    await sql(dono,GRAVAR,outra);
    expect((await ler())?.valor_centavos).toBe(2250);
    expect((await db.query("select valor_centavos from privado.connect_condicoes_comerciais order by revisao")).rows).toEqual([{valor_centavos:1799},{valor_centavos:2250}]);
    expect((await db.query("select motivo from public.auditoria where alvo_tipo='connect_condicoes_comerciais'")).rows).toEqual([{motivo:MOTIVO},{motivo:MOTIVO}]);
  });
  it("respeita o último dia e mostra a condição futura somente ao Dono", async () => {
    await sql(dono,GRAVAR,args("mensal", 1200, hoje, hoje));
    await sql(dono,GRAVAR,args("mensal", 2500, amanha));
    expect(await ler(dono)).toMatchObject({ valor_centavos:1200, fim:hoje, proximo_valor_centavos:2500, proximo_inicio:amanha });
    expect(await ler(vendedor)).toMatchObject({ valor_centavos:1200, proximo_valor_centavos:null, proximo_inicio:null });
    // Faz o relógio do cenário avançar ajustando apenas as datas da fixture privada.
    await db.query("update privado.connect_condicoes_comerciais set inicio=$1,fim=$1 where valor_centavos=1200",[ontem]);
    expect((await ler())?.valor_centavos).toBeNull();
  });
  it("recusa alteração da gerência e do vendedor, troca de loja ou de rede e acesso direto à tabela", async () => {
    await recusa(() => sql(vendedor, GRAVAR, args()),"42501");
    const naB = args(); naB[0] = ids.lojaB;
    await recusa(() => sql(gerente, GRAVAR, naB),"42501");
    await recusa(() => sql(dono, GRAVAR, naB),"42501");
    await recusa(() => sql(vendedor, LER, [ids.lojaB,"1718","mensal"]),"42501");
    const outro = await entrar(ids.donoOutraOrg,ids.lojaOutraOrg);
    await recusa(() => sql(outro, GRAVAR, args()),"42501");
    await sql(dono,GRAVAR,args());
    expect((await ler(outro,"mensal",ids.lojaOutraOrg))?.valor_centavos).toBeNull();
    await recusa(() => sql(vendedor, "select * from privado.connect_condicoes_comerciais"),"42501");
  });
  it("valida as datas, a faixa de preço, a modalidade, o plano ativo e o motivo", async () => {
    for (const par of [args("mensal",0),args("mensal",100000001),args("invalida"),args("mensal",100,ontem),args("mensal",100,amanha,hoje)]) {
      await recusa(() => sql(dono,GRAVAR,par),"22023");
    }
    const breve = args(); breve[6] = "x";
    await recusa(() => sql(dono,GRAVAR,breve),"22023");
    await db.query("update public.connect_referencias set ativo=false where tipo='plano' and codigo='1718'");
    await recusa(() => sql(dono,GRAVAR,args()),"22023");
    expect(await ler()).toBeUndefined();
  });
  it("reverte o esquema vazio e protege o histórico quando há condições registradas", async () => {
    await db.exec(reversao(MIG));
    expect((await db.query<{ ausente: boolean }>("select to_regprocedure('public.connect_condicao_do_plano(uuid,text,text)') is null as ausente")).rows[0]?.ausente).toBe(true);
    await db.exec(migrations().find(m => m.nome === MIG)!.sql);
    await sql(dono,GRAVAR,args());
    await recusa(() => db.exec(reversao(MIG)),"55000");
    expect((await ler())?.valor_centavos).toBe(1799);
  });
});
