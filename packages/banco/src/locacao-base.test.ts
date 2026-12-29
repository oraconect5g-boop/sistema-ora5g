// Lote LOC-a (14/12/2026; a locação de aparelhos com MDM, fase 1): os planos, a proposta, a entrega (o aparelho sai do
// estoque como "locado" e as parcelas nascem), a baixa das parcelas, a carteira a receber, a devolução e o cancelamento.
// Clientes, contratos e pagamentos FICTÍCIOS; nada aqui cobra, manda mensagem ou trava aparelho; cada teste numa transação
// desfeita.
import type { PGlite } from "@electric-sql/pglite";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { amrDaSenha, comDigitoLuhn, comoUsuario, criarBanco, migrations, reversao, type Sessao, type Amr } from "./banco-de-teste";
import { ids, montarCenario } from "./cenario";
import { cat, itens, montarCatalogo } from "./cenario-catalogo";

let db: PGlite;
beforeAll(async () => {
  db = await criarBanco();
  await montarCenario(db);
  await montarCatalogo(db);
});
beforeEach(async () => { await db.exec("begin"); });
afterEach(async () => { await db.exec("rollback"); });
afterAll(async () => { await db.close(); });

let sessoes = 0;
let chaves = 0;
const chave = (p: string) => `${p}:locacao:${String(++chaves).padStart(5, "0")}`;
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
async function naLoja(usuario: string, unidade: string): Promise<Sessao> {
  const s = { usuario, sessao: `4e710000-0000-4000-8000-${String(++sessoes).padStart(12, "0")}` };
  await comoUsuario(db, s, () => db.query("select public.selecionar_unidade($1)", [unidade]));
  return s;
}
const comoLoja = <T>(s: Sessao, sql: string, params: unknown[] = []) =>
  comoUsuario(db, s, async () => (await db.query<{ v: T }>(sql, params)).rows[0]?.v as T, { criarSessao: false });
const linhas = <T>(s: Sessao, sql: string, params: unknown[] = []) =>
  comoUsuario(db, s, async () => (await db.query<T>(sql, params)).rows, { criarSessao: false });
const recusa = (s: Sessao, sql: string, params: unknown[] = []) => comoUsuario(db, s, () => erroDe(() => db.query(sql, params)), { criarSessao: false });
const um = async <T>(sql: string, params: unknown[] = []) => (await db.query<T>(sql, params)).rows[0] as T;

const PLANO = { nome: "Galaxy A15 em 12 meses", variante_id: cat.aparelho, valor_mensal_centavos: 9_990, prazo_meses: 12, caucao_centavos: 20_000,
  multa_bp: 200, juros_mes_bp: 100, versao_contrato: "v1" };
const SALVAR = "select public.locacao_plano_salvar($1, $2::jsonb, $3) as v";
const CRIAR = "select public.locacao_contrato_criar($1, $2, $3, $4, $5) as v";
const ENTREGAR = "select public.locacao_contrato_entregar($1, $2, $3::jsonb) as v";
const DECIDIR = "select public.locacao_credito_decidir($1,$2,$3,$4) as v";
const ALCADA = "select public.locacao_credito_alcada_definir($1,$2,$3,$4) as v";
const FICHA_CREDITO = "select public.locacao_contrato($1) as v";
type Credito = {estado:string;pode_decidir:boolean;etag:string|null;motivo:string|null};
async function credito(s:Sessao,c:string){
  return (await comoLoja<{credito:Credito}>(s,FICHA_CREDITO,[c])).credito;
}
async function aprovar(c:string,loja=ids.lojaA){
  const dono=await naLoja(ids.dono,loja);
  expect(await comoLoja(dono,DECIDIR,[c,"aprovada","Análise fictícia conferida",(await credito(dono,c)).etag])).toBe("aprovada");
}
const PAGO = JSON.stringify({ meio: "pix", referencia: "E2E-ficticio-0001", valor_centavos: 29_990 });
type Contrato = { id: string; numero: number; situacao: string; repetida?: boolean; inicio?: string; proximo_vencimento?: string };

let telefones = 0;
async function clienteDaRede(s: Sessao, nome = "Cliente Fictício da Locação") {
  return (await comoLoja<{ id: string }>(s, "select public.cliente_salvar(null, $1::jsonb, null, $2) as v",
    [JSON.stringify({ tipo: "pessoa_fisica", nome, telefone: `4198765${String(++telefones).padStart(4, "0")}` }), chave("cliente")])).id;
}
async function planoDoDono(mudar: Record<string, unknown> = {}) {
  const dono = await naLoja(ids.dono, ids.lojaA);
  return comoLoja<string>(dono, SALVAR, [null, JSON.stringify({ ...PLANO, ...mudar }), "Plano de teste da locação"]);
}
/** Um contrato entregue na loja A, com o aparelho a1. */
async function contratoAtivo(dia = 10) {
  const plano = await planoDoDono();
  const ana = await naLoja(ids.vendedorA, ids.lojaA);
  const cliente = await clienteDaRede(ana);
  const c = await comoLoja<Contrato>(ana, CRIAR, [cliente, plano, itens.a1, dia, chave("proposta")]);
  await aprovar(c.id);
  await comoLoja<Contrato>(ana, ENTREGAR, [c.id, "assinatura-ficticia-0001", PAGO]);
  return { plano, ana, cliente, contrato: c.id };
}
const parcelas = (contrato: string) => db.query<{ id: string; tipo: string; numero: number; vencimento: string; situacao: string; valor_centavos: number }>(
  "select id, tipo, numero, vencimento::text, situacao, valor_centavos::int from public.locacao_parcelas where contrato_id = $1 order by tipo, numero", [contrato]).then((r) => r.rows);
const item = (id: string) => um<{ situacao: string; em_estoque: boolean; unidade_id: string; condicao: string }>(
  "select situacao, em_estoque, unidade_id, condicao from public.itens_serializados where id = $1", [id]);

describe("a locação de aparelhos, fase 1 (LOC-a)", () => {
  it("o vencimento: a 1ª na entrega; a 2ª no dia escolhido, pelo menos 20 dias depois; as outras de mês em mês", async () => {
    const venc = async (inicio: string, dia: number, n: number) =>
      (await um<{ v: string }>("select privado.locacao_vencimento($1::date, $2, $3)::text as v", [inicio, dia, n])).v;
    expect(await venc("2026-12-14", 5, 1)).toBe("2026-12-14");
    expect(await venc("2026-12-14", 5, 2)).toBe("2027-01-05");
    expect(await venc("2026-12-14", 28, 2)).toBe("2027-01-28");
    expect(await venc("2026-12-01", 28, 2)).toBe("2026-12-28");
    expect(await venc("2026-12-14", 10, 3)).toBe("2027-02-10");
    expect(await venc("2026-12-14", 10, 12)).toBe("2027-11-10");
    // A multa uma vez e os juros por dia: R$ 99,90 com 15 dias de atraso, 2% e 1% ao mês.
    expect((await um<{ v: number }>("select privado.locacao_valor_atualizado(9990, 200, 100, 15)::int as v")).v).toBe(9_990 + 200 + 50);
    expect((await um<{ v: number }>("select privado.locacao_valor_atualizado(9990, 200, 100, 0)::int as v")).v).toBe(9_990);
  });

  it("só o dono cadastra planos; os limites da multa e dos juros; o vendedor vê os planos ativos", async () => {
    const plano = await planoDoDono();
    const ana = await naLoja(ids.vendedorA, ids.lojaA);
    expect(await recusa(ana, SALVAR, [null, JSON.stringify({ ...PLANO, nome: "Outro" }), "Tentativa"])).toBe("42501");
    const dono = await naLoja(ids.dono, ids.lojaA);
    for (const ruim of [{ multa_bp: 300 }, { juros_mes_bp: 150 }, { prazo_meses: 48 }, { valor_mensal_centavos: 50 }, { versao_contrato: "<v1>" }, { nome: "ab" }]) {
      expect(await recusa(dono, SALVAR, [null, JSON.stringify({ ...PLANO, nome: "Plano ruim", ...ruim }), "Teste"]), JSON.stringify(ruim)).toBe("22023");
    }
    expect(await recusa(dono, SALVAR, [null, JSON.stringify({ ...PLANO, variante_id: cat.capa, nome: "Capa" }), "Teste"])).toBe("P0002");
    expect(await recusa(dono, SALVAR, [null, JSON.stringify(PLANO), "Teste"])).toBe("23505");
    const vistos = await linhas<{ id: string; nome: string; valor_mensal_centavos: number }>(ana, "select * from public.locacao_planos()");
    expect(vistos.map((p) => p.id)).toEqual([plano]);
    await comoLoja(dono, SALVAR, [plano, JSON.stringify({ ...PLANO, ativo: false }), "Plano saiu de linha"]);
    expect(await linhas(ana, "select * from public.locacao_planos()")).toEqual([]);
    // Outra rede não vê nem altera o plano.
    const outro = await naLoja(ids.donoOutraOrg, ids.lojaOutraOrg);
    expect(await linhas(outro, "select * from public.locacao_planos(false)")).toEqual([]);
    expect(await recusa(outro, SALVAR, [plano, JSON.stringify(PLANO), "Tentativa"])).toBe("P0002");
  });

  it("a proposta: o aparelho livre da loja e do modelo do plano; a mesma chave devolve a mesma; o aparelho não aceita duas", async () => {
    const plano = await planoDoDono();
    const ana = await naLoja(ids.vendedorA, ids.lojaA);
    const cliente = await clienteDaRede(ana);
    const k = chave("proposta");
    const c = await comoLoja<Contrato>(ana, CRIAR, [cliente, plano, itens.a1, 10, k]);
    expect(c).toMatchObject({ situacao: "proposta" });
    expect(await comoLoja(ana,"select public.locacao_contrato($1) as v",[c.id])).toMatchObject({entregue_em:null});
    expect(await comoLoja<Contrato>(ana, CRIAR, [cliente, plano, itens.a1, 10, k])).toMatchObject({ id: c.id, repetida: true });
    expect(await recusa(ana, CRIAR, [cliente, plano, itens.a1, 15, k])).toBe("OR004");
    expect(await recusa(ana, CRIAR, [cliente, plano, itens.a1, 10, chave("proposta")])).toBe("OR002");
    expect(await recusa(ana, CRIAR, [cliente, plano, itens.b1, 10, chave("proposta")])).toBe("P0002");
    expect(await recusa(ana, CRIAR, [cliente, plano, itens.a2, 29, chave("proposta")])).toBe("22023");
    expect(await recusa(ana, CRIAR, [cliente, plano, itens.chipA, 10, chave("proposta")])).toBe("22023");
    expect(await recusa(await naLoja(ids.tecnico, ids.assistencia), CRIAR, [cliente, plano, itens.a2, 10, chave("proposta")])).toBe("42501");
    // A proposta não mexe no estoque.
    expect(await item(itens.a1)).toMatchObject({ situacao: "disponivel", em_estoque: true });
  });

  it("a entrega: o aparelho sai do estoque como locado, a caução e a 1ª mensalidade ficam pagas e as outras abertas", async () => {
    const { ana, contrato } = await contratoAtivo(10);
    const ficha = await comoLoja<{ entregue_em: string }>(ana, "select public.locacao_contrato($1) as v", [contrato]);
    const entrega = await um<{ instante: string }>(
      "select to_jsonb(entregue_em) as instante from public.locacao_contratos where id=$1", [contrato]);
    expect(ficha.entregue_em).toBe(entrega.instante);
    expect(Number.isFinite(Date.parse(ficha.entregue_em))).toBe(true);
    expect(ficha).not.toHaveProperty("assinatura_referencia");
    expect(await item(itens.a1)).toMatchObject({ situacao: "locado", em_estoque: false, unidade_id: ids.lojaA });
    const mov = await um<{ tipo: string; quantidade: number; referencia_tipo: string }>(
      "select tipo, quantidade, referencia_tipo from public.estoque_movimentos where item_serializado_id = $1 order by id desc limit 1", [itens.a1]);
    expect(mov).toEqual({ tipo: "locacao_saida", quantidade: -1, referencia_tipo: "locacao" });
    const ps = await parcelas(contrato);
    expect(ps).toHaveLength(13);
    expect(ps.filter((p) => p.situacao === "paga").map((p) => `${p.tipo}${p.numero}`)).toEqual(["caucao0", "mensalidade1"]);
    expect(ps.find((p) => p.tipo === "mensalidade" && p.numero === 2)?.vencimento.endsWith("-10")).toBe(true);
    // Repetir a entrega devolve o mesmo; o contrato entregue não se cancela.
    expect(await comoLoja<Contrato>(ana, ENTREGAR, [contrato, "assinatura-ficticia-0001", PAGO])).toMatchObject({ repetida: true });
    expect(await recusa(ana, "select public.locacao_contrato_cancelar($1, 'Desistiu')", [contrato])).toBe("OR092");
    // O aparelho locado não é vendido nem entra em outra proposta.
    const plano2 = await planoDoDono({ nome: "Outro plano" });
    expect(await recusa(ana, CRIAR, [await clienteDaRede(ana, "Outro Cliente Fictício"), plano2, itens.a1, 10, chave("proposta")])).toBe("OR002");
  });

  it("a entrega pede o comprovante do contrato assinado e o pagamento da entrada", async () => {
    const plano = await planoDoDono();
    const ana = await naLoja(ids.vendedorA, ids.lojaA);
    const c = await comoLoja<Contrato>(ana, CRIAR, [await clienteDaRede(ana), plano, itens.a2, 5, chave("proposta")]);
    await aprovar(c.id);
    expect(await recusa(ana, ENTREGAR, [c.id, "", PAGO])).toBe("22023");
    expect(await recusa(ana, ENTREGAR, [c.id, "assinatura-ficticia", JSON.stringify({ meio: "cheque", referencia: "abc" })])).toBe("22023");
    expect(await recusa(ana, ENTREGAR, [c.id, "assinatura-ficticia", JSON.stringify({ meio: "pix" })])).toBe("22023");
    expect(await item(itens.a2)).toMatchObject({ situacao: "disponivel", em_estoque: true });
    // Outra loja não acha o contrato.
    expect(await recusa(await naLoja(ids.vendedorAB, ids.lojaB), ENTREGAR, [c.id, "assinatura-ficticia", PAGO])).toBe("P0002");
  });

  it("na devolução o segundo IMEI identifica somente o aparelho do contrato na loja", async () => {
    const { contrato } = await contratoAtivo();
    const segundo = comDigitoLuhn("35209900170004");
    const outroSegundo = comDigitoLuhn("35209900170005");
    await db.query("update public.itens_serializados set imei2=$1 where id=$2", [segundo, itens.a1]);
    await db.query("update public.itens_serializados set imei2=$1 where id=$2", [outroSegundo, itens.a2]);
    const gerente = await naLoja(ids.dono, ids.lojaA);
    const ficha = await comoLoja<{ imei: string }>(gerente, "select public.locacao_contrato($1) as v", [contrato]);
    const conferir = (sessao: Sessao, unidade: string, imei2: string) => linhas<{ id: string }>(sessao,
      "select id from public.itens_serializados where unidade_id=$1 and imei=$2 and imei2=$3 limit 1",
      [unidade, ficha.imei, imei2]);
    expect(await conferir(gerente, ids.lojaA, segundo)).toEqual([{ id: itens.a1 }]);
    expect(await conferir(gerente, ids.lojaA, outroSegundo)).toEqual([]);
    const outraLoja = await naLoja(ids.gerenteB, ids.lojaB);
    expect(await conferir(outraLoja, ids.lojaB, segundo)).toEqual([]);
    expect(await conferir(outraLoja, ids.lojaA, segundo)).toEqual([]);
  });

  it("a baixa e o desfazer são da gerência; a carteira separa o vencido por faixa e o recebido no mês", async () => {
    const { ana, contrato } = await contratoAtivo(10);
    const ps = await parcelas(contrato);
    const p2 = ps.find((p) => p.numero === 2 && p.tipo === "mensalidade")!;
    const p3 = ps.find((p) => p.numero === 3 && p.tipo === "mensalidade")!;
    const hoje = (await um<{ v: string }>("select privado.locacao_hoje()::text as v")).v;
    const BAIXAR = `select public.locacao_parcela_baixar($1, $2, $3, $4, '${hoje}'::date) as v`;
    expect(await recusa(ana, BAIXAR, [p2.id, "pix", "E2E-ficticio-0002", 9_990])).toBe("P0002");
    const dono = await naLoja(ids.dono, ids.lojaA);
    expect(await recusa(dono, BAIXAR, [p2.id, "pix", "E2E-ficticio-0002", 500])).toBe("22023");
    expect(await comoLoja(dono, BAIXAR, [p2.id, "pix", "E2E-ficticio-0002", 9_990])).toBe("paga");
    expect(await comoLoja(dono, BAIXAR, [p2.id, "pix", "E2E-ficticio-0002", 9_990])).toBe("paga");
    expect(await recusa(dono, BAIXAR, [p2.id, "dinheiro", "outra-ref", 9_990])).toBe("OR092");
    expect(await comoLoja(dono, "select public.locacao_parcela_desfazer($1, 'Pix devolvido pelo banco') as v", [p2.id])).toBe("aberta");
    // A 3ª vence 20 dias atrás (ajuste só do teste), e aparece no vencido de 16 a 30 dias, com o valor atualizado no contrato.
    await db.query("update public.locacao_parcelas set vencimento = privado.locacao_hoje() - 20 where id = $1", [p3.id]);
    const carteira = await linhas<{ unidade_id: string; grupo: string; quantidade: number; valor_centavos: number }>(dono, "select * from public.locacao_carteira()");
    expect(carteira.find((g) => g.grupo === "vencido_16_a_30_dias")).toMatchObject({ unidade_id: ids.lojaA, quantidade: 1, valor_centavos: 9_990 });
    expect(carteira.find((g) => g.grupo === "recebido_no_mes")).toMatchObject({ quantidade: 2, valor_centavos: 29_990 });
    const ficha = await comoLoja<{ parcelas: { numero: number; tipo: string; dias_atraso: number; valor_atualizado_centavos: number | null }[] }>(
      ana, "select public.locacao_contrato($1) as v", [contrato]);
    expect(ficha.parcelas.find((p) => p.tipo === "mensalidade" && p.numero === 3)).toMatchObject({ dias_atraso: 20, valor_atualizado_centavos: 9_990 + 200 + 67 });
    const lista = await linhas<{ id: string; parcelas_em_atraso: number }>(ana, "select * from public.locacao_contratos('ativo')");
    expect(lista).toEqual([expect.objectContaining({ id: contrato, parcelas_em_atraso: 1 })]);
    // O vendedor não vê a carteira; a gerência da loja B vê só a dela (vazia).
    expect(await recusa(ana, "select * from public.locacao_carteira()")).toBe("42501");
    expect(await linhas(await naLoja(ids.gerenteB, ids.lojaB), "select * from public.locacao_carteira()")).toEqual([]);
  });

  it("cobrança por loja só aceita mensalidade vencida e preserva pagamentos", async () => {
    const { ana, contrato } = await contratoAtivo(10);
    const ps = await parcelas(contrato);
    const p = ps.find(p=>p.numero===2)!;
    const dono = await naLoja(ids.dono,ids.lojaA);
    const outro = await naLoja(ids.gerenteB,ids.lojaB);
    const fila = "select * from public.cobranca_fila()";
    const gravar = "select public.cobranca_registrar('locacao',$1,'promessa',(now() at time zone 'America/Sao_Paulo')::date+1,$2,$3) as v";
    const args=[p.id,"00000000-0000-4000-8000-000000000031",0];
    expect(await recusa(dono,gravar,args)).toBe("55000");
    await db.query("update public.locacao_parcelas set vencimento=privado.locacao_hoje()-20 where id=$1",[p.id]);
    expect(await recusa(ana,fila)).toBe("42501");
    expect(await recusa(ana,gravar,args)).toBe("42501");
    expect(await linhas(outro,fila)).toEqual([]);
    expect(await recusa(outro,gravar,args)).toBe("P0002");
    expect(await linhas(dono,fila)).toMatchObject([{parcela:p.id,atualizado:10257,aguardar:false,contatos:0}]);
    const salvo=await comoLoja(dono,gravar,args);
    expect(await comoLoja(dono,gravar,args)).toBe(salvo);
    expect(await recusa(dono,gravar,[p.id,"00000000-0000-4000-8000-000000000032",0])).toBe("55000");
    expect(await linhas(dono,fila)).toMatchObject([{ultimo:"promessa",aguardar:true,contatos:1}]);
    await comoLoja(dono,"select public.locacao_parcela_baixar($1,'pix','E2E-ficticio-fi',10257,(now() at time zone 'America/Sao_Paulo')::date) as v",[p.id]);
    expect(await linhas(dono,fila)).toEqual([]);
  });

  it("avaria bloqueada na loja, inclusive ao repetir a operação", async () => {
    const { ana, contrato } = await contratoAtivo(10);
    const gerente = await naLoja(ids.gerenteB, ids.lojaB);
    const sql = "select public.locacao_contrato_devolver($1,'avariado','Tela trincada na entrega') as v";
    expect(await recusa(ana, sql, [contrato])).toBe("P0002");
    expect(await comoLoja(gerente, sql, [contrato])).toMatchObject({ situacao: "encerrado" });
    expect(await comoLoja(gerente, sql, [contrato])).toMatchObject({ repetida: true });
    expect(await item(itens.a1)).toMatchObject({ situacao: "reservado", em_estoque: true, unidade_id: ids.lojaB, condicao: "avariado" });
    expect((await db.query("select unidade_id from public.estoque_reservas where item_serializado_id = $1 and origem = 'avaria' and situacao = 'ativa'", [itens.a1])).rows).toEqual([{ unidade_id: ids.lojaB }]);
  });

  it("a devolução em outra loja: o aparelho volta conferido, as parcelas futuras caem e a vencida continua a receber", async () => {
    const { ana, contrato } = await contratoAtivo(10);
    const p3 = (await parcelas(contrato)).find((p) => p.numero === 3 && p.tipo === "mensalidade")!;
    await db.query("update public.locacao_parcelas set vencimento = privado.locacao_hoje() - 3 where id = $1", [p3.id]);
    const DEVOLVER = "select public.locacao_contrato_devolver($1, $2, $3) as v";
    expect(await recusa(ana, DEVOLVER, [contrato, "seminovo", "Cliente devolveu"])).toBe("P0002");
    const gerenteB = await naLoja(ids.gerenteB, ids.lojaB);
    expect(await recusa(gerenteB, DEVOLVER, [contrato, "novo", "Cliente devolveu"])).toBe("22023");
    const r = await comoLoja<{ situacao: string; parcelas_canceladas: number; em_aberto_centavos: number }>(gerenteB, DEVOLVER, [contrato, "seminovo", "Cliente devolveu"]);
    expect(r).toMatchObject({ situacao: "encerrado", parcelas_canceladas: 10, em_aberto_centavos: 9_990 });
    expect(await item(itens.a1)).toMatchObject({ situacao: "disponivel", em_estoque: true, unidade_id: ids.lojaB, condicao: "seminovo" });
    expect(await comoLoja(gerenteB, DEVOLVER, [contrato, "seminovo", "Cliente devolveu"])).toMatchObject({ repetida: true });
    const ps = await parcelas(contrato);
    expect(ps.filter((p) => p.situacao === "aberta").map((p) => p.numero)).toEqual([3]);
  });

  it("cancelar a proposta: quem fez ou a gerência, com o motivo", async () => {
    const plano = await planoDoDono();
    const ana = await naLoja(ids.vendedorA, ids.lojaA);
    const c = await comoLoja<Contrato>(ana, CRIAR, [await clienteDaRede(ana), plano, itens.a2, 5, chave("proposta")]);
    const CANCELAR = "select public.locacao_contrato_cancelar($1, $2) as v";
    expect(await recusa(await naLoja(ids.vendedorAB, ids.lojaA), CANCELAR, [c.id, "Tentativa"])).toBe("P0002");
    expect(await recusa(ana, CANCELAR, [c.id, ""])).not.toBeNull();
    expect(await comoLoja(ana, CANCELAR, [c.id, "Cliente desistiu"])).toBe("cancelado");
    expect(await comoLoja(ana, CANCELAR, [c.id, "Cliente desistiu"])).toBe("cancelado");
    // O aparelho fica livre para outra proposta.
    expect(await comoLoja<Contrato>(ana, CRIAR, [await clienteDaRede(ana, "Outro Cliente Fictício"), plano, itens.a2, 5, chave("proposta")])).toMatchObject({ situacao: "proposta" });
  });
});

describe("LOC-b — recebimento manual e caixa", () => {
  const valorEntrada = 29_990;
  const caixa = (s:Sessao) => comoLoja<string>(s,"select public.abrir_caixa(10000,$1) as v",[chave("caixa")]);
  const saldoCaixa = async (id:string) => (await um<{v:number}>("select coalesce(sum(valor_centavos),0)::int as v from public.caixa_movimentos where caixa_id=$1 and meio='dinheiro'",[id])).v;
  const livro = async (id:string) => (await db.query<{origem:string;valor:number;meio:string}>("select origem,valor_centavos::int as valor,meio from privado.locacao_recebimentos where contrato_id=$1 order by registrado_em,id",[id])).rows;
  async function proposta() {
    const plano=await planoDoDono();
    const ana=await naLoja(ids.vendedorA,ids.lojaA);
    const c=await comoLoja<Contrato>(ana,CRIAR,[await clienteDaRede(ana),plano,itens.a1,10,chave("proposta")]);
    await aprovar(c.id);
    return {ana,c,plano};
  }
  it("sem caixa, sem valor explícito ou com valor incorreto, não entrega nem grava pagamento",async()=>{
    const {ana,c}=await proposta();
    const pagamento=(valor:number)=>JSON.stringify({meio:"dinheiro",referencia:"REC-ENTRADA",valor_centavos:valor});
    expect(await recusa(ana,ENTREGAR,[c.id,"assinatura-1",JSON.stringify({meio:"dinheiro",referencia:"REC-ENTRADA"})])).toBe("22023");
    expect(await recusa(ana,ENTREGAR,[c.id,"assinatura-1",pagamento(valorEntrada-1)])).toBe("22023");
    expect(await recusa(ana,ENTREGAR,[c.id,"assinatura-1",pagamento(valorEntrada)])).toBe("OR008");
    expect(await livro(c.id)).toEqual([]);
    expect(await parcelas(c.id)).toEqual([]);
    expect(await item(itens.a1)).toMatchObject({situacao:"disponivel",em_estoque:true});
  });
  it("entrega em dinheiro lança R$299,90 uma vez, aloca caução e mensalidade e recusa replay alterado",async()=>{
    const {ana,c}=await proposta(); const cx=await caixa(ana);
    const pagamento=JSON.stringify({meio:"dinheiro",referencia:"REC-ENTRADA",valor_centavos:valorEntrada});
    await comoLoja(ana,ENTREGAR,[c.id,"assinatura-1",pagamento]);
    expect(await saldoCaixa(cx)).toBe(39_990);
    expect(await livro(c.id)).toEqual([{origem:"entrega",valor:valorEntrada,meio:"dinheiro"}]);
    const a=(await db.query("select p.tipo,a.valor_centavos::int as valor from privado.locacao_alocacoes a join public.locacao_parcelas p on p.id=a.parcela_id where p.contrato_id=$1 order by p.tipo",[c.id])).rows;
    expect(a).toEqual([{tipo:"caucao",valor:20_000},{tipo:"mensalidade",valor:9_990}]);
    expect(await comoLoja(ana,ENTREGAR,[c.id,"assinatura-1",pagamento])).toMatchObject({repetida:true});
    expect(await recusa(ana,ENTREGAR,[c.id,"assinatura-2",pagamento])).toBe("OR004");
    expect(await saldoCaixa(cx)).toBe(39_990);
    expect(await livro(c.id)).toHaveLength(1);
    const fechamento=await linhas<{esperado:string;diferenca:string}>(ana,"select * from public.fechar_caixa(39990,null)");
    expect(Number(fechamento[0]?.esperado)).toBe(39_990);
    expect(Number(fechamento[0]?.diferenca)).toBe(0);
  });
  it("referência da entrada ou de parcela não pode quitar outra; reenvio exato não duplica",async()=>{
    const {contrato}=await contratoAtivo();
    const ps=await parcelas(contrato);
    const p2=ps.find(p=>p.numero===2)!, p3=ps.find(p=>p.numero===3)!;
    const dono=await naLoja(ids.dono,ids.lojaA);
    const hoje=(await um<{v:string}>("select privado.locacao_hoje()::text as v")).v;
    const sql="select public.locacao_parcela_baixar($1,$2,$3,$4,$5::date) as v";
    expect(await recusa(dono,sql,[p2.id,"pix","E2E-ficticio-0001",9990,hoje])).toBe("OR004");
    const args=[p2.id,"pix","PIX-PARCELA-2",9990,hoje];
    expect(await comoLoja(dono,sql,args)).toBe("paga");
    expect(await comoLoja(dono,sql,args)).toBe("paga");
    expect(await recusa(dono,sql,[p3.id,"pix","PIX-PARCELA-2",9990,hoje])).toBe("OR004");
    expect((await parcelas(contrato)).find(p=>p.id===p3.id)?.situacao).toBe("aberta");
    expect(await livro(contrato)).toHaveLength(2);
    expect((await db.query("select sum(a.valor_centavos)::int as v from privado.locacao_alocacoes a join privado.locacao_recebimentos r on r.id=a.recebimento_id where r.contrato_id=$1",[contrato])).rows).toEqual([{v:39980}]);
  });
  it("baixa de mensalidade em dinheiro entra na gaveta, duplicidade falha atomicamente, desfazer caixa não é estorno",async()=>{
    const {contrato}=await contratoAtivo();
    const dono=await naLoja(ids.dono,ids.lojaA);
    const cx=await caixa(dono);
    const ps=await parcelas(contrato), p2=ps.find(p=>p.numero===2)!,p3=ps.find(p=>p.numero===3)!;
    const hoje=(await um<{v:string}>("select privado.locacao_hoje()::text as v")).v;
    const sql="select public.locacao_parcela_baixar($1,$2,$3,$4,$5::date) as v";
    const args=[p2.id,"dinheiro","REC-PARCELA-2",9990,hoje];
    expect(await comoLoja(dono,sql,args)).toBe("paga");
    expect(await comoLoja(dono,sql,args)).toBe("paga");
    expect(await recusa(dono,sql,[p3.id,"dinheiro","REC-PARCELA-2",9990,hoje])).toBe("OR004");
    expect(await saldoCaixa(cx)).toBe(19_990);
    expect(await recusa(dono,"select public.locacao_parcela_desfazer($1,'Correção de registro')",[p2.id])).toBe("OR092");
    expect(await saldoCaixa(cx)).toBe(19_990);
    expect((await parcelas(contrato)).find(p=>p.id===p3.id)?.situacao).toBe("aberta");
  });
  it("correção de baixa Pix preserva recebimento e alocação, grava fato de desfazimento e não reutiliza referência",async()=>{
    const {contrato}=await contratoAtivo();
    const dono=await naLoja(ids.dono,ids.lojaA);
    const ps=await parcelas(contrato), p2=ps.find(p=>p.numero===2)!;
    const hoje=(await um<{v:string}>("select privado.locacao_hoje()::text as v")).v;
    const sql="select public.locacao_parcela_baixar($1,$2,$3,$4,$5::date) as v";
    const args=[p2.id,"pix","PIX-CORRIGIR",9990,hoje];
    await comoLoja(dono,sql,args);
    const desfazer="select public.locacao_parcela_desfazer($1,'Registro incorreto, conferido') as v";
    expect(await comoLoja(dono,desfazer,[p2.id])).toBe("aberta");
    expect(await comoLoja(dono,desfazer,[p2.id])).toBe("aberta");
    expect(await livro(contrato)).toHaveLength(2);
    expect((await db.query("select motivo from privado.locacao_recebimentos_desfeitos")).rows).toEqual([{motivo:"Registro incorreto, conferido"}]);
    expect(await recusa(dono,sql,args)).toBe("OR004");
    expect(await recusa(dono,desfazer,[ps.find(p=>p.numero===1)!.id])).toBe("OR092");
    expect(await comoLoja(dono,sql,[p2.id,"pix","PIX-NOVO",9990,hoje])).toBe("paga");
    expect(await livro(contrato)).toHaveLength(3);
  });
  it("livro é privado, não editável, sem acesso direto ao vendedor",async()=>{
    const {ana,contrato}=await contratoAtivo();
    expect(await recusa(ana,"select * from privado.locacao_recebimentos")).toBe("42501");
    expect(await erroDe(()=>db.query("update privado.locacao_recebimentos set valor_centavos=1 where contrato_id=$1",[contrato]))).toBe("42501");
    expect(await livro(contrato)).toHaveLength(1);
  });
});

describe("LOC-c — recebimento agrupado", () => {
  const SQL="select public.locacao_recebimento_agrupado($1,$2,$3,$4,$5::date,$6::uuid[]) as v";
  async function preparar(){
    const {ana,contrato,plano}=await contratoAtivo();
    const dono=await naLoja(ids.dono,ids.lojaA);
    const ps=await parcelas(contrato);
    const p2=ps.find(p=>p.numero===2)!,p3=ps.find(p=>p.numero===3)!;
    const hoje=(await um<{v:string}>("select privado.locacao_hoje()::text as v")).v;
    return {ana,contrato,plano,dono,p2,p3,hoje};
  }
  it("paga duas parcelas de R$99,90 com R$199,80, em um recebimento, sem duplicação",async()=>{
    const {ana,contrato,dono,p2,p3,hoje}=await preparar();
    const cx=await comoLoja<string>(dono,"select public.abrir_caixa(10000,$1) as v",[chave("caixa")]);
    const args=[contrato,"dinheiro","REC-GRUPO",19980,hoje,[p2.id,p3.id]];
    expect(await recusa(ana,SQL,args)).toBe("P0002");
    expect(await recusa(dono,SQL,[contrato,"dinheiro","REC-GRUPO",9990,hoje,[p2.id,p3.id]])).toBe("22023");
    const r=await comoLoja<{id:string}>(dono,SQL,args);
    expect(r).toMatchObject({valor_centavos:19980,parcelas:2,repetida:false});
    expect(await comoLoja(dono,SQL,[...args.slice(0,5),[p3.id,p2.id]])).toMatchObject({id:r.id,repetida:true});
    expect(await recusa(dono,SQL,[contrato,"dinheiro","REC-GRUPO",19981,hoje,[p2.id,p3.id]])).toBe("OR004");
    expect((await db.query("select valor_centavos::int as valor from privado.locacao_alocacoes where recebimento_id=$1 order by parcela_id",[r.id])).rows).toEqual([{valor:9990},{valor:9990}]);
    expect((await um<{v:number}>("select sum(valor_centavos)::int as v from public.caixa_movimentos where caixa_id=$1",[cx])).v).toBe(29980);
    expect(await recusa(dono,"select public.locacao_parcela_desfazer($1,'Tentativa individual')",[p2.id])).toBe("OR092");
  });
  it("recusa seleção duplicada, inexistente, de outra locação ou já quitada sem gravar nada",async()=>{
    const {ana,contrato,plano,dono,p2,p3,hoje}=await preparar();
    const outro=await comoLoja<Contrato>(ana,CRIAR,[await clienteDaRede(ana),plano,itens.a2,10,chave("proposta")]);
    await aprovar(outro.id);
    await comoLoja(ana,ENTREGAR,[outro.id,"assinatura-2",JSON.stringify({meio:"pix",referencia:"OUTRA-ENTRADA",valor_centavos:29990})]);
    const outraParcela=(await parcelas(outro.id)).find(p=>p.numero===2)!;
    const r=(ids:string[])=>[contrato,"pix","PIX-GRUPO",19980,hoje,ids];
    expect(await recusa(dono,SQL,r([p2.id,p2.id]))).toBe("22023");
    expect(await recusa(dono,SQL,r([p2.id,outraParcela.id]))).toBe("P0002");
    expect(await recusa(dono,SQL,r([p2.id,"00000000-0000-4000-8000-000000000001"]))).toBe("P0002");
    await comoLoja(dono,"select public.locacao_parcela_baixar($1,'pix','PIX-INDIVIDUAL',9990,$2::date) as v",[p2.id,hoje]);
    expect(await recusa(dono,SQL,r([p2.id,p3.id]))).toBe("OR092");
    expect((await parcelas(contrato)).find(p=>p.id===p3.id)?.situacao).toBe("aberta");
    expect((await db.query("select id from privado.locacao_recebimentos where referencia='PIX-GRUPO'")).rows).toEqual([]);
  });
  it("usa a data do pagamento e os encargos já previstos no contrato, sem alocar sobra",async()=>{
    const {contrato,dono,p2,p3,hoje}=await preparar();
    await db.query("update public.locacao_parcelas set vencimento=privado.locacao_hoje()-15 where id=$1",[p2.id]);
    const esperado=19980+200+50;
    const args=[contrato,"pix","PIX-ENCARGOS",esperado,hoje,[p2.id,p3.id]];
    expect(await recusa(dono,SQL,[contrato,"pix","PIX-ENCARGOS",esperado+1,hoje,[p2.id,p3.id]])).toBe("22023");
    const r=await comoLoja<{id:string}>(dono,SQL,args);
    expect((await db.query("select parcela_id,valor_centavos::int as valor from privado.locacao_alocacoes where recebimento_id=$1 order by valor_centavos",[r.id])).rows).toEqual([{parcela_id:p3.id,valor:9990},{parcela_id:p2.id,valor:10240}]);
  });
});

describe("LOC-d — compensação integral",()=>{
  const COMP="select public.locacao_recebimento_compensar($1,$2,$3,$4,$5) as v";
  const GRUPO="select public.locacao_recebimento_agrupado($1,$2,$3,$4,$5::date,$6::uuid[]) as v";
  async function preparar(meio="pix"){
    const {ana,contrato}=await contratoAtivo();
    const dono=await naLoja(ids.dono,ids.lojaA);
    const ps=await parcelas(contrato);
    const p2=ps.find(p=>p.numero===2)!,p3=ps.find(p=>p.numero===3)!;
    const hoje=(await um<{v:string}>("select privado.locacao_hoje()::text as v")).v;
    const cx=meio==="dinheiro"?await comoLoja<string>(dono,"select public.abrir_caixa(10000,$1) as v",[chave("caixa")]):null;
    const r=await comoLoja<{id:string}>(dono,GRUPO,[contrato,meio,"GRUPO-COMPENSAR",19980,hoje,[p2.id,p3.id]]);
    const args=[contrato,r.id,"devolucao_confirmada","Devolução conferida em teste","PROVA-DEV-01"];
    return {ana,dono,contrato,r,p2,p3,cx,hoje,args};
  }
  const saldo=async(cx:string)=>(await um<{v:number}>("select coalesce(sum(valor_centavos),0)::int as v from public.caixa_movimentos where caixa_id=$1 and meio='dinheiro'",[cx])).v;
  it("compensa um grupo em numerário uma vez, preserva a trilha e reabre as duas parcelas",async()=>{
    const {ana,dono,contrato,r,p2,p3,cx,args}=await preparar("dinheiro");
    expect(await saldo(cx!)).toBe(29980);
    expect(await recusa(ana,COMP,args)).toBe("P0002");
    expect(await recusa(dono,COMP,[...args.slice(0,4),"x"])).toBe("22023");
    expect(await comoLoja(dono,COMP,args)).toMatchObject({id:r.id,repetida:false,tipo:"devolucao_confirmada",valor_centavos:19980});
    expect(await comoLoja(dono,COMP,args)).toMatchObject({id:r.id,repetida:true});
    expect(await recusa(dono,COMP,[...args.slice(0,4),"PROVA-ALTERADA"])).toBe("OR004");
    expect(await saldo(cx!)).toBe(10000);
    expect((await parcelas(contrato)).filter(p=>[p2.id,p3.id].includes(p.id)).map(p=>p.situacao)).toEqual(["aberta","aberta"]);
    expect((await db.query("select m.valor_centavos::int as valor,d.tipo,d.comprovante from privado.locacao_recebimentos_desfeitos d join public.caixa_movimentos m on m.id=d.caixa_movimento_id where d.recebimento_id=$1",[r.id])).rows).toEqual([{valor:-19980,tipo:"devolucao_confirmada",comprovante:"PROVA-DEV-01"}]);
    expect((await db.query("select count(*)::int as v from privado.locacao_alocacoes where recebimento_id=$1",[r.id])).rows).toEqual([{v:2}]);
    const fechamento=await linhas<{esperado:string;diferenca:string}>(dono,"select * from public.fechar_caixa(10000,null)");
    expect(Number(fechamento[0]?.diferenca)).toBe(0);
    expect(await comoLoja(dono,COMP,args)).toMatchObject({repetida:true});
  });
  it("correção de grupo Pix é anotação manual sem saída na gaveta; recibo original não pode ser reutilizado",async()=>{
    const {ana,dono,contrato,r,p2,p3,hoje,args}=await preparar();
    const correcao=[...args];correcao[2]="correcao_registro";
    expect(await comoLoja(dono,COMP,correcao)).toMatchObject({repetida:false,tipo:"correcao_registro"});
    const d=await um<{mov:string|null}>("select caixa_movimento_id as mov from privado.locacao_recebimentos_desfeitos where recebimento_id=$1",[r.id]);
    expect(d.mov).toBeNull();
    expect(await recusa(dono,GRUPO,[contrato,"pix","GRUPO-COMPENSAR",19980,hoje,[p2.id,p3.id]])).toBe("OR004");
    const ficha=await comoLoja<{recebimentos:{id:string;desfeito:boolean;tipo_compensacao:string}[]}>(dono,"select public.locacao_contrato($1) as v",[contrato]);
    expect(ficha.recebimentos.find(x=>x.id===r.id)).toMatchObject({desfeito:true,tipo_compensacao:"correcao_registro"});
    const fichaVendedor=await comoLoja<{recebimentos:unknown[]}>(ana,"select public.locacao_contrato($1) as v",[contrato]);
    expect(fichaVendedor.recebimentos).toEqual([]);
    expect(await comoLoja(dono,GRUPO,[contrato,"pix","GRUPO-NOVO",19980,hoje,[p2.id,p3.id]])).toMatchObject({repetida:false});
  });
  it("entrada/caução e contrato alheio não são compensados pela rotina de mensalidades",async()=>{
    const {dono,contrato,args}=await preparar();
    const entrada=await um<{id:string}>("select id from privado.locacao_recebimentos where contrato_id=$1 and origem='entrega'",[contrato]);
    expect(await recusa(dono,COMP,[contrato,entrada.id,...args.slice(2)])).toBe("OR092");
    expect(await recusa(dono,COMP,["00000000-0000-4000-8000-000000000001",...args.slice(1)])).toBe("P0002");
    expect((await db.query("select recebimento_id from privado.locacao_recebimentos_desfeitos")).rows).toEqual([]);
  });
  it("saldo insuficiente não gera compensação parcial nem reabre obrigações",async()=>{
    const {dono,contrato,p2,cx,args}=await preparar("dinheiro");
    await comoLoja(dono,"select public.movimentar_caixa('sangria',20000,'Sangria fictícia',$1) as v",[chave("sangria")]);
    expect(await saldo(cx!)).toBe(9980);
    expect(await recusa(dono,COMP,args)).toBe("23514");
    expect(await saldo(cx!)).toBe(9980);
    expect((await parcelas(contrato)).find(p=>p.id===p2.id)?.situacao).toBe("paga");
  });
  it("correção de lançamento em caixa fechado não altera o caixa novo",async()=>{
    const {dono,contrato,p2,cx,args}=await preparar("dinheiro");
    await linhas(dono,"select * from public.fechar_caixa(29980,null)");
    const novo=await comoLoja<string>(dono,"select public.abrir_caixa(30000,$1) as v",[chave("caixa")]);
    const correcao=[...args];correcao[2]="correcao_registro";
    expect(await recusa(dono,COMP,correcao)).toBe("OR092");
    expect(await saldo(novo)).toBe(30000);
    expect(await saldo(cx!)).toBe(29980);
    expect((await parcelas(contrato)).find(p=>p.id===p2.id)?.situacao).toBe("paga");
  });
  it("sem caixa aberto, não registra devolução em dinheiro nem reabre mensalidades",async()=>{
    const {dono,contrato,p2,cx,args}=await preparar("dinheiro");
    await linhas(dono,"select * from public.fechar_caixa(29980,null)");
    expect(await recusa(dono,COMP,args)).toBe("OR008");
    expect(await saldo(cx!)).toBe(29980);
    expect((await parcelas(contrato)).find(p=>p.id===p2.id)?.situacao).toBe("paga");
    expect((await db.query("select recebimento_id from privado.locacao_recebimentos_desfeitos")).rows).toEqual([]);
  });
});

describe("LOC-e — restituição de caução",()=>{
  const SQL="select public.locacao_caucao_restituir($1,$2,$3,$4,$5::date,$6,$7,$8) as v";
  const devolver="select public.locacao_contrato_devolver($1,'seminovo','Aparelho conferido em teste') as v";
  async function preparar(){
    const {ana,contrato}=await contratoAtivo();
    const dono=await naLoja(ids.dono,ids.lojaA);
    const gerente=await naLoja(ids.gerenteB,ids.lojaB);
    const hoje=(await um<{v:string}>("select privado.locacao_hoje()::text as v")).v;
    const args=[contrato,12000,"pix","CAUCAO-01",hoje,"Restituição autorizada","TERMO-FICTICIO-01",chave("caucao")];
    return {ana,dono,gerente,contrato,hoje,args};
  }
  it("somente após retorno e autorização: restitui em partes até a caução recebida, sem reabrir a obrigação",async()=>{
    const {ana,dono,gerente,contrato,args}=await preparar();
    expect(await recusa(dono,SQL,args)).toBe("OR092");
    await comoLoja(gerente,devolver,[contrato]);
    expect(await recusa(ana,SQL,args)).toBe("P0002");
    expect(await recusa(gerente,SQL,args)).toBe("P0002");
    const r=await comoLoja<{id:string}>(dono,SQL,args);
    expect(r).toMatchObject({repetida:false,valor_centavos:12000});
    expect(await comoLoja(dono,SQL,args)).toMatchObject({id:r.id,repetida:true});
    expect(await recusa(dono,SQL,[args[0],13000,...args.slice(2)])).toBe("OR004");
    const outra=(v:number,ref:string)=>[contrato,v,"pix",ref,args[4],args[5],args[6],chave("caucao")];
    expect(await recusa(dono,SQL,outra(8001,"CAUCAO-02"))).toBe("22023");
    expect(await recusa(dono,SQL,outra(8000,"CAUCAO-01"))).toBe("OR004");
    expect(await comoLoja(dono,SQL,outra(8000,"CAUCAO-02"))).toMatchObject({repetida:false,valor_centavos:8000});
    expect(await recusa(dono,SQL,outra(1,"CAUCAO-03"))).toBe("22023");
    expect((await parcelas(contrato)).find(p=>p.tipo==="caucao")).toMatchObject({situacao:"paga",valor_centavos:20000});
    const ficha=await comoLoja<{caucao_restituicoes:{valor_centavos:number}[]}>(dono,"select public.locacao_contrato($1) as v",[contrato]);
    expect(ficha.caucao_restituicoes.map(x=>x.valor_centavos).sort((a,b)=>a-b)).toEqual([8000,12000]);
    expect((await comoLoja<{caucao_restituicoes:unknown[]}>(ana,"select public.locacao_contrato($1) as v",[contrato])).caucao_restituicoes).toEqual([]);
  });
  it("restituição em dinheiro exige saldo, gera uma saída única e preserva a entrada original",async()=>{
    const {dono,contrato,args}=await preparar();
    await comoLoja(dono,devolver,[contrato]);
    args[2]="dinheiro";
    expect(await recusa(dono,SQL,args)).toBe("OR008");
    const cx=await comoLoja<string>(dono,"select public.abrir_caixa(10000,$1) as v",[chave("caixa")]);
    expect(await recusa(dono,SQL,args)).toBe("23514");
    await comoLoja(dono,"select public.movimentar_caixa('suprimento',10000,'Fundo fictício',$1) as v",[chave("suprimento")]);
    const r=await comoLoja<{id:string}>(dono,SQL,args);
    expect(await comoLoja(dono,SQL,args)).toMatchObject({id:r.id,repetida:true});
    expect((await um<{v:number}>("select sum(valor_centavos)::int as v from public.caixa_movimentos where caixa_id=$1",[cx])).v).toBe(8000);
    expect((await db.query("select m.valor_centavos::int as valor from privado.locacao_caucoes_restituidas d join public.caixa_movimentos m on m.id=d.caixa_movimento_id where d.id=$1",[r.id])).rows).toEqual([{valor:-12000}]);
    expect((await db.query("select sum(valor_centavos)::int as v from privado.locacao_recebimentos where contrato_id=$1",[contrato])).rows).toEqual([{v:29990}]);
    const fechamento=await linhas<{diferenca:string}>(dono,"select * from public.fechar_caixa(8000,null)");
    expect(Number(fechamento[0]?.diferenca)).toBe(0);
  });
  it("recusa ausência de autorização/comprovante e não permite alterar o livro de restituições",async()=>{
    const {dono,contrato,args}=await preparar();
    await comoLoja(dono,devolver,[contrato]);
    const semAut=[...args];semAut[6]="";
    expect(await recusa(dono,SQL,semAut)).toBe("22023");
    const semProva=[...args];semProva[3]="";
    expect(await recusa(dono,SQL,semProva)).toBe("22023");
    const r=await comoLoja<{id:string}>(dono,SQL,args);
    expect(await erroDe(()=>db.query("update privado.locacao_caucoes_restituidas set valor_centavos=1 where id=$1",[r.id]))).toBe("42501");
    expect(await recusa(dono,"select * from privado.locacao_caucoes_restituidas")).toBe("42501");
  });
});

describe("LOC-f — relatório financeiro sem dupla soma",()=>{
  const SQL="select public.locacao_relatorio_financeiro($1::date,$2::date,$3) as v";
  it("separa caução, mensalidades, compensações, restituições e caixa sem duplicar",async()=>{
    const {ana,contrato}=await contratoAtivo();
    const dono=await naLoja(ids.dono,ids.lojaA);
    const hoje=(await um<{v:string}>("select privado.locacao_hoje()::text as v")).v;
    const cx=await comoLoja<string>(dono,"select public.abrir_caixa(10000,$1) as v",[chave("caixa")]);
    const ps=await parcelas(contrato),p2=ps.find(p=>p.numero===2)!,p3=ps.find(p=>p.numero===3)!;
    const grp=await comoLoja<{id:string}>(dono,"select public.locacao_recebimento_agrupado($1,'dinheiro','REL-GRUPO',19980,$2::date,$3::uuid[]) as v",[contrato,hoje,[p2.id,p3.id]]);
    await comoLoja(dono,"select public.locacao_recebimento_compensar($1,$2,'devolucao_confirmada','Devolução fictícia','REL-PROVA') as v",[contrato,grp.id]);
    await comoLoja(dono,"select public.locacao_parcela_baixar($1,'pix','REL-CORRIGIR',9990,$2::date) as v",[p2.id,hoje]);
    await comoLoja(dono,"select public.locacao_parcela_desfazer($1,'Correção fictícia') as v",[p2.id]);
    await comoLoja(dono,"select public.locacao_contrato_devolver($1,'seminovo','Retorno fictício') as v",[contrato]);
    await comoLoja(dono,"select public.locacao_caucao_restituir($1,5000,'dinheiro','REL-CAUCAO',$2::date,'Restituição fictícia','AUT-REL',$3) as v",[contrato,hoje,chave("restituicao")]);
    const esperado={mensalidades:39960,caucoes:20000,correcoes:9990,devolucoes:19980,restituidas:5000,
      dinheiro_entradas:19980,dinheiro_saidas:24980,mensalidades_liquidas:9990,caucao_liquida:15000};
    const rel=await comoLoja<{totais:Record<string,number>;lojas:unknown[]}>(dono,SQL,[hoje,hoje,ids.lojaA]);
    expect(rel.totais).toEqual(esperado);
    expect(rel.lojas).toEqual([expect.objectContaining({...esperado,unidade_id:ids.lojaA})]);
    expect((await comoLoja<{totais:unknown}>(dono,SQL,[hoje,hoje,null])).totais).toEqual(esperado);
    expect(await recusa(ana,SQL,[hoje,hoje,ids.lojaA])).toBe("42501");
    expect(await recusa(await naLoja(ids.gerenteB,ids.lojaB),SQL,[hoje,hoje,ids.lojaA])).toBe("42501");
    expect((await comoLoja<{lojas:unknown[]}>(await naLoja(ids.gerenteB,ids.lojaB),SQL,[hoje,hoje,ids.lojaB])).lojas).toEqual([]);
    expect((await um<{v:number}>("select sum(valor_centavos)::int as v from public.caixa_movimentos where caixa_id=$1",[cx])).v).toBe(5000);
  });
  it("mantém o recebido no dia da entrada e compensa na data do fato posterior",async()=>{
    const {contrato}=await contratoAtivo();
    const dono=await naLoja(ids.dono,ids.lojaA);
    const hoje=(await um<{v:string}>("select privado.locacao_hoje()::text as v")).v;
    const ontem=(await um<{v:string}>("select (privado.locacao_hoje()-1)::text as v")).v;
    await db.query("select set_config('ora.motivo','Cenário sintético de data anterior',true)");
    await db.query("update public.locacao_contratos set inicio=privado.locacao_hoje()-1 where id=$1",[contrato]);
    const p2=(await parcelas(contrato)).find(p=>p.numero===2)!;
    await comoLoja(dono,"select public.locacao_parcela_baixar($1,'pix','REL-ONTEM',9990,$2::date) as v",[p2.id,ontem]);
    await comoLoja(dono,"select public.locacao_parcela_desfazer($1,'Correção registrada hoje') as v",[p2.id]);
    expect((await comoLoja<{totais:unknown}>(dono,SQL,[ontem,ontem,ids.lojaA])).totais).toMatchObject({mensalidades:9990,correcoes:0,mensalidades_liquidas:9990});
    expect((await comoLoja<{totais:unknown}>(dono,SQL,[hoje,hoje,ids.lojaA])).totais).toMatchObject({mensalidades:9990,correcoes:9990,mensalidades_liquidas:0});
    expect(await recusa(dono,SQL,[hoje,ontem,ids.lojaA])).toBe("22023");
  });
});

describe("LOC-g — opção facultativa de compra",()=>{
  const PEDIR="select public.locacao_compra_solicitar($1,$2) as v";
  async function preparar(modalidade="incluido_na_ultima",valor=2000){
    const plano=await planoDoDono({prazo_meses:3,compra_modalidade:modalidade,compra_centavos:valor});
    const dono=await naLoja(ids.dono,ids.lojaA),ana=await naLoja(ids.vendedorA,ids.lojaA);
    const cliente=await clienteDaRede(ana);
    const c=await comoLoja<Contrato>(ana,CRIAR,[cliente,plano,itens.a1,10,chave("proposta")]);
    return {plano,dono,ana,c,cliente};
  }
  it("congela as condições da compra na proposta e não muda contratos quando o plano muda",async()=>{
    const {plano,dono,ana,c,cliente}=await preparar();
    const vistos=await linhas<{compra_modalidade:string;compra_centavos:number}>(ana,"select * from public.locacao_planos()");
    expect(vistos[0]).toMatchObject({compra_modalidade:"incluido_na_ultima",compra_centavos:2000});
    await comoLoja(dono,SALVAR,[plano,JSON.stringify({...PLANO,prazo_meses:3,compra_modalidade:"residual_separado",compra_centavos:5000}),"Novo plano"]);
    const ficha=await comoLoja<{opcao_compra:unknown}>(ana,"select public.locacao_contrato($1) as v",[c.id]);
    expect(ficha.opcao_compra).toMatchObject({modalidade:"incluido_na_ultima",valor_centavos:2000,transferencia_automatica:false});
    const novo=await comoLoja<Contrato>(ana,CRIAR,[cliente,plano,itens.a2,10,chave("proposta")]);
    expect((await comoLoja<{opcao_compra:unknown}>(ana,"select public.locacao_contrato($1) as v",[novo.id])).opcao_compra).toMatchObject({modalidade:"residual_separado",valor_centavos:5000});
    await comoLoja(dono,SALVAR,[plano,JSON.stringify({...PLANO,prazo_meses:3}),"Atualização sem mudar a opção"]);
    expect((await linhas(ana,"select * from public.locacao_planos()"))[0]).toMatchObject({compra_modalidade:"residual_separado",compra_centavos:5000});
  });
  it("recusa opção sem preço, preço negativo, residual zero, valor acima da última e modalidade desconhecida",async()=>{
    const dono=await naLoja(ids.dono,ids.lojaA);
    for(const invalido of [{compra_modalidade:"incluido_na_ultima"},{compra_modalidade:"residual_separado",compra_centavos:0},
      {compra_modalidade:"incluido_na_ultima",compra_centavos:10000},{compra_modalidade:"incluido_na_ultima",compra_centavos:-1},
      {compra_modalidade:"automatica",compra_centavos:1},{compra_modalidade:null,compra_centavos:1}]){
      expect(await recusa(dono,SALVAR,[null,JSON.stringify({...PLANO,...invalido}),"Plano inválido"])).toBe("22023");
    }
  });
  it("pedido explícito na última parcela não transfere aparelho, nem cobra residual",async()=>{
    const {ana,dono,c}=await preparar("residual_separado",5000);
    expect(await recusa(dono,PEDIR,[c.id,"TERMO-CLIENTE"])).toBe("OR092");
    await aprovar(c.id);
    await comoLoja(ana,ENTREGAR,[c.id,"assinatura-ficticia",PAGO]);
    expect(await recusa(dono,PEDIR,[c.id,"TERMO-CLIENTE"])).toBe("OR092");
    const p2=(await parcelas(c.id)).find(p=>p.numero===2)!;
    const hoje=(await um<{v:string}>("select privado.locacao_hoje()::text as v")).v;
    await comoLoja(dono,"select public.locacao_parcela_baixar($1,'pix','OPCAO-2',9990,$2::date) as v",[p2.id,hoje]);
    expect(await recusa(ana,PEDIR,[c.id,"TERMO-CLIENTE"])).toBe("P0002");
    expect(await recusa(dono,PEDIR,[c.id,""])).toBe("22023");
    const outro=await naLoja(ids.gerenteB,ids.lojaB);
    expect(await recusa(outro,PEDIR,[c.id,"TERMO-CLIENTE"])).toBe("P0002");
    const r=await comoLoja<{id:string}>(dono,PEDIR,[c.id,"TERMO-CLIENTE"]);
    expect(r).toMatchObject({repetida:false,situacao:"aguardando_conferencia"});
    expect(await comoLoja(dono,PEDIR,[c.id,"TERMO-CLIENTE"])).toMatchObject({id:r.id,repetida:true});
    expect(await recusa(dono,PEDIR,[c.id,"TERMO-DIFERENTE"])).toBe("OR004");
    expect(await item(itens.a1)).toMatchObject({situacao:"locado",em_estoque:false});
    expect((await parcelas(c.id)).find(p=>p.numero===3)?.situacao).toBe("aberta");
    expect((await comoLoja<{situacao:string;opcao_compra:unknown}>(dono,"select public.locacao_contrato($1) as v",[c.id]))).toMatchObject({situacao:"ativo",opcao_compra:{pedido:{id:r.id},transferencia_automatica:false}});
    expect((await db.query("select count(*)::int as v from privado.locacao_recebimentos where contrato_id=$1",[c.id])).rows).toEqual([{v:2}]);
    const p3=(await parcelas(c.id)).find(p=>p.numero===3)!;
    await comoLoja(dono,"select public.locacao_parcela_baixar($1,'pix','OPCAO-3',9990,$2::date) as v",[p3.id,hoje]);
    expect(await item(itens.a1)).toMatchObject({situacao:"locado",em_estoque:false});
  });
  it("plano legado sem opção não gera aquisição automática",async()=>{
    const {contrato}=await contratoAtivo();
    const dono=await naLoja(ids.dono,ids.lojaA);
    expect(await recusa(dono,PEDIR,[contrato,"TERMO-CLIENTE"])).toBe("OR092");
    expect((await comoLoja<{opcao_compra:unknown}>(dono,"select public.locacao_contrato($1) as v",[contrato])).opcao_compra).toMatchObject({modalidade:null,valor_centavos:null,pedido:null,transferencia_automatica:false});
  });
});

describe("LOC-h — conferência patrimonial sem transferência",()=>{
  type Preparacao={mensalidades_previstas:number;mensalidades_registradas_pagas:number;mensalidades_com_alocacao_coerente:number;
    mensalidades_com_valor_a_conferir:number;pedido_registrado:boolean;posicao_aparelho_coerente:boolean;
    caucao_sem_destinacao_centavos:number;bloqueios:string[];transferencia_autorizada:boolean};
  const FICHA="select public.locacao_contrato($1) as v";
  const ler=async(s:Sessao,c:string)=>(await comoLoja<{preparacao_transferencia:Preparacao|null}>(s,FICHA,[c])).preparacao_transferencia;
  async function preparar(modalidade="incluido_na_ultima"){
    const plano=await planoDoDono({prazo_meses:3,compra_modalidade:modalidade,compra_centavos:2000});
    const dono=await naLoja(ids.dono,ids.lojaA),ana=await naLoja(ids.vendedorA,ids.lojaA);
    const c=await comoLoja<Contrato>(ana,CRIAR,[await clienteDaRede(ana),plano,itens.a1,10,chave("proposta")]);
    await aprovar(c.id);
    await comoLoja(ana,ENTREGAR,[c.id,"assinatura-ficticia",PAGO]);
    const ps=await parcelas(c.id);
    const p2=ps.find(p=>p.numero===2)!,p3=ps.find(p=>p.numero===3)!;
    const hoje=(await um<{v:string}>("select privado.locacao_hoje()::text as v")).v;
    return {dono,ana,c:c.id,p2,p3,hoje};
  }
  const baixa="select public.locacao_parcela_baixar($1,'pix',$2,$3,$4::date) as v";
  it("confronta todas as parcelas e alocações, preserva estoque e explicita os bloqueios mesmo após a quitação local",async()=>{
    const {dono,ana,c,p2,p3,hoje}=await preparar();
    const antes=await ler(dono,c);
    expect(antes).toMatchObject({mensalidades_previstas:3,mensalidades_registradas_pagas:1,mensalidades_com_alocacao_coerente:1,
      pedido_registrado:false,posicao_aparelho_coerente:true,caucao_sem_destinacao_centavos:20000,transferencia_autorizada:false});
    expect(antes?.bloqueios).toContain("mensalidades_pendentes");
    await comoLoja(dono,baixa,[p2.id,"LOC-H-2",9990,hoje]);
    await comoLoja(dono,"select public.locacao_compra_solicitar($1,'MANIFESTACAO-H') as v",[c]);
    await comoLoja(dono,baixa,[p3.id,"LOC-H-3",9990,hoje]);
    const movimentos=await um<{v:number}>("select count(*)::int as v from public.estoque_movimentos where item_serializado_id=$1",[itens.a1]);
    const depois=await ler(dono,c);
    expect(depois).toMatchObject({mensalidades_registradas_pagas:3,mensalidades_com_alocacao_coerente:3,
      mensalidades_com_valor_a_conferir:0,pedido_registrado:true,posicao_aparelho_coerente:true,transferencia_autorizada:false});
    expect(depois?.bloqueios).toEqual(["destinacao_caucao_pendente","conciliacao_externa_pendente","documento_fiscal_pendente","termo_transferencia_pendente","politica_comercial_pendente"]);
    expect(await ler(ana,c)).toBeNull();
    expect(await recusa(await naLoja(ids.gerenteB,ids.lojaB),FICHA,[c])).toBe("P0002");
    expect(await um<{v:number}>("select count(*)::int as v from public.estoque_movimentos where item_serializado_id=$1",[itens.a1])).toEqual(movimentos);
    expect(await item(itens.a1)).toMatchObject({situacao:"locado",em_estoque:false});
  });
  it("reavalia a manifestação quando uma baixa é desfeita, quando há valor divergente e quando o aparelho retorna",async()=>{
    const {dono,c,p2,p3,hoje}=await preparar("residual_separado");
    await comoLoja(dono,baixa,[p2.id,"LOC-H-2",9990,hoje]);
    await comoLoja(dono,"select public.locacao_compra_solicitar($1,'MANIFESTACAO-H') as v",[c]);
    await comoLoja(dono,baixa,[p3.id,"LOC-H-3",10000,hoje]);
    expect((await ler(dono,c))?.bloqueios).toEqual(expect.arrayContaining(["valores_a_conferir","residual_sem_liquidacao"]));
    await comoLoja(dono,"select public.locacao_parcela_desfazer($1,'Correção fictícia') as v",[p2.id]);
    const reaberta=await ler(dono,c);
    expect(reaberta).toMatchObject({pedido_registrado:true,mensalidades_registradas_pagas:2,mensalidades_com_alocacao_coerente:2,transferencia_autorizada:false});
    expect(reaberta?.bloqueios).toContain("mensalidades_pendentes");
    await comoLoja(dono,"select public.locacao_contrato_devolver($1,'seminovo','Retorno conferido') as v",[c]);
    expect((await ler(dono,c))?.bloqueios).toEqual(expect.arrayContaining(["contrato_nao_ativo","posicao_aparelho_divergente"]));
    expect(await item(itens.a1)).toMatchObject({situacao:"disponivel",em_estoque:true});
  });
  it("plano sem opção permanece bloqueado; helper privado não é acessível pelo usuário",async()=>{
    const {ana,contrato}=await contratoAtivo();
    const dono=await naLoja(ids.dono,ids.lojaA);
    expect((await ler(dono,contrato))?.bloqueios).toContain("sem_opcao_contratada");
    expect(await recusa(ana,"select privado.locacao_preparacao_transferencia(null::public.locacao_contratos)")).toBe("42501");
  });
});

it("molde da sessão lê as permissões de locação existentes por papel, sem ampliar acesso",async()=>{
  const sql="select public.molde_da_sessao($1::text[],$2::text[]) as v";
  const pedidas=["locacao.vender","locacao.gerir","locacao.planos"];
  const molde=async(s:Sessao)=>(await comoLoja<{permissoes:string[]}>(s,sql,[pedidas,[]])).permissoes.sort();
  expect(await molde(await naLoja(ids.vendedorA,ids.lojaA))).toEqual(["locacao.vender"]);
  expect(await molde(await naLoja(ids.gerenteB,ids.lojaB))).toEqual(["locacao.gerir","locacao.vender"]);
  expect(await molde(await naLoja(ids.dono,ids.lojaA))).toEqual([...pedidas].sort());
});

it("jornada das novas telas: consulta SKU/IMEI com RLS, proposta, entrega e recebimento agrupado",async()=>{
  const dono=await naLoja(ids.dono,ids.lojaA),ana=await naLoja(ids.vendedorA,ids.lojaA);
  const variantes=await linhas<{id:string}>(dono,"select v.id from public.variantes v join public.produtos p on p.id=v.produto_id where v.sku=$1 and v.ativa and p.ativo and p.tipo='aparelho'",["APA-0001"]);
  expect(variantes).toEqual([{id:cat.aparelho}]);
  const skuAlheio=await linhas(await naLoja(ids.donoOutraOrg,ids.lojaOutraOrg),"select id from public.variantes where sku='APA-0001'");
  expect(skuAlheio).toEqual([]);
  const plano=await comoLoja<string>(dono,SALVAR,[null,JSON.stringify({...PLANO,variante_id:variantes[0]!.id}),"Cadastro do plano pela tela"]);
  const cliente=await clienteDaRede(ana);
  const achar=(s:Sessao,unidade:string,imei:string)=>linhas<{id:string}>(s,"select id from public.itens_serializados where unidade_id=$1 and (imei=$2 or imei2=$2)",[unidade,imei]);
  expect(await achar(ana,ids.lojaB,cat.imei3)).toEqual([]);
  const achados=await achar(ana,ids.lojaA,cat.imei1);
  expect(achados).toEqual([{id:itens.a1}]);
  const k=chave("locp"),c=await comoLoja<Contrato>(ana,CRIAR,[cliente,plano,achados[0]!.id,10,k]);
  const fichaSql="select public.locacao_contrato($1) as v";
  expect(await comoLoja(ana,fichaSql,[c.id])).toMatchObject({situacao:"proposta",parcelas:[],preparacao_transferencia:null});
  expect(await item(itens.a1)).toMatchObject({situacao:"disponivel",em_estoque:true});
  await aprovar(c.id);
  await comoLoja(ana,ENTREGAR,[c.id,"TERMO-FICTICIO",PAGO]);
  expect(await comoLoja(ana,ENTREGAR,[c.id,"TERMO-FICTICIO",PAGO])).toMatchObject({repetida:true});
  const ps=await parcelas(c.id),idsP=ps.filter(p=>p.tipo==="mensalidade"&&[2,3].includes(p.numero)).map(p=>p.id);
  const hoje=(await um<{v:string}>("select privado.locacao_hoje()::text as v")).v;
  const grp="select public.locacao_recebimento_agrupado($1,'pix','TELA-AGRUPADO',19980,$2::date,$3::uuid[]) as v";
  expect(await recusa(ana,grp,[c.id,hoje,idsP])).toBe("P0002");
  expect(await comoLoja(dono,grp,[c.id,hoje,idsP])).toMatchObject({parcelas:2,valor_centavos:19980,repetida:false});
  expect(await comoLoja(dono,grp,[c.id,hoje,idsP])).toMatchObject({repetida:true});
  expect(await comoLoja(dono,fichaSql,[c.id])).toMatchObject({situacao:"ativo",preparacao_transferencia:{mensalidades_registradas_pagas:3,mensalidades_com_alocacao_coerente:3,transferencia_autorizada:false}});
  expect(await item(itens.a1)).toMatchObject({situacao:"locado",em_estoque:false});
  expect(await um<{v:number}>("select count(*)::int as v from privado.locacao_recebimentos where contrato_id=$1",[c.id])).toEqual({v:2});
});

it("cancelamento da proposta preserva o estoque, não gera recebimento e permite outra proposta",async()=>{
  const plano=await planoDoDono();
  const ana=await naLoja(ids.vendedorA,ids.lojaA),dono=await naLoja(ids.dono,ids.lojaA);
  const cliente=await clienteDaRede(ana);
  const c=await comoLoja<Contrato>(ana,CRIAR,[cliente,plano,itens.a1,10,chave("proposta")]);
  const sql="select public.locacao_contrato_cancelar($1,$2) as v";
  const antes=await um<{v:number}>("select count(*)::int as v from public.estoque_movimentos where item_serializado_id=$1",[itens.a1]);
  expect(await recusa(await naLoja(ids.gerenteB,ids.lojaB),sql,[c.id,"Desistência fictícia"])).toBe("P0002");
  expect(await comoLoja(ana,sql,[c.id,"Desistência fictícia"])).toBe("cancelado");
  expect(await comoLoja(dono,sql,[c.id,"Desistência fictícia"])).toBe("cancelado");
  expect(await parcelas(c.id)).toEqual([]);
  expect(await um<{v:number}>("select count(*)::int as v from privado.locacao_recebimentos where contrato_id=$1",[c.id])).toEqual({v:0});
  expect(await item(itens.a1)).toMatchObject({situacao:"disponivel",em_estoque:true});
  expect(await um<{v:number}>("select count(*)::int as v from public.estoque_movimentos where item_serializado_id=$1",[itens.a1])).toEqual(antes);
  expect(await recusa(ana,ENTREGAR,[c.id,"TERMO-FICTICIO",PAGO])).toBe("OR092");
  const novo=await comoLoja<Contrato>(ana,CRIAR,[cliente,plano,itens.a1,10,chave("nova-proposta")]);
  expect(novo.situacao).toBe("proposta");expect(novo.id).not.toBe(c.id);
});

it("catálogo inativo permite desativar plano existente, mas não criar novo nem propor locação; replay preservado",async()=>{
  const dono=await naLoja(ids.dono,ids.lojaA),ana=await naLoja(ids.vendedorA,ids.lojaA);
  const plano=await planoDoDono(),cliente=await clienteDaRede(ana),k=chave("proposta");
  const c=await comoLoja<Contrato>(ana,CRIAR,[cliente,plano,itens.a1,10,k]);
  await db.query("update public.variantes set ativa=false where id=$1",[cat.aparelho]);
  expect(await linhas(ana,"select * from public.locacao_planos(true)")).toEqual([]);
  expect(await linhas(dono,"select * from public.locacao_planos(false)")).toHaveLength(1);
  expect(await recusa(ana,CRIAR,[cliente,plano,itens.a2,10,chave("proposta")])).toBe("OR092");
  expect(await comoLoja(ana,CRIAR,[cliente,plano,itens.a1,10,k])).toMatchObject({id:c.id,repetida:true});
  expect(await recusa(dono,SALVAR,[null,JSON.stringify({...PLANO,nome:"Outro plano",ativo:false}),"Teste de cadastro"])).toBe("OR092");
  expect(await recusa(dono,SALVAR,[plano,JSON.stringify({...PLANO,ativo:true}),"Teste de ativação"])).toBe("OR092");
  expect(await comoLoja(dono,SALVAR,[plano,JSON.stringify({...PLANO,ativo:false}),"Desativação de plano"])).toBe(plano);
  expect(await comoLoja(ana,"select public.locacao_contrato($1) as v",[c.id])).toMatchObject({situacao:"proposta",valor_mensal_centavos:9990});
  await db.query("update public.variantes set ativa=true where id=$1",[cat.aparelho]);
  await db.query("update public.produtos set ativo=false where id=(select produto_id from public.variantes where id=$1)",[cat.aparelho]);
  expect(await recusa(dono,SALVAR,[plano,JSON.stringify({...PLANO,ativo:true}),"Teste produto inativo"])).toBe("OR092");
  expect(await linhas(ana,"select * from public.locacao_planos(true)")).toEqual([]);
});

it("crédito próprio assinado, sem confundir repasse nem repetir parcelas ou quitação", async () => {
  const s=await naLoja(ids.gerenteB,ids.lojaB),a=await naLoja(ids.vendedorA,ids.lojaA),d=await naLoja(ids.dono,ids.lojaA);
  const cliente=await clienteDaRede(a);
  const criar="select public.credito_cadastrar($1,$2,'2020-01-01',$3::jsonb) as v";
  const args=[cliente,"ora-452",JSON.stringify([{vencimento:"2020-02-10",centavos:1550},{vencimento:"2099-01-03",centavos:2020}])];
  expect(await recusa(a,criar,args)).toBe("42501");
  expect(await recusa(s,criar,[cliente,"erro",JSON.stringify([{vencimento:"2020-02-10",centavos:150},{vencimento:"2020-02-09",centavos:220}])])).toBe("22023");
  await comoLoja(s,criar,args);
  expect(await recusa(s,criar,args)).toBe("23505");
  const consultar="select * from public.credito_do_cliente($1)";
  expect(await linhas(d,consultar,[cliente])).toEqual([]);
  const lista=await linhas<{parcela:string}>(s,consultar,[cliente]);
  expect(lista).toHaveLength(2);
  const id=lista[0]?.parcela;
  const fila="select * from public.cobranca_fila()";
  expect(await linhas(s,fila)).toMatchObject([{origem:"propria",referencia:"ORA-452",parcela:id,principal:1550,atualizado:1550}]);
  await comoLoja(s,"select public.cobranca_registrar('propria',$1,'contato','2099-01-01',gen_random_uuid(),0) as v",[id]);
  const quitar="select public.credito_confirmar_quitacao($1,$2,'2020-02-15','REC-01') as v";
  expect(await recusa(d,quitar,[cliente,id])).toBe("P0002");
  await comoLoja(s,quitar,[cliente,id]);
  expect(await recusa(s,quitar,[cliente,id])).toBe("P0002");
  expect(await linhas(s,fila)).toEqual([]);
  expect(await linhas(s,consultar,[cliente])).toHaveLength(2);
});

it("Pix Automático reserva só uma vez com ficha exata, sem baixar crédito",async()=>{
  const s=await naLoja(ids.gerenteB,ids.lojaB),cliente=await clienteDaRede(s);
  const id=await comoLoja<string>(s,`select public.credito_cadastrar($1,'PIX42','2020-01-01',
    jsonb_build_array(jsonb_build_object('vencimento',(now() at time zone 'America/Sao_Paulo')::date,'centavos',1400),
    jsonb_build_object('vencimento',(now() at time zone 'America/Sao_Paulo')::date+7,'centavos',1400))) as v`,[cliente]);
  const ficha=await linhas<{parcela:string;numero:number;vencimento:string;centavos:number}>(s,"select parcela,numero,vencimento::text,centavos,quitada from public.credito_do_cliente($1)",[cliente]);
  const lista=ficha.map(x=>({id:x.parcela,numero:x.numero,vencimento:x.vencimento,centavos:Number(x.centavos),situacao:"aberta",tipo:"credito"}));
  const reservar="select public.pix_carteira_reservar('credito',$1,$2,$3,$4) as v";
  const args=[id,ids.lojaB,cliente,JSON.stringify(lista)];
  expect(await recusa(s,reservar,args)).toBe("42501");
  expect((await um<{v:string}>(reservar,[id,ids.lojaA,cliente,args[3]])).v).toBeNull();
  expect((await um<{v:string}>(reservar,[id,ids.lojaB,cliente,"[]"])).v).toBeNull();
  const t=(await um<{v:string}>(reservar,args)).v;
  expect(t).toBeTruthy();
  expect((await um<{v:string}>(reservar,args)).v).toBeNull();
  const resposta="select public.pix_carteira_responder($1,'ACTIVE','aut_exemplo') as v";
  expect((await um<{v:boolean}>(resposta,[t])).v).toBe(true);
  expect((await um<{v:boolean}>(resposta,[t])).v).toBe(false);
  expect(await linhas(s,"select parcela,numero,vencimento::text,centavos,quitada from public.credito_do_cliente($1)",[cliente])).toEqual(ficha);
});

it("instrução do Pix verifica a mensalidade original, preserva o ID prévio e não movimenta a locação", async () => {
  const { contrato,cliente } = await contratoAtivo();
  const lista = await parcelas(contrato);
  const p=lista.find(x=>x.tipo==="mensalidade" && x.numero===2)!;
  const inicio=lista.find(x=>x.tipo==="mensalidade" && x.numero===1)!.vencimento;
  await db.query("select public.pagamento_ligar('sandbox','wh_1',repeat('a',64))");
  const t=(await um<{id:string}>(`insert into privado.pix_carteira_tentativas
    (carteira,contrato,unidade,cliente,inicio,fim,valor,cliente_asaas,ciclo,estado,autorizacao,conta_pix,ambiente_pix)
    values ('locacao',$1,$2,$3,$4,$5,$6,'cus_1','MONTHLY','ACTIVE','aut','conta','sandbox') returning id`,
    [contrato,ids.lojaA,cliente,inicio,p.vencimento,p.valor_centavos])).id;
  await db.query(`insert into privado.pagamento_avisos(id,evento,conta_pix,ambiente_pix,instrucao_pix,autorizacao_da_instrucao,cobranca_da_instrucao)
    values('evt','PIX_AUTOMATIC_RECURRING_PAYMENT_INSTRUCTION_CREATED','conta','sandbox','inst','aut','pay_1')`);
  const aplicar=()=>um<{v:boolean}>("select public.pix_instrucao_atualizar('evt',$1,$2::jsonb) as v",
    [t,JSON.stringify({vencimento:p.vencimento,data:p.vencimento,centavos:p.valor_centavos,estado:"DONE"})]);
  await db.query("update public.locacao_parcelas set id_no_provedor='pay_outra' where id=$1",[p.id]);
  expect((await aplicar()).v).toBe(false);
  await db.query("update public.locacao_parcelas set id_no_provedor='pay_1' where id=$1",[p.id]);
  expect((await aplicar()).v).toBe(true);
  expect((await parcelas(contrato))).toEqual(lista);
  expect((await db.query("select parcela,estado from privado.pix_carteira_instrucoes")).rows).toEqual([{parcela:p.id,estado:"DONE"}]);
});

it("Pix de locação desconsidera caução e barra mensalidade já vinculada a um provedor",async()=>{
  const {contrato,cliente}=await contratoAtivo();
  await db.query("update public.locacao_parcelas set vencimento=privado.locacao_hoje()+make_interval(months=>numero-2) where contrato_id=$1 and numero>=2",[contrato]);
  const ficha=(await parcelas(contrato)).filter(x=>x.tipo==="mensalidade").map(({valor_centavos,...p})=>({...p,centavos:valor_centavos}));
  const reservar="select public.pix_carteira_reservar('locacao',$1,$2,$3,$4) as v";
  const args=[contrato,ids.lojaA,cliente,JSON.stringify(ficha)];
  const vinculo="update public.locacao_parcelas set id_no_provedor=$1 where contrato_id=$2 and numero=2";
  await db.query(vinculo,["pay_123",contrato]);
  expect((await um<{v:string}>(reservar,args)).v).toBeNull();
  await db.query(vinculo,[null,contrato]);
  const id=(await um<{v:string}>(reservar,args)).v;
  expect(id).toBeTruthy();
  expect((await um<{v:boolean}>("select public.pix_carteira_responder($1,'conferir',null) as v",[id])).v).toBe(true);
  expect((await um<{v:string}>(reservar,args)).v).toBeNull();
});

it("confere documento, pagamento inicial, repetição, estorno e divergências sem baixar parcela",async()=>{
  const s=await naLoja(ids.gerenteB,ids.lojaB),v=await naLoja(ids.vendedorA,ids.lojaA),d=await naLoja(ids.dono,ids.lojaA);
  const cliente=(await comoLoja<{id:string}>(s,"select public.cliente_salvar(null,$1::jsonb,null,$2) as v",
    [JSON.stringify({tipo:"pessoa_fisica",nome:"Cliente Fictício",telefone:"41987650033",documento:"52998224725"}),chave("cliente")])).id;
  const hoje=(await um<{v:string}>("select privado.locacao_hoje()::text as v")).v;
  const id=await comoLoja<string>(s,"select public.credito_cadastrar($1,'PIX900','2020-01-01',jsonb_build_array(jsonb_build_object('vencimento',$2::date,'centavos',1400),jsonb_build_object('vencimento',$2::date+7,'centavos',1400))) as v",[cliente,hoje]);
  const ficha=await linhas(s,"select parcela as id,numero,vencimento::text,centavos::int,'aberta' as situacao,'credito' as tipo from public.credito_do_cliente($1)",[cliente]);
  const pedido="select public.pix_adesao_teste('credito',$1,$2,$3) as v";
  const dados=[id,ids.lojaB,"cus_01"];
  expect(await comoLoja(s,pedido,dados)).toBeNull();
  await db.query("select public.pagamento_ligar('sandbox','hook_01',repeat('a',64))");
  expect(await recusa(v,pedido,dados)).toBe("42501");
  expect(await comoLoja(s,pedido,[id,ids.lojaB,null])).toEqual({estado:"disponivel"});
  expect(await comoLoja(s,pedido,dados)).toMatchObject({estado:"aguardando"});
  expect(await comoLoja(s,pedido,dados)).toMatchObject({estado:"aguardando"});
  const proximo="select public.pix_teste_proximo() as v";
  expect(await recusa(s,proximo,[])).toBe("42501");
  const lote=(await um<{v:{pedido:string}}>(proximo,[])).v;
  expect(lote).toMatchObject({cliente:"cus_01",parcelas:ficha,contratoId:id});
  expect((await um<{v:unknown}>(proximo,[])).v).toBeNull();
  await db.query("select public.pix_teste_resultado($1,'CREATED','000201TESTE')",[lote.pedido]);
  expect(await comoLoja(s,pedido,[id,ids.lojaB,null])).toMatchObject({codigo:"000201TESTE"});
  const reservar="select public.pix_carteira_vincular('credito',$1,$2,$3,$4,'cus_01',$5,'WEEKLY') as v";
  const args=[id,ids.lojaB,cliente,JSON.stringify(ficha)];
  expect(await recusa(s,reservar,[...args,"52998224725"])).toBe("42501");
  expect((await um<{v:string}>(reservar,[...args,"11111111111"])).v).toBeNull();
  const t=(await um<{v:string}>(reservar,[...args,"52998224725"])).v;
  expect(t).toBeTruthy();
  await db.query("select public.pix_carteira_responder($1,'CREATED','aut_01')",[t]);
  expect((await um<{v:unknown[]}>("select public.pix_carteira_buscar('cus_01',$1) as v",[hoje])).v).toMatchObject([{id:t,autorizacao:"aut_01",centavos:1400}]);
  await db.exec("insert into privado.pagamento_avisos(id,evento,id_no_provedor,link_id) values ('evt_pix','PAYMENT_RECEIVED','pay_01',null),('evt_link','PAYMENT_RECEIVED','pay_02','lnk_02')");
  const fila="select public.pagamento_avisos_a_processar(10) as v";
  expect((await um<{v:unknown[]}>(fila,[])).v).toMatchObject([{aviso:"evt_pix",id_no_provedor:"pay_01"}]);
  expect((await um<{v:unknown[]}>(fila,[])).v).toEqual([]);
  const registrar="select public.pix_carteira_conferir($1,$2,$3,$4,$5) as v";
  const consultar="select situacao from public.pix_carteira_da_loja('credito',$1)";
  for(const [estado,esperado] of [["pago","pago"],["pago","pago"],["estornado","estornado"],["pago","desconhecida"]]){
    await db.query(registrar,[t,"pay_01",hoje,1400,estado]);
    expect(await linhas(s,consultar,[id])).toEqual([{situacao:esperado}]);
  }
  expect(await linhas(d,consultar,[id])).toEqual([]);
  expect(await recusa(v,consultar,[id])).toBe("42501");
  await db.query(registrar,[t,"pay_02",hoje,1400,"pago"]);
  expect(await linhas(s,consultar,[id])).toEqual([{situacao:"duplicidade"}]);
  await db.query("select public.pix_carteira_conferir($1,'pay_03',$2::date+7,1401,'pago')",[t,hoje]);
  expect(await linhas(s,consultar,[id])).toEqual([{situacao:"duplicidade"},{situacao:"valor_divergente"}]);
  expect(await comoLoja(s,pedido,[id,ids.lojaB,null])).toMatchObject({codigo:null});
  expect(await linhas(s,"select quitada from public.credito_do_cliente($1)",[cliente])).toEqual([{quitada:null},{quitada:null}]);
});

describe("J11 decisão humana de crédito, sem efeito antecipado",()=>{
  async function proposta(loja=ids.lojaA){
    const plano=await planoDoDono(),ana=await naLoja(ids.vendedorAB,loja);
    const c=await comoLoja<Contrato>(ana,CRIAR,[await clienteDaRede(ana),plano,loja===ids.lojaA?itens.a1:itens.b1,10,chave("credito")]);
    return {plano,ana,c};
  }
  it("vendedor solicita e acompanha sem decidir; Dono aprova condições exatas; nenhum estoque, caixa ou parcela antes",async()=>{
    const {ana,c}=await proposta();
    const dono=await naLoja(ids.dono,ids.lojaA);
    const antes=(await db.query("select (select count(*) from public.estoque_movimentos) estoque,(select count(*) from public.caixa_movimentos) caixa,(select count(*) from privado.locacao_recebimentos) recebimentos")).rows;
    expect(await credito(ana,c.id)).toEqual({estado:"aguardando",pode_decidir:false,etag:null,motivo:null});
    const e=(await credito(dono,c.id)).etag!;
    expect(await recusa(ana,DECIDIR,[c.id,"aprovada","Tentativa",e])).toBe("42501");
    expect(await recusa(await naLoja(ids.administrador,ids.lojaA),DECIDIR,[c.id,"aprovada","Tentativa",e])).toBe("42501");
    expect(await recusa(await naLoja(ids.donoOutraOrg,ids.lojaOutraOrg),DECIDIR,[c.id,"aprovada","Tentativa",e])).toBe("P0002");
    expect(await recusa(ana,ENTREGAR,[c.id,"assinatura-ficticia",PAGO])).toBe("OR092");
    expect(await comoLoja(dono,DECIDIR,[c.id,"aprovada","Aprovada fictícia",e])).toBe("aprovada");
    expect(await comoLoja(dono,DECIDIR,[c.id,"aprovada","Aprovada fictícia",e])).toBe("aprovada");
    expect(await recusa(dono,DECIDIR,[c.id,"reprovada","Alterar",e])).toBe("OR004");
    expect(await credito(ana,c.id)).toEqual({estado:"aprovada",pode_decidir:false,etag:null,motivo:null});
    expect((await db.query("select (select count(*) from public.estoque_movimentos) estoque,(select count(*) from public.caixa_movimentos) caixa,(select count(*) from privado.locacao_recebimentos) recebimentos")).rows).toEqual(antes);
    expect(await parcelas(c.id)).toEqual([]);
    await comoLoja(ana,ENTREGAR,[c.id,"assinatura-ficticia",PAGO]);
    expect(await comoLoja(ana,ENTREGAR,[c.id,"assinatura-ficticia",PAGO])).toMatchObject({repetida:true});
    expect((await um<{v:number}>("select count(*)::int as v from privado.locacao_credito_decisoes where contrato_id=$1",[c.id])).v).toBe(1);
  });
  it("gerente só decide após Dono autorizar seu vínculo vigente na loja; revogação bloqueia nova decisão",async()=>{
    const {ana,c}=await proposta(ids.lojaB);
    const dono=await naLoja(ids.dono,ids.lojaB),gerente=await naLoja(ids.gerenteB,ids.lojaB);
    const vinculo=(await um<{id:string}>("select id from public.vinculos where usuario_id=$1 and papel='gerente'",[ids.gerenteB])).id;
    const e=(await credito(dono,c.id)).etag;
    expect((await credito(gerente,c.id)).pode_decidir).toBe(false);
    expect(await recusa(gerente,DECIDIR,[c.id,"aprovada","Tentativa",e])).toBe("42501");
    expect(await recusa(gerente,ALCADA,[vinculo,ids.lojaB,true,"Auto autorização"])).toBe("42501");
    expect(await recusa(await naLoja(ids.dono,ids.lojaA),ALCADA,[vinculo,ids.lojaA,true,"Loja errada"])).toBe("P0002");
    expect(await comoLoja(dono,ALCADA,[vinculo,ids.lojaB,true,"Autorização fictícia"])).toBe(true);
    expect(await comoLoja(dono,"select public.locacao_credito_alcadas() as v")).toMatchObject([{vinculo,ativo:true}]);
    expect((await credito(gerente,c.id)).pode_decidir).toBe(true);
    expect(await comoLoja(dono,ALCADA,[vinculo,ids.lojaB,false,"Revogação fictícia"])).toBe(false);
    expect(await recusa({...gerente,amr:amrDaSenha(31*60)},DECIDIR,[c.id,"aprovada","Revogada",e])).toBe("42501");
    expect(await comoLoja(dono,ALCADA,[vinculo,ids.lojaB,true,"Autorização fictícia"])).toBe(true);
    expect(await comoLoja(gerente,DECIDIR,[c.id,"reprovada","Condições não aprovadas",e])).toBe("reprovada");
    expect(await recusa(ana,ENTREGAR,[c.id,"assinatura-ficticia",PAGO])).toBe("OR092");
    expect((await credito(ana,c.id)).estado).toBe("reprovada");
  });
  it("proposta modificada não aceita etag antigo nem entrega com decisão de outras condições",async()=>{
    const {ana,c}=await proposta();
    const dono=await naLoja(ids.dono,ids.lojaA);
    const e=(await credito(dono,c.id)).etag;
    await db.query("update public.locacao_contratos set dia_vencimento=11 where id=$1",[c.id]);
    expect(await recusa(dono,DECIDIR,[c.id,"aprovada","Desatualizada",e])).toBe("OR004");
    await aprovar(c.id);
    await db.query("update public.locacao_contratos set dia_vencimento=12 where id=$1",[c.id]);
    expect((await credito(ana,c.id)).estado).toBe("desatualizada");
    expect(await recusa(ana,ENTREGAR,[c.id,"assinatura-ficticia",PAGO])).toBe("OR092");
    expect(await parcelas(c.id)).toEqual([]);
  });
});

it("histórico ativo anterior à migração conserva replay e não recebe aprovação fictícia; rollback com decisão recusa",async()=>{
  const nome="20261229171000_locacao_credito_decisao_humana.sql";
  const mig=migrations().find(m=>m.nome===nome)!;
  const plano=await planoDoDono(),ana=await naLoja(ids.vendedorA,ids.lojaA);
  const cliente=await clienteDaRede(ana);
  const c=await comoLoja<Contrato>(ana,CRIAR,[cliente,plano,itens.a1,10,chave("legado")]);
  // DDL somente no banco em memória, simulando contrato anterior à nova regra.
  await db.exec(reversao(nome));
  await comoLoja(ana,ENTREGAR,[c.id,"assinatura-legada",PAGO]);
  await db.exec(mig.sql);
  expect((await credito(ana,c.id)).estado).toBe("historico_sem_decisao");
  expect(await comoLoja(ana,ENTREGAR,[c.id,"assinatura-legada",PAGO])).toMatchObject({repetida:true});
  const novo=await comoLoja<Contrato>(ana,CRIAR,[cliente,plano,itens.a2,10,chave("nova")]);
  expect(await recusa(ana,ENTREGAR,[novo.id,"assinatura-ficticia",PAGO])).toBe("OR092");
  await aprovar(novo.id);
  expect(await erroDe(()=>db.exec(reversao(nome)))).toBe("55000");
  expect((await credito(ana,novo.id)).estado).toBe("aprovada");
});

it("alçada esperada da loja A não vira concessão em B, mesmo com o gerente vinculado às duas lojas",async()=>{
  // O esquema vigente só permite gerente de escopo unidade. Dois vínculos válidos da mesma pessoa, sem burlar a regra.
  const vincular=async(unidade:string)=>(await db.query<{id:string}>("insert into public.vinculos(usuario_id,organizacao_id,papel,escopo,unidade_id) values($1,$2,'gerente','unidade',$3) returning id",[ids.semVinculo,ids.organizacao,unidade])).rows[0]!.id;
  const gerente=await vincular(ids.lojaA),gerenteB=await vincular(ids.lojaB);
  const dono=await naLoja(ids.dono,ids.lojaA);
  expect(await comoLoja(dono,"select public.locacao_credito_alcadas() as v")).toMatchObject([{vinculo:gerente,ativo:false}]);
  await comoLoja(dono,"select public.selecionar_unidade($1) as v",[ids.lojaB]);
  const visiveis=await comoLoja<{vinculo:string;ativo:boolean}[]>(dono,"select public.locacao_credito_alcadas() as v");
  expect(visiveis).toContainEqual(expect.objectContaining({vinculo:gerenteB,ativo:false}));
  expect(visiveis.some(x=>x.vinculo===gerente)).toBe(false);
  const auditoria=async()=>(await um<{v:number}>("select count(*)::int as v from public.auditoria where acao='locacao.credito_alcada_definida'")).v;
  const antes=await auditoria();
  expect(await recusa(dono,ALCADA,[gerente,ids.lojaA,true,"Formulário antigo"])).toBe("42501");
  expect(await recusa(dono,ALCADA,[gerente,ids.lojaB,true,"Vínculo antigo"])).toBe("P0002");
  expect((await um<{v:number}>("select count(*)::int as v from privado.locacao_credito_alcadas where vinculo_id=any($1::uuid[])",[[gerente,gerenteB]])).v).toBe(0);
  expect(await auditoria()).toBe(antes);
  expect(await comoLoja(dono,ALCADA,[gerenteB,ids.lojaB,true,"Confirmação da loja B"])).toBe(true);
  expect((await db.query("select unidade_id,ativo from privado.locacao_credito_alcadas where vinculo_id=any($1::uuid[])",[[gerente,gerenteB]])).rows).toEqual([{unidade_id:ids.lojaB,ativo:true}]);
});
it("decisão financeira exige autenticação recente depois da autoridade, sem efeitos com AMR vencido ou ausente",async()=>{
  const plano=await planoDoDono(),ana=await naLoja(ids.vendedorA,ids.lojaA);
  const c=await comoLoja<Contrato>(ana,CRIAR,[await clienteDaRede(ana),plano,itens.a1,10,chave("credito-amr")]);
  const dono=await naLoja(ids.dono,ids.lojaA),e=(await credito(dono,c.id)).etag;
  const retrato=()=>db.query("select (select count(*) from privado.locacao_credito_decisoes) decisoes,(select count(*) from public.estoque_movimentos) estoque,(select count(*) from public.caixa_movimentos) caixa,(select count(*) from privado.locacao_recebimentos) recebimentos,(select count(*) from public.auditoria where acao='locacao.credito_decidido') auditoria");
  const antes=(await retrato()).rows;
  for(const amr of [amrDaSenha(31*60),null,[{method:"token_refresh",timestamp:Math.floor(Date.now()/1000)}]] as (Amr|null)[]){
    expect(await recusa({...dono,amr},DECIDIR,[c.id,"aprovada","Confirmação fictícia",e])).toBe("OR033");
    expect((await retrato()).rows).toEqual(antes);
  }
  expect(await recusa({...ana,amr:null},DECIDIR,[c.id,"aprovada","Sem autorização",e])).toBe("42501");
  expect(await comoLoja({...dono,amr:amrDaSenha()},DECIDIR,[c.id,"aprovada","Confirmação fictícia",e])).toBe("aprovada");
  expect(await parcelas(c.id)).toEqual([]);
  expect(await item(itens.a1)).toMatchObject({situacao:"disponivel",em_estoque:true});
});


describe("J11 B1 canal privado informativo",()=>{
 const criarLink="select public.locacao_solicitacao_criar($1,$2,$3,$4,$5) v";
 const revogarLink="select public.locacao_solicitacao_revogar($1,$2) v";
 const abrirLink=(t:string,s:string,aviso="canal-sem-coleta-v1")=>comoUsuario(db,null,async()=>(await db.query<{v:boolean}>("select public.locacao_solicitacao_abrir($1,$2,$3) v",[t,s,aviso])).rows[0]?.v);
 const verSessao=(s:string)=>comoUsuario(db,null,async()=>(await db.query<{v:boolean}>("select public.locacao_solicitacao_sessao($1) v",[s])).rows[0]?.v);
 const ligar=()=>db.exec("update privado.locacao_solicitacao_config set habilitada=true");
 const proposta=async()=>{
  const plano=await planoDoDono(), vendedor=await naLoja(ids.vendedorA,ids.lojaA),don=await naLoja(ids.dono,ids.lojaA),cliente=await clienteDaRede(vendedor);
  const c=await comoLoja<Contrato>(vendedor,CRIAR,[cliente,plano,itens.a1,10,chave("b1")]);
  return {c:c.id,vendedor,don,etag:(await credito(don,c.id)).etag};
 };
 it("desligado, sem alçada, loja/rede erradas e etag inválido não criam; sem efeitos na proposta",async()=>{
  const {c,don,vendedor,etag}=await proposta();
  expect(await comoLoja(don,criarLink,[c,ids.lojaA,etag,"a".repeat(64),15])).toBe(false);
  expect(await abrirLink("a".repeat(64),"b".repeat(64))).toBe(false);expect(await verSessao("b".repeat(64))).toBe(false);
  await ligar();expect(await recusa(vendedor,criarLink,[c,ids.lojaA,etag,"a".repeat(64),15])).toBe("42501");
  expect(await recusa(don,criarLink,[c,ids.lojaB,etag,"a".repeat(64),15])).toBe("42501");expect(await comoLoja(don,criarLink,[c,ids.lojaA,"f".repeat(32),"a".repeat(64),15])).toBe(false);
  expect(await comoLoja(don,criarLink,[c,ids.lojaA,etag,"a".repeat(64),31])).toBe(false);
  expect((await um<{n:number}>("select count(*)::int n from privado.locacao_solicitacoes")).n).toBe(0);
  expect((await credito(don,c)).estado).toBe("aguardando");expect(await parcelas(c)).toEqual([]);
 });
 it("uso único, ciência versão, hashes privados, revogação e reemissão não confundem crédito",async()=>{
  const {c,don,etag}=await proposta();await ligar();const t="a".repeat(64),s="b".repeat(64);
  expect(await comoLoja(don,criarLink,[c,ids.lojaA,etag,t,15])).toBe(true);
  expect(await abrirLink(t,s,"outro-aviso")).toBe(false);expect(await abrirLink("c".repeat(64),s)).toBe(false);
  expect(await abrirLink(t,s)).toBe(true);expect(await abrirLink(t,"d".repeat(64))).toBe(false);expect(await verSessao(s)).toBe(true);
  expect(await verSessao("d".repeat(64))).toBe(false);
  const priv=await um<{token_hash:string;sessao_hash:string;ciencia:boolean;finalidade:string}>("select token_hash,sessao_hash,ciencia_em is not null ciencia,finalidade from privado.locacao_solicitacoes where contrato_id=$1",[c]);
  expect(priv).toEqual({token_hash:t,sessao_hash:s,ciencia:true,finalidade:"informacao-solicitacao-v1"});
  expect(await comoUsuario(db,null,()=>erroDe(()=>db.query("select token_hash from privado.locacao_solicitacoes")))).toBe("42501");
  expect(await comoLoja(don,criarLink,[c,ids.lojaA,etag,"e".repeat(64),15])).toBe(true);expect(await verSessao(s)).toBe(false);expect(await abrirLink("e".repeat(64),"f".repeat(64))).toBe(true);
  expect(await comoLoja(don,revogarLink,[c,ids.lojaA])).toBe(true);expect(await verSessao("f".repeat(64))).toBe(false);
  expect((await credito(don,c)).estado).toBe("aguardando");expect(await parcelas(c)).toEqual([]);
 });
 it("gerente só emite com alçada recente vigente; revogar/reautorizar não ressuscita sessão",async()=>{
  const {c,don,etag}=await proposta();await ligar();
  const vinculo=(await db.query<{id:string}>("insert into public.vinculos(usuario_id,organizacao_id,papel,escopo,unidade_id) values($1,$2,'gerente','unidade',$3) returning id",[ids.semVinculo,ids.organizacao,ids.lojaA])).rows[0]!.id;
  const gerente=await naLoja(ids.semVinculo,ids.lojaA);
  expect(await recusa(gerente,criarLink,[c,ids.lojaA,etag,"a".repeat(64),15])).toBe("42501");
  expect(await comoLoja(don,ALCADA,[vinculo,ids.lojaA,true,"Autorização fictícia"])).toBe(true);
  expect(await comoLoja(gerente,criarLink,[c,ids.lojaA,etag,"a".repeat(64),15])).toBe(true);
  expect(await abrirLink("a".repeat(64),"b".repeat(64))).toBe(true);
  expect(await comoLoja(don,ALCADA,[vinculo,ids.lojaA,false,"Revogação fictícia"])).toBe(false);
  expect(await verSessao("b".repeat(64))).toBe(false);
  expect(await comoLoja(don,ALCADA,[vinculo,ids.lojaA,true,"Nova autorização fictícia"])).toBe(true);
  expect(await verSessao("b".repeat(64))).toBe(false);
 });
 it("reversão descarta somente estrutura vazia/desligada, não histórico nem configuração ativa",async()=>{
  const sql=reversao("20261229172000_locacao_solicitacao_privada.sql");
  await db.exec("savepoint volta");await db.exec(sql);await db.exec("rollback to savepoint volta;release savepoint volta");
  await ligar();expect(await erroDe(()=>db.exec(sql))).toBe("55000");
  const {c,don,etag}=await proposta();expect(await comoLoja(don,criarLink,[c,ids.lojaA,etag,"a".repeat(64),15])).toBe(true);
  await db.exec("update privado.locacao_solicitacao_config set habilitada=false");expect(await erroDe(()=>db.exec(sql))).toBe("55000");
 });
 it("expiração e alteração das condições invalidam sessão; gate desligado revoga acesso imediatamente",async()=>{
  const {c,don,etag}=await proposta();await ligar();const t="a".repeat(64),s="b".repeat(64);
  expect(await comoLoja(don,criarLink,[c,ids.lojaA,etag,t,15])).toBe(true);
  await db.query("update privado.locacao_solicitacoes set criado_em=clock_timestamp()-interval '20 minutes',expira_em=clock_timestamp()-interval '5 minutes' where contrato_id=$1",[c]);expect(await abrirLink(t,s)).toBe(false);
  expect(await comoLoja(don,criarLink,[c,ids.lojaA,etag,"c".repeat(64),15])).toBe(true);
  expect(await abrirLink("c".repeat(64),s)).toBe(true);
  await db.exec("update privado.locacao_solicitacao_config set habilitada=false");expect(await verSessao(s)).toBe(false);
  await ligar();expect(await verSessao(s)).toBe(false);
  expect(await comoLoja(don,criarLink,[c,ids.lojaA,etag,"d".repeat(64),15])).toBe(true);
  expect(await abrirLink("d".repeat(64),"e".repeat(64))).toBe(true);
  await db.query("update public.locacao_contratos set dia_vencimento=11 where id=$1",[c]);expect(await verSessao("e".repeat(64))).toBe(false);
 });
});

describe("J11 lista de crédito paginada",()=>{
 const sql="select public.locacao_contratos_pagina($1,$2,$3,$4) v";
 type Pagina={autoridade:boolean;proximo:string|null;linhas:{id:string;numero:string;credito:string;pode_decidir:boolean;cliente_nome:string;variante_nome:string}[]};
 const pagina=(s:Sessao,st:string|null=null,cr:string|null=null,cursor:string|null=null,limite=50)=>comoLoja<Pagina>(s,sql,[st,cr,cursor,limite]);
 const fixture=async()=>{
  const plano=await planoDoDono(),ana=await naLoja(ids.vendedorA,ids.lojaA),dono=await naLoja(ids.dono,ids.lojaA),cli=await clienteDaRede(ana);
  const a=await comoLoja<Contrato>(ana,CRIAR,[cli,plano,itens.a1,10,chave("fila-a")]);
  const b=await comoLoja<Contrato>(ana,CRIAR,[cli,plano,itens.a2,10,chave("fila-b")]);
  expect(await comoLoja(dono,DECIDIR,[b.id,"reprovada","Motivo fictício nunca na lista",(await credito(dono,b.id)).etag])).toBe("reprovada");
  return {a,b,ana,dono};
 };
 it("Dono/gerente vigente decide só proposta aguardando; vendedor acompanha; sem motivo nem ID cliente/IMEI",async()=>{
  const {a,b,ana,dono}=await fixture();
  const p=await pagina(dono,"proposta");expect(p.autoridade).toBe(true);
  expect(p.linhas.map(l=>[l.id,l.credito,l.pode_decidir])).toEqual([[b.id,"reprovada",false],[a.id,"aguardando",true]]);
  expect(p.linhas[0]?.variante_nome).toBe(p.linhas[1]?.variante_nome);
  for(const l of p.linhas){expect(l.credito).toBe((await credito(dono,l.id)).estado);expect(l).not.toHaveProperty("motivo");expect(l).not.toHaveProperty("cliente_id");expect(l).not.toHaveProperty("imei");}
  expect((await pagina(ana,"proposta","aguardando")).linhas).toMatchObject([{id:a.id,pode_decidir:false}]);
  const v=(await db.query<{id:string}>("insert into public.vinculos(usuario_id,organizacao_id,papel,escopo,unidade_id) values($1,$2,'gerente','unidade',$3) returning id",[ids.semVinculo,ids.organizacao,ids.lojaA])).rows[0]!.id;
  const gerente=await naLoja(ids.semVinculo,ids.lojaA);
  expect((await pagina(gerente)).autoridade).toBe(false);expect(await comoLoja(dono,ALCADA,[v,ids.lojaA,true,"Alçada fictícia"])).toBe(true);
  expect((await pagina(gerente,"proposta","aguardando")).linhas).toMatchObject([{id:a.id,pode_decidir:true}]);
  expect(await comoLoja(dono,ALCADA,[v,ids.lojaA,false,"Revogada"])).toBe(false);expect((await pagina(gerente)).autoridade).toBe(false);
  const donoB=await naLoja(ids.dono,ids.lojaB);expect((await pagina(donoB)).linhas).toEqual([]);
  expect(await recusa(dono,sql,["ruim",null,null,50])).toBe("22023");
  expect(await recusa(dono,sql,[null,null,"9223372036854775808",50])).toBe("22023");
  expect(await parcelas(a.id)).toEqual([]);
  expect(await comoLoja(dono,DECIDIR,[a.id,"aprovada","Análise fictícia",(await credito(dono,a.id)).etag])).toBe("aprovada");
  expect((await pagina(dono,"proposta","aprovada")).linhas).toMatchObject([{id:a.id,credito:"aprovada",pode_decidir:false}]);
  await db.query("update public.locacao_contratos set dia_vencimento=11 where id=$1",[b.id]);
  expect((await pagina(dono,"proposta","desatualizada")).linhas).toMatchObject([{id:b.id,credito:(await credito(dono,b.id)).estado,pode_decidir:false}]);
  // Cancelar uma nova proposta sem decisão não forja aprovação histórica.
  await comoLoja(dono,"select public.locacao_contrato_cancelar($1,'Cancelamento fictício') v",[a.id]);
  const base=(await db.query<{cliente_id:string;plano_id:string;item_serializado_id:string}>("select cliente_id,plano_id,item_serializado_id from public.locacao_contratos where id=$1",[a.id])).rows[0]!;
  const legado=await comoLoja<Contrato>(ana,CRIAR,[base.cliente_id,base.plano_id,base.item_serializado_id,10,chave("fila-legado")]);
  await comoLoja(dono,"select public.locacao_contrato_cancelar($1,'Cancelamento fictício') v",[legado.id]);
  expect((await pagina(dono,"cancelado","historico_sem_decisao")).linhas).toMatchObject([{id:legado.id,credito:(await credito(dono,legado.id)).estado,pode_decidir:false}]);
 });
 it("reversão da lista remove somente RPC nova e mantém consulta antiga e decisão",async()=>{
  const {a,b,dono}=await fixture();await db.exec("savepoint reverter_lista");
  await db.exec(reversao("20261229174000_locacao_lista_credito.sql"));
  expect((await um<{v:string|null}>("select to_regprocedure('public.locacao_contratos_pagina(text,text,text,integer)')::text v")).v).toBeNull();
  expect((await comoLoja<{id:string}[]>(dono,"select jsonb_agg(x) v from public.locacao_contratos('proposta') x")).map(x=>x.id)).toContain(a.id);
  expect((await credito(dono,b.id)).estado).toBe("reprovada");
  await db.exec("rollback to savepoint reverter_lista;release savepoint reverter_lista");
  expect((await pagina(dono,"proposta","aguardando")).linhas).toMatchObject([{id:a.id}]);
 });
 it("filtra antes de limite: proposta mais antiga continua achável após 501 decisões e cursor bigint fica exato",async()=>{
  const {a,b,dono}=await fixture();
  const imeis=Array.from({length:501},(_,i)=>comDigitoLuhn("357000000"+String(i).padStart(5,"0")));
  // Fixture em massa: identidades sintéticas distintas; sem operação comercial ou baixa.
  const novos=(await db.query<{id:string}>("insert into public.itens_serializados(organizacao_id,variante_id,unidade_id,imei) select $1,$2,$3,x from unnest($4::text[]) x returning id",[ids.organizacao,cat.aparelho,ids.lojaA,imeis])).rows.map(r=>r.id);
  const cloneSql=`insert into public.locacao_contratos(numero,organizacao_id,unidade_id,cliente_id,plano_id,variante_id,item_serializado_id,valor_mensal_centavos,prazo_meses,caucao_centavos,multa_bp,juros_mes_bp,versao_contrato,dia_vencimento,chave,criado_por) overriding system value
   select case n when 1 then 9007199254740993 when 2 then 9007199254740992 else 10000+n end,c.organizacao_id,c.unidade_id,c.cliente_id,c.plano_id,c.variante_id,x,c.valor_mensal_centavos,c.prazo_meses,c.caucao_centavos,c.multa_bp,c.juros_mes_bp,c.versao_contrato,c.dia_vencimento,'fila-fixture:'||x::text,c.criado_por
   from public.locacao_contratos c cross join unnest($2::uuid[]) with ordinality as ids(x,n) where c.id=$1 returning id`;
  const contratos=(await db.query<{id:string}>(cloneSql,[b.id,novos])).rows.map(r=>r.id);
  await db.query(`insert into privado.locacao_credito_decisoes(contrato_id,organizacao_id,unidade_id,decisao,condicoes,decidido_por,vinculo_id,motivo)
   select c.id,c.organizacao_id,c.unidade_id,'reprovada',privado.locacao_credito_condicoes(c),d.decidido_por,d.vinculo_id,'Fixture de carga'
   from public.locacao_contratos c cross join privado.locacao_credito_decisoes d where c.id=any($1::uuid[]) and d.contrato_id=$2`,[contratos,b.id]);
  expect((await pagina(dono,"proposta","aguardando")).linhas).toMatchObject([{id:a.id,credito:"aguardando"}]);
  expect((await pagina(dono,"proposta","aguardando")).proximo).toBeNull();
  const primeira=await pagina(dono,"proposta");expect(primeira.linhas.length).toBe(50);expect(primeira.linhas.some(l=>l.id===a.id)).toBe(false);expect(primeira.proximo).not.toBeNull();
  // Identidade bigint acima do limite seguro de Number, no banco isolado.
  const p=await pagina(dono,"proposta","reprovada",null,1);
  expect(p.linhas[0]?.numero).toBe("9007199254740993");expect(p.proximo).toBe("9007199254740993");
  const q=await pagina(dono,"proposta","reprovada",p.proximo,1);expect(q.linhas[0]?.numero).toBe("9007199254740992");
  expect(q.linhas[0]?.id).not.toBe(p.linhas[0]?.id);
  const todos:string[]=[];let cursor:string|null=null;let paginas=0;
  do {const pag=await pagina(dono,"proposta","reprovada",cursor,100);todos.push(...pag.linhas.map(l=>l.id));cursor=pag.proximo;paginas++;expect(paginas).toBeLessThanOrEqual(6);}while(cursor!==null);
  expect(todos).toHaveLength(502);expect(new Set(todos).size).toBe(502);expect(todos).toContain(b.id);expect(todos).not.toContain(a.id);

 });
});
