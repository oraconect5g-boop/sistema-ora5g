// Lote PAY-014a (24/11/2026; ORA-PAY-014, ORA-ONLINE-002 e ORA-PAY-008; ADR-025; migration do pagamento pelo site): o
// pagamento do pedido do site pela Asaas, com o Pix pelo link de pagamento. O visitante pede para pagar; o worker cria o
// link, recebe os avisos (só com o token conferido) e pergunta de novo à Asaas; só a reconsulta confirma, e o banco confere
// o link, o valor e a passagem da situação. Token, links e pagamentos FICTÍCIOS; cada teste numa transação desfeita.
import { createHash } from "node:crypto";

import type { PGlite } from "@electric-sql/pglite";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { comoUsuario, criarBanco, migrations, reversao, type Sessao } from "./banco-de-teste";
import { ids, montarCenario } from "./cenario";
import { cat, montarCatalogo } from "./cenario-catalogo";

const TOKEN = "token-ficticio-do-aviso-da-asaas-0123456789abcdef";
const IMPRESSAO = createHash("sha256").update(TOKEN, "utf8").digest("hex");

let db: PGlite;
beforeAll(async () => {
  db = await criarBanco();
  await montarCenario(db);
  await montarCatalogo(db);
});
beforeEach(async () => {
  await db.exec("begin");
  await db.query("update public.produtos set publicar_online = true where id = any($1)", [[cat.produtoAparelho, cat.produtoCapa]]);
});
afterEach(async () => { await db.exec("rollback"); });
afterAll(async () => { await db.close(); });

let sessoes = 0;
let chaves = 0;
let whatsapps = 0;
const chave = (p: string) => `${p}:pagamento:${String(++chaves).padStart(5, "0")}`;
const novoWhatsapp = () => `419876${String(++whatsapps).padStart(5, "0")}`;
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
  const s = { usuario, sessao: `4e200000-0000-4000-8000-${String(++sessoes).padStart(12, "0")}` };
  await comoUsuario(db, s, () => db.query("select public.selecionar_unidade($1)", [unidade]));
  return s;
}
type Pagamento = { disponivel: boolean; situacao: string | null; link: string | null; valor_centavos: number | null; pago_em: string | null };
type Pedido = { codigo: string; situacao: string; expira_em: string; total_centavos: number; pagamento: Pagamento };
/** Um pedido do site (o visitante), com o WhatsApp dele. */
async function pedido(itens: string[] = [cat.capa], loja = ids.lojaA) {
  const whatsapp = novoWhatsapp();
  const p = await comoUsuario(db, null, async () => (await db.query<{ v: Pedido }>("select public.loja_pedir($1, $2, $3::jsonb, $4, $5, $6) as v",
    [ids.organizacao, loja, JSON.stringify(itens.map((v) => ({ variante: v }))), "Cliente do Site", whatsapp, chave("p")])).rows[0]?.v as Pedido);
  return { ...p, whatsapp };
}
const visitante = <T>(sql: string, params: unknown[]) => comoUsuario(db, null, async () => (await db.query<{ v: T }>(sql, params)).rows[0]?.v as T);
const recusaAoVisitante = (sql: string, params: unknown[]) => comoUsuario(db, null, () => erroDe(() => db.query(sql, params)));
const PAGAR = "select public.loja_pagamento_pedir($1, $2, $3) as v";
const pagar = (p: { codigo: string; whatsapp: string }) => visitante<Pedido | null>(PAGAR, [ids.organizacao, p.codigo, p.whatsapp]);
const consultar = (p: { codigo: string; whatsapp: string }) =>
  visitante<Pedido | null>("select public.loja_pedido_consultar($1, $2, $3) as v", [ids.organizacao, p.codigo, p.whatsapp]);
const RECEBER = "select public.pagamento_aviso_receber($1, $2::jsonb) as v";
const receber = (aviso: Record<string, unknown>, token = TOKEN) => visitante<string>(RECEBER, [token, JSON.stringify(aviso)]);
/** O worker dos pagamentos (a chave secreta do servidor). */
async function servico<T>(sql: string, params: unknown[] = []): Promise<T> {
  await db.exec("set role service_role");
  try { return (await db.query<{ v: T }>(sql, params)).rows[0]?.v as T; } finally { await db.exec("reset role"); }
}
async function recusaAoServico(sql: string, params: unknown[] = []) {
  await db.exec("set role service_role");
  try { return await erroDe(() => db.query(sql, params)); } finally { await db.exec("reset role"); }
}
const ligar = () => servico<boolean>("select public.pagamento_ligar('sandbox', 'wh_ficticio_1', $1) as v", [IMPRESSAO]);
type ACriar = { id: string; valor_centavos: number; tentativa: number; codigo: string; vence_em: string };
const aCriar = () => servico<ACriar[]>("select public.pagamentos_a_criar(10) as v");
const registrarLink = (id: string, link: string) => servico<string>("select public.pagamento_link_registrar($1, $2, $3) as v", [id, link, `https://sandbox.asaas.com/c/${link}`]);
/** O id do pedido (para a loja cancelar). */
const idDoPedido = async (codigo: string) => (await db.query<{ id: string }>("select id from public.loja_pedidos where codigo = $1", [codigo])).rows[0]?.id as string;
const pagamentoDo = async (codigo: string) => (await db.query<Record<string, unknown>>(
  "select pg.* from public.loja_pagamentos pg join public.loja_pedidos p on p.id = pg.pedido_id where p.codigo = $1", [codigo])).rows[0];
/** O pedido pago a caminho: ligado, o visitante pediu, o worker criou o link. Devolve o pedido e o id do pagamento. */
async function aguardando(link: string, itens: string[] = [cat.capa]) {
  const p = await pedido(itens);
  await pagar(p);
  const lote = await aCriar();
  const item = lote.find((x) => x.codigo === p.codigo) as ACriar;
  expect(await registrarLink(item.id, link)).toBe("registrado");
  return { ...p, pagamento: item.id };
}
type Consulta = { situacao: string; valor_centavos: number; link: string; id_no_provedor: string };
const aplicar = (aviso: string, consulta: Consulta) => servico<string>("select public.pagamento_consulta_aplicar($1, $2::jsonb) as v", [aviso, JSON.stringify(consulta)]);
const avisoDe = (id: string, link: string, evento = "PAYMENT_RECEIVED", valor: number | null = 79, pagamento = `pay_${id}`) =>
  ({ id, evento, pagamento, link, valor, situacao: evento === "PAYMENT_REFUNDED" ? "REFUNDED" : "RECEIVED" });

describe("ciclo da autorização de Pix Automático (apenas estado e histórico)", () => {
  const conta = "conta_1";
  const autorizacao = "aut_1";
  const entrada = (id: string, origem = conta) => ({
    id, evento: "PIX_AUTOMATIC_RECURRING_AUTHORIZATION_ACTIVATED", conta: origem, autorizacao,
  });
  const consultar = (id: string) => servico<unknown>("select public.pix_autorizacao_do_aviso($1) as v", [id]);
  const aplicarEstado = (id: string, tentativa: string, estado: string) =>
    servico<boolean>("select public.pix_autorizacao_atualizar($1,$2,$3) as v", [id,tentativa,estado]);
  async function tentativa() {
    const r = await db.query<{id:string}>(`insert into privado.pix_carteira_tentativas
      (carteira,contrato,unidade,cliente,inicio,fim,valor,cliente_asaas,ciclo)
      values ('credito',gen_random_uuid(),$1,gen_random_uuid(),'2026-12-01','2027-01-01',1500,'cus_1','MONTHLY') returning id`, [ids.lojaA]);
    return r.rows[0]!.id;
  }
  it("só o vínculo da mesma conta avança após consulta, mantendo avisos repetidos e terminais", async () => {
    await ligar();
    const t = await tentativa();
    expect(await recusaAoVisitante(RECEBER, ["token_invalido",JSON.stringify(entrada("evt_ativou"))])).toBe("42501");
    expect(await receber(entrada("evt_ativou"))).toBe("guardado");
    expect(await receber(entrada("evt_ativou"))).toBe("repetido");
    await db.query("update privado.pagamento_avisos set recebido_em=now()-interval '3 days' where id='evt_ativou'");
    expect(await servico("select public.pagamento_avisos_a_processar(20) as v")).toEqual([]);
    expect(await consultar("evt_ativou")).toBe("reconsultar");
    expect(await servico("select public.pix_responder_na_conta($1,'CREATED',$2,$3,'sandbox') as v",[t,autorizacao,conta])).toBe(true);
    expect(await servico("select public.pagamento_avisos_a_processar(20) as v")).toMatchObject([{ aviso:"evt_ativou" }]);
    expect(await consultar("evt_ativou")).toMatchObject({ id:t,conta,autorizacao,cliente:"cus_1",centavos:1500 });
    expect(await aplicarEstado("evt_ativou", t, "CREATED")).toBe(false);
    await db.query("update privado.pagamento_avisos set tentativas=20,reservado_ate=now()-interval '2 hours' where id='evt_ativou'");
    expect(await servico("select public.pagamento_avisos_a_processar(20) as v")).toEqual([]);
    expect(await receber(entrada("evt_ativou"))).toBe("repetido");
    expect(await servico("select public.pagamento_avisos_a_processar(20) as v")).toEqual([]);
    expect(await receber(entrada("evt_ativacao_seguinte"))).toBe("guardado");
    expect(await servico("select public.pagamento_avisos_a_processar(20) as v")).toMatchObject([{ aviso:"evt_ativacao_seguinte" }]);
    expect(await aplicarEstado("evt_ativacao_seguinte", t, "ACTIVE")).toBe(true);
    const contrato = (await db.query<{contrato:string}>("select contrato from privado.pix_carteira_tentativas where id=$1",[t])).rows[0]!.contrato;
    await db.query(`insert into privado.pix_adesoes_teste(contrato,carteira,unidade,cliente,solicitado_por,asaas,iniciado_em,resposta)
      select contrato,carteira,unidade,cliente,$2,cliente_asaas,now()-interval '2 hours','CREATED' from privado.pix_carteira_tentativas where id=$1`,[t,ids.dono]);
    const gerente = await naLoja(ids.dono,ids.lojaA);
    const consultaDaLoja = "select public.pix_adesao_teste('credito',$1,$2) as v";
    expect((await comoUsuario(db,gerente,()=>db.query(consultaDaLoja,[contrato,ids.lojaA]))).rows).toEqual([{v:{estado:"ACTIVE",codigo:null}}]);
    const outraLoja = await naLoja(ids.dono,ids.lojaB);
    expect((await comoUsuario(db,outraLoja,()=>db.query(consultaDaLoja,[contrato,ids.lojaB]))).rows).toEqual([{v:null}]);
    expect(await receber(entrada("evt_outra", "outra_conta"))).toBe("guardado");
    expect(await consultar("evt_outra")).toBe("sem_vinculo");
    expect(await aplicarEstado("evt_outra", t, "CANCELLED")).toBe(false);
    expect(await receber({...entrada("evt_fim"),evento:"PIX_AUTOMATIC_RECURRING_AUTHORIZATION_CANCELLED"})).toBe("guardado");
    expect(await aplicarEstado("evt_fim",t,"ACTIVE")).toBe(false);
    expect(await aplicarEstado("evt_fim",t,"CANCELLED")).toBe(true);
    expect(await receber(entrada("evt_atrasado"))).toBe("guardado");
    expect(await aplicarEstado("evt_atrasado",t,"ACTIVE")).toBe(true);
    expect((await db.query<{estado:string}>("select estado from privado.pix_carteira_tentativas where id=$1",[t])).rows[0]?.estado).toBe("CANCELLED");
    expect((await db.query<{resultado:string}>("select resultado from privado.pagamento_avisos where id='evt_atrasado'")).rows[0]?.resultado).toBe("autorizacao_estado_divergente");
    expect((await db.query("select * from privado.pix_carteira_conferencias")).rows).toEqual([]);
    expect(await recusaAoVisitante("select public.pix_autorizacao_atualizar($1,$2,'ACTIVE')",["evt_fim",t])).toBe("42501");
  });
  it("reverte e reaplica a migração quando ainda não recebeu evidências", async () => {
    const nome = "20261221231500_pix_estado_da_autorizacao.sql";
    await db.exec(reversao(nome));
    expect((await db.query("select to_regprocedure('public.pix_autorizacao_do_aviso(text)') as f")).rows).toEqual([{f:null}]);
    await db.exec(migrations().find(m => m.nome === nome)!.sql);
    expect(await consultar("ausente")).toBe("sem_vinculo");
  });
  it("a falha anterior ao envio libera a solicitação para nova conferência dentro da janela", async () => {
    await ligar();
    const q = await db.query<{id:string}>(`insert into privado.pix_adesoes_teste(contrato,carteira,unidade,cliente,solicitado_por,asaas)
      values(gen_random_uuid(),'credito',$1,gen_random_uuid(),$2,'cus_1') returning id`,[ids.lojaA,ids.dono]);
    const pedido = q.rows[0]!.id;
    expect(await servico("select public.pix_teste_proximo() as v")).toMatchObject({pedido});
    expect(await servico("select public.pix_teste_resultado($1,'aguardar_conta',null) as v",[pedido])).toBe(true);
    expect(await servico("select public.pix_teste_proximo() as v")).toMatchObject({pedido});
    expect((await db.query("select * from privado.pix_carteira_tentativas")).rows).toEqual([]);
  });
  it("preserva tentativa antiga sem atribuir conta presumida", async () => {
    await ligar();
    const t = await tentativa();
    await servico("select public.pix_carteira_responder($1,'CREATED',$2) as v", [t,autorizacao]);
    await receber(entrada("evt_legado"));
    expect(await consultar("evt_legado")).toBe("sem_vinculo");
    expect(await erroDe(() => db.exec(reversao("20261221231500_pix_estado_da_autorizacao.sql")))).toBe("55000");
    expect(await aplicarEstado("evt_legado", t, "ACTIVE")).toBe(false);
  });
});

describe("instruções do Pix Automático", () => {
  const nome = "20261221234500_pix_instrucoes_de_pagamento.sql";
  const aviso = (id:string, etapa:string, instrucao="inst", cobranca="pay_01") => ({
    id, evento:"PIX_AUTOMATIC_RECURRING_PAYMENT_INSTRUCTION_"+etapa,
    conta:"conta_01", autorizacao:"aut_01", instrucao, cobranca,
  });
  const leitura = {vencimento:"2027-02-01",data:"2027-02-01",centavos:1500,estado:"SCHEDULED",retentativa:null,motivo:null};
  const aplicarInstrucao = (id:string,t:string,mudanca:Record<string,unknown>={}) =>
    servico<boolean>("select public.pix_instrucao_atualizar($1,$2,$3::jsonb) as v",[id,t,JSON.stringify({...leitura,...mudanca})]);
  async function contrato(vinculo = { unidade: String(ids.lojaA), autorizacao: "aut_01", conta: "conta_01", estado: "ACTIVE" }) {
    const { unidade, autorizacao, conta, estado } = vinculo;
    const loja = await naLoja(ids.dono, unidade);
    const cliente = (await comoUsuario(db, loja, () => db.query<{ v: { id: string } }>(
      "select public.cliente_salvar(null,$1::jsonb,null,$2) as v",
      [JSON.stringify({ tipo: "pessoa_fisica", nome: "Cliente fictício", telefone: novoWhatsapp() }), chave("cliente")]))).rows[0]!.v.id;
    const parcelas = ["2027-01-01", "2027-02-01", "2027-02-08"].map(vencimento => ({ vencimento, centavos: 1500 }));
    const contrato = (await comoUsuario(db, loja, () => db.query<{ v: string }>(
      "select public.credito_cadastrar($1,$2,'2020-01-01',$3::jsonb) as v", [cliente, "PIX-" + autorizacao, JSON.stringify(parcelas)]))).rows[0]!.v;
    const t = (await db.query<{ id: string }>(`insert into privado.pix_carteira_tentativas
      (carteira,contrato,unidade,cliente,inicio,fim,valor,cliente_asaas,ciclo)
      values ('credito',$1,$2,$3,'2027-01-01','2027-02-08',1500,'cus_01','MONTHLY') returning id`, [contrato, unidade, cliente])).rows[0]!.id;
    expect(await servico("select public.pix_responder_na_conta($1,$2,$3,$4,'sandbox') as v", [t, estado, autorizacao, conta])).toBe(true);
    return { loja, contrato, t };
  }
  it("uma reentrega autenticada preserva o aviso e recupera a identidade ignorada pela versão antiga",async()=>{
    await ligar();
    const e=aviso("legado","CREATED");
    await db.query(`insert into privado.pagamento_avisos(id,evento,processado_em,resultado)
      values($1,$2,now(),'sem_link')`,[e.id,e.evento]);
    expect(await recusaAoVisitante(RECEBER,["sem_token",JSON.stringify(e)])).toBe("42501");
    expect(await receber(e)).toBe("instrucao_guardada");
    expect(await receber(e)).toBe("instrucao_repetida");
    expect(await recusaAoVisitante(RECEBER,[TOKEN,JSON.stringify({...e,cobranca:"pay_outra"})])).toBe("22023");
    expect((await db.query("select instrucao_ignorada_em is not null as historico,processado_em from privado.pagamento_avisos")).rows)
      .toEqual([{historico:true,processado_em:null}]);
    expect(await servico("select public.pagamento_avisos_a_processar(20) as v")).toEqual([]);
    await contrato();
    expect(await servico("select public.pagamento_avisos_a_processar(20) as v")).toMatchObject([{aviso:e.id,id_no_provedor:null}]);
    expect(await servico("select public.pagamento_aviso_concluir($1,'sem_link') as v",[e.id])).toBe(false);
    expect(await servico("select public.pix_instrucao_do_aviso($1) as v",[e.id])).toMatchObject({instrucao:"inst",autorizacao:"aut_01",cobranca:"pay_01",conta:"conta_01"});
    await receber({...aviso("outra","CREATED"),conta:"conta_alheia"});
    expect(await servico("select public.pix_instrucao_do_aviso('outra') as v")).toBeNull();
    expect(await recusaAoVisitante("select public.pix_instrucao_do_aviso('legado')",[])).toBe("42501");
    expect(await erroDe(()=>db.exec(reversao(nome)))).toBe("55000");
  });
  it("reconcilia recusa, cancelamento e retentativa em ordem invertida sem quitar",async()=>{
    await ligar();
    const {loja,t,contrato:id}=await contrato();
    await receber(aviso("recusa","REFUSED"));
    expect(await aplicarInstrucao("recusa",t)).toBe(false);
    expect(await aplicarInstrucao("recusa",t,{estado:"REFUSED",motivo:"ACCOUNT_CLOSED"})).toBe(true);
    expect(await aplicarInstrucao("recusa",t,{estado:"REFUSED"})).toBe(true);
    await receber(aviso("atrasado","CREATED"));
    expect(await aplicarInstrucao("atrasado",t,{estado:"AWAITING_REQUEST"})).toBe(true);
    await receber(aviso("retry","CANCELLED","inst_retry"));
    expect(await aplicarInstrucao("retry",t,{estado:"CANCELLED",data:"2027-02-08",retentativa:1})).toBe(false);
    expect(await aplicarInstrucao("retry",t,{estado:"CANCELLED",data:"2027-02-03",retentativa:1})).toBe(true);
    await receber(aviso("duplicada","CREATED","inst_outra"));
    expect(await aplicarInstrucao("duplicada",t)).toBe(false);
    await receber(aviso("outra_cobranca","CREATED","i2","pay_outro"));
    expect(await aplicarInstrucao("outra_cobranca",t)).toBe(false);
    await receber(aviso("retry_duplicado","SCHEDULED","retry_2"));
    expect(await aplicarInstrucao("retry_duplicado",t,{data:"2027-02-03",retentativa:1})).toBe(false);
    await receber(aviso("retry_mesmo_dia","SCHEDULED","retry_3"));
    expect(await aplicarInstrucao("retry_mesmo_dia",t,{data:"2027-02-03",retentativa:2})).toBe(false);
    const sql="select estado,motivo_recusa,data_instrucao::text,retentativa from public.pix_instrucoes_da_loja('credito',$1)";
    expect((await comoUsuario(db,loja,()=>db.query(sql,[id]))).rows).toEqual([
      {estado:"REFUSED",motivo_recusa:"ACCOUNT_CLOSED",data_instrucao:"2027-02-01",retentativa:null},
      {estado:"CANCELLED",motivo_recusa:null,data_instrucao:"2027-02-03",retentativa:1},
    ]);
    const outra=await naLoja(ids.dono,ids.lojaB);
    expect((await comoUsuario(db,outra,()=>db.query(sql,[id]))).rows).toEqual([]);
    expect(await recusaAoVisitante(sql,[id])).toBe("42501");
    expect((await db.query<{quitada_em:string|null}>("select quitada_em from privado.credito_parcelas where contrato_id=$1",[id])).rows.every(p=>p.quitada_em===null)).toBe(true);
    expect((await db.query("select * from privado.pix_carteira_conferencias")).rows).toEqual([]);
  });
  it("suspende a autorização após vinte leituras divergentes e mantém o aviso em conferência somente na sua loja", async () => {
    await ligar();
    async function preparar(unidade: string, sufixo: string) {
      const autorizacao = "aut_" + sufixo;
      const conta = "conta_" + sufixo;
      const c = await contrato({ unidade, autorizacao, conta, estado: "CREATED" });
      const aviso = { id: "evt_" + sufixo, evento: "PIX_AUTOMATIC_RECURRING_AUTHORIZATION_ACTIVATED", autorizacao, conta };
      expect(await receber(aviso)).toBe("guardado");
      return { ...c, aviso };
    }
    const a = await preparar(ids.lojaA, "loja_a");
    const b = await preparar(ids.lojaB, "loja_b");
    const eventos = [a.aviso.id, b.aviso.id];
    const fila = async () => (await servico<{ aviso: string }[]>("select public.pagamento_avisos_a_processar(10) as v")).map(item => item.aviso).sort();
    const estados = async (s: Sessao, id: string) => (await comoUsuario(db, s, () => db.query(
      "select parcela,estado,vencimento,data_instrucao from public.pix_instrucoes_da_loja('credito',$1)", [id]))).rows;
    const atualizar = (aviso: string, t: string, estado: string) =>
      servico<boolean>("select public.pix_autorizacao_atualizar($1,$2,$3) as v", [aviso, t, estado]);
    for (let leitura = 1; leitura <= 20; leitura++) {
      expect(await fila()).toEqual(eventos);
      for (const { t, aviso } of [a, b]) {
        expect(await servico("select public.pix_autorizacao_do_aviso($1) as v", [aviso.id]))
          .toMatchObject({ id: t, autorizacao: aviso.autorizacao, conta: aviso.conta });
        expect(await atualizar(aviso.id, t, "CREATED")).toBe(false);
      }
      expect(await fila()).toEqual([]);
      if (leitura === 20) {
        expect(await estados(a.loja, a.contrato)).toEqual([]);
        expect(await estados(b.loja, b.contrato)).toEqual([]);
      }
      await db.query("update privado.pagamento_avisos set reservado_ate=now()-interval '1 second' where id=any($1::text[])", [eventos]);
    }
    const outraRede = await naLoja(ids.donoOutraOrg, ids.lojaOutraOrg);
    for (const [atual, outra] of [[a, b], [b, a]] as const) {
      expect(await estados(atual.loja, atual.contrato)).toEqual([
        { parcela: null, estado: "AUTORIZACAO_EM_CONFERENCIA", vencimento: null, data_instrucao: null },
      ]);
      expect(await estados(outra.loja, atual.contrato)).toEqual([]);
      expect(await estados(outraRede, atual.contrato)).toEqual([]);
      expect(await receber(atual.aviso)).toBe("repetido");
      expect((await db.query(`select id_no_provedor, conta_pix, ambiente_pix, instrucao_pix, tentativas, processado_em, resultado
        from privado.pagamento_avisos where id=$1`, [atual.aviso.id])).rows).toEqual([{
        id_no_provedor: atual.aviso.autorizacao, conta_pix: atual.aviso.conta, ambiente_pix: "sandbox",
        instrucao_pix: null, tentativas: 20, processado_em: null, resultado: null,
      }]);
    }
    expect(await fila()).toEqual([]);
    const novo = { ...a.aviso, id: "evt_loja_a_seguinte" };
    expect(await receber(novo)).toBe("guardado");
    expect(await fila()).toEqual([novo.id]);
    expect(await atualizar(novo.id, a.t, "ACTIVE")).toBe(true);
    expect(await fila()).toEqual([]);
    expect((await db.query(`select count(*)::int as parcelas, count(quitada_em)::int as quitadas
      from privado.credito_parcelas where contrato_id=any($1::uuid[])`, [[a.contrato, b.contrato]])).rows).toEqual([{ parcelas: 6, quitadas: 0 }]);
    expect((await db.query("select * from privado.pix_carteira_conferencias")).rows).toEqual([]);
  });
  it("suspende uma instrução inconclusiva após vinte tentativas, sem impedir outro evento autenticado", async () => {
    await ligar();
    const { loja, t, contrato: id } = await contrato();
    const original = aviso("inconclusivo","REFUSED");
    const fila = () => servico<{aviso:string}[]>("select public.pagamento_avisos_a_processar(20) as v");
    const estados = (s: Sessao) => comoUsuario(db,s,async () => (await db.query(
      "select parcela, estado from public.pix_instrucoes_da_loja('credito',$1)", [id])).rows);
    await receber(original);
    await db.query("update privado.pagamento_avisos set tentativas=19 where id=$1", [original.id]);
    expect(await fila()).toMatchObject([{aviso: original.id}]);
    expect(await aplicarInstrucao(original.id,t,{estado:"DONE"})).toBe(false);
    expect(await estados(loja)).toEqual([]);
    await db.query("update privado.pagamento_avisos set reservado_ate=now()-interval '1 minute' where id=$1", [original.id]);
    expect(await fila()).toEqual([]);
    expect(await receber(original)).toBe("instrucao_repetida");
    expect(await fila()).toEqual([]);
    expect(await estados(loja)).toEqual([{parcela:null, estado:"INSTRUCAO_EM_CONFERENCIA"}]);
    expect(await estados(await naLoja(ids.dono,ids.lojaB))).toEqual([]);
    const novo = aviso("instrucao-posterior","SCHEDULED");
    await receber(novo);
    expect(await fila()).toMatchObject([{aviso:novo.id}]);
    expect(await aplicarInstrucao(novo.id,t)).toBe(true);
    const apos = await estados(loja);
    expect(apos).toHaveLength(2);
    expect(apos).toContainEqual({parcela:null,estado:"INSTRUCAO_EM_CONFERENCIA"});
    expect(apos).toContainEqual({parcela:expect.any(String),estado:"SCHEDULED"});
    expect((await db.query("select tentativas,processado_em,resultado from privado.pagamento_avisos where id=$1",[original.id])).rows)
      .toEqual([{tentativas:20,processado_em:null,resultado:null}]);
    expect((await db.query("select * from privado.credito_parcelas where contrato_id=$1 and quitada_em is not null",[id])).rows).toEqual([]);
    expect((await db.query("select * from privado.pix_carteira_conferencias")).rows).toEqual([]);
  });
  it("parcela ambígua, valor divergente ou contrato de outra unidade preservam a pendência",async()=>{
    await ligar();
    const {t,contrato:id}=await contrato();
    await receber(aviso("aviso","CREATED"));
    expect(await aplicarInstrucao("aviso",t,{centavos:1000})).toBe(false);
    await db.query("update privado.pix_carteira_tentativas set unidade=$1 where id=$2",[ids.lojaB,t]);
    expect(await aplicarInstrucao("aviso",t)).toBe(false);
    await db.query("update privado.pix_carteira_tentativas set unidade=$1 where id=$2",[ids.lojaA,t]);
    await db.query("insert into privado.credito_parcelas(contrato_id,numero,vencimento,principal) values($1,4,'2027-02-01',1500)",[id]);
    expect(await aplicarInstrucao("aviso",t)).toBe(false);
    expect((await db.query("select * from privado.pix_carteira_instrucoes")).rows).toEqual([]);
    expect((await db.query("select processado_em from privado.pagamento_avisos where id='aviso'")).rows).toEqual([{processado_em:null}]);
  });
  it("reverte e reaplica sem evidências e sem modificar a fila de pagamentos",async()=>{
    await db.exec(reversao(nome));
    expect((await db.query("select to_regclass('privado.pix_carteira_instrucoes') as t")).rows).toEqual([{t:null}]);
    await db.exec(migrations().find(m=>m.nome===nome)!.sql);
    await ligar();
    expect(await receber(avisoDe("site","link_1"))).toBe("guardado");
    expect(await receber(aviso("i","SCHEDULED"))).toBe("instrucao_guardada");
  });
});

describe("o pagamento pelo site desligado e o ligar (PAY-014a)", () => {
  it("desligado: a visão do pedido diz que não está disponível e pedir para pagar é recusado (OR049); ligar só pelo worker e com dados válidos", async () => {
    const p = await pedido();
    expect((await consultar(p))?.pagamento).toEqual({ disponivel: false, situacao: null, link: null, valor_centavos: null, pago_em: null,
      provedor: null, picpay_disponivel: false, pix: null, pix_expira_em: null });
    const DISPONIVEL = "select public.loja_pagamento_disponivel() as v";
    expect(await visitante<boolean>(DISPONIVEL, [])).toBe(false);
    expect(await recusaAoVisitante(PAGAR, [ids.organizacao, p.codigo, p.whatsapp])).toBe("OR049");
    expect(await recusaAoVisitante("select public.pagamento_ligar('sandbox', 'wh_1', $1)", [IMPRESSAO])).toBe("42501");
    for (const [ambiente, webhook, impressao] of [["teste", "wh_1", IMPRESSAO], ["sandbox", "wh com espaço", IMPRESSAO], ["sandbox", "wh_1", "abc"]]) {
      expect(await recusaAoServico("select public.pagamento_ligar($1, $2, $3)", [ambiente, webhook, impressao]), String(ambiente)).toBe("22023");
    }
    expect(await servico("select public.pagamento_configuracao() as v")).toEqual({ ligado: false, ambiente: null, webhook_id: null });
    expect(await ligar()).toBe(true);
    expect(await servico("select public.pagamento_configuracao() as v")).toEqual({ ligado: true, ambiente: "sandbox", webhook_id: "wh_ficticio_1" });
    expect((await consultar(p))?.pagamento.disponivel).toBe(true);
    expect(await visitante<boolean>(DISPONIVEL, [])).toBe(true);
  });
});

describe("o visitante pede para pagar (PAY-014a)", () => {
  it("com o código e o WhatsApp do pedido: o pagamento a criar, do valor do pedido; repetir não cria outro; o par errado não acha", async () => {
    await ligar();
    const p = await pedido([cat.capa, cat.capa]);
    const visto = await pagar(p);
    expect(visto?.pagamento).toEqual({ disponivel: true, situacao: "criando", link: null, valor_centavos: 7_900 * 2, pago_em: null,
      provedor: "asaas", picpay_disponivel: false, pix: null, pix_expira_em: null });
    expect((await pagar(p))?.pagamento.situacao).toBe("criando");
    expect((await db.query("select count(*)::int as n from public.loja_pagamentos")).rows).toEqual([{ n: 1 }]);
    expect(await pagar({ codigo: p.codigo, whatsapp: "41900000000" })).toBeNull();
    expect(await pagar({ codigo: "AAAAAA", whatsapp: p.whatsapp })).toBeNull();
  });

  it("o pedido vencido, cancelado ou atendido não se paga pelo site (OR050)", async () => {
    await ligar();
    const vencido = await pedido();
    await db.query("update public.loja_pedidos set expira_em = now() - interval '1 minute' where codigo = $1", [vencido.codigo]);
    expect(await recusaAoVisitante(PAGAR, [ids.organizacao, vencido.codigo, vencido.whatsapp])).toBe("OR050");
    const cancelado = await pedido();
    const dono = await naLoja(ids.dono, ids.lojaA);
    const linha = await idDoPedido(cancelado.codigo);
    await comoUsuario(db, dono, () => db.query("select public.loja_pedido_cancelar($1, 'Cliente desistiu')", [linha]), { criarSessao: false });
    expect(await recusaAoVisitante(PAGAR, [ids.organizacao, cancelado.codigo, cancelado.whatsapp])).toBe("OR050");
  });
});
describe("o worker cria o link (PAY-014a)", () => {
  it("os pagamentos a criar vêm reservados, com o código e o dia do vencimento; o link registrado aparece na visão do pedido; repetir o mesmo link não muda", async () => {
    await ligar();
    const p = await pedido();
    await pagar(p);
    const lote = await aCriar();
    expect(lote).toHaveLength(1);
    const vence = (await db.query<{ v: string }>("select to_char((expira_em at time zone 'America/Sao_Paulo')::date, 'YYYY-MM-DD') as v from public.loja_pedidos where codigo = $1", [p.codigo])).rows[0]?.v;
    expect(lote[0]).toMatchObject({ valor_centavos: 7_900, tentativa: 1, codigo: p.codigo, vence_em: vence });
    expect(await aCriar()).toEqual([]);
    const id = lote[0]?.id as string;
    expect(await registrarLink(id, "lnk_1")).toBe("registrado");
    expect(await registrarLink(id, "lnk_1")).toBe("repetido");
    expect(await recusaAoServico("select public.pagamento_link_registrar($1, 'lnk_2', 'https://sandbox.asaas.com/c/lnk_2')", [id])).toBe("P0002");
    expect(await recusaAoServico("select public.pagamento_link_registrar($1, 'lnk_3', 'http://inseguro.invalid/x')", [id])).toBe("22023");
    expect((await consultar(p))?.pagamento).toMatchObject({ situacao: "aguardando", link: "https://sandbox.asaas.com/c/lnk_1" });
  });

  it("a falha volta para a fila; a recusa da Asaas para de vez; sem motivo, recusada", async () => {
    await ligar();
    const p = await pedido();
    await pagar(p);
    const [item] = await aCriar();
    expect(await servico("select public.pagamento_criacao_falhou($1, 'tempo esgotado', false) as v", [item?.id])).toBe("criando");
    const [de_novo] = await aCriar();
    expect(de_novo).toMatchObject({ id: item?.id, tentativa: 2 });
    expect(await recusaAoServico("select public.pagamento_criacao_falhou($1, '  ', false)", [item?.id])).toBe("22023");
    expect(await servico("select public.pagamento_criacao_falhou($1, 'recusado pela Asaas: 400', true) as v", [item?.id])).toBe("falhou");
    expect(await aCriar()).toEqual([]);
    expect((await consultar(p))?.pagamento.situacao).toBe("falhou");
  });
});

describe("o aviso da Asaas (PAY-014a)", () => {
  it("só passa com o token conferido; guardado uma vez pelo id do evento; fora do formato, recusado", async () => {
    expect(await recusaAoVisitante(RECEBER, [TOKEN, JSON.stringify(avisoDe("evt_1", "lnk_1"))])).toBe("42501");
    await ligar();
    expect(await recusaAoVisitante(RECEBER, ["token-errado-com-tamanho-suficiente-0000000000", JSON.stringify(avisoDe("evt_1", "lnk_1"))])).toBe("42501");
    expect(await receber(avisoDe("evt_1", "lnk_1"))).toBe("guardado");
    expect(await receber(avisoDe("evt_1", "lnk_1"))).toBe("repetido");
    // O id no formato do exemplo da documentação da Asaas, com "&" (fictício).
    const DA_ASAAS = "evt_05b708f961d739ea7eba7e4db318f621&368604920";
    expect(await receber(avisoDe(DA_ASAAS, "lnk_1", "PAYMENT_RECEIVED", 79, "pay_080225913252"))).toBe("guardado");
    for (const ruim of [
      ...["evt_8\u0007", "e".repeat(201), "", "evt 9"].map((id) => avisoDe(id, "lnk_1", "PAYMENT_RECEIVED", 79, "pay_080225913252")),
      { ...avisoDe("evt_2", "lnk_1"), evento: "payment_received" }, { ...avisoDe("evt_3", "lnk_1"), valor: 1.234 }, { ...avisoDe("evt_4", "lnk_1"), valor: -1 },
      { ...avisoDe("evt_5", "lnk_1"), link: "lnk com espaço" }, { ...avisoDe("evt 6", "lnk_1") }, { ...avisoDe("evt_7", "lnk_1"), valor: "79" },
    ]) expect(await recusaAoVisitante(RECEBER, [TOKEN, JSON.stringify(ruim)]), JSON.stringify(ruim)).toBe("22023");
    expect((await db.query("select id, valor_centavos, situacao_informada from privado.pagamento_avisos order by id")).rows).toEqual([
      { id: DA_ASAAS, valor_centavos: 7_900, situacao_informada: "RECEIVED" }, { id: "evt_1", valor_centavos: 7_900, situacao_informada: "RECEIVED" },
    ]);
  });
});

describe("a reconsulta confirma (PAY-014a)", () => {
  type Aviso = { aviso: string; pagamento: { id: string; situacao: string } | null };
  const aProcessar = () => servico<Aviso[]>("select public.pagamento_avisos_a_processar(20) as v");

  it("o pago confirma, guarda o pedido e as reservas por 7 dias e não se cancela (OR048); o mesmo aviso e outro aviso do mesmo pagamento não mudam nada; o estorno solta o cancelamento", async () => {
    await ligar();
    const p = await aguardando("lnk_pago");
    expect(await receber(avisoDe("evt_10", "lnk_pago"))).toBe("guardado");
    const lote = await aProcessar();
    expect(lote.map((a) => [a.aviso, a.pagamento?.id, a.pagamento?.situacao])).toEqual([["evt_10", p.pagamento, "aguardando"]]);
    const consulta = { situacao: "pago", valor_centavos: 7_900, link: "lnk_pago", id_no_provedor: "pay_10" };
    expect(await aplicar("evt_10", consulta)).toBe("confirmado");
    expect(await aplicar("evt_10", consulta)).toBe("confirmado");
    const datas = (await db.query<{ pedido: boolean; reserva: boolean; estoque: boolean }>(`
      select (p.expira_em between now() + interval '7 days' - interval '1 minute' and now() + interval '7 days') as pedido,
        bool_and(r.expira_em = p.expira_em) as reserva, bool_and(er.expira_em = p.expira_em) as estoque
      from public.loja_pedidos p join public.loja_reservas r on r.pedido_id = p.id join public.estoque_reservas er on er.id = r.estoque_reserva_id
      where p.codigo = $1 group by p.expira_em`, [p.codigo])).rows[0];
    expect(datas).toEqual({ pedido: true, reserva: true, estoque: true });
    expect(await consultar(p)).toMatchObject({convites_verificados:true, pagamento:{ situacao: "pago", link: null }});
    expect(await receber(avisoDe("evt_11", "lnk_pago", "PAYMENT_CONFIRMED"))).toBe("guardado");
    expect(await aplicar("evt_11", consulta)).toBe("ja_registrado");
    const dono = await naLoja(ids.dono, ids.lojaA);
    const pedidoId = await idDoPedido(p.codigo);
    expect(await comoUsuario(db, dono, () => erroDe(() => db.query("select public.loja_pedido_cancelar($1, 'Cliente desistiu')", [pedidoId])), { criarSessao: false })).toBe("OR048");
    expect(await receber(avisoDe("evt_12", "lnk_pago", "PAYMENT_REFUNDED"))).toBe("guardado");
    expect(await aplicar("evt_12", { ...consulta, situacao: "estornado" })).toBe("estorno_registrado");
    expect((await pagamentoDo(p.codigo))?.situacao).toBe("estornado");
    expect(await comoUsuario(db, dono, async () => (await db.query<{ v: boolean }>("select public.loja_pedido_cancelar($1, 'Cliente desistiu') as v", [pedidoId])).rows[0]?.v, { criarSessao: false })).toBe(true);
  });

  it("o valor diferente e a situação desconhecida viram divergência sem mudar a situação; o link de outro pagamento e o aviso de link desconhecido ficam de fora", async () => {
    await ligar();
    const p = await aguardando("lnk_div");
    await receber(avisoDe("evt_20", "lnk_div"));
    expect(await aplicar("evt_20", { situacao: "pago", valor_centavos: 7_800, link: "lnk_div", id_no_provedor: "pay_20" })).toBe("divergencia");
    expect(await pagamentoDo(p.codigo)).toMatchObject({ situacao: "aguardando", divergencia: "o valor pago é outro" });
    await receber(avisoDe("evt_21", "lnk_div"));
    expect(await aplicar("evt_21", { situacao: "desconhecida", valor_centavos: 7_900, link: "lnk_div", id_no_provedor: "pay_21" })).toBe("situacao_desconhecida");
    // A reconsulta diz outro link: não é deste aviso.
    await receber(avisoDe("evt_22", "lnk_div"));
    expect(await aplicar("evt_22", { situacao: "pago", valor_centavos: 7_900, link: "lnk_outro", id_no_provedor: "pay_22" })).toBe("link_desconhecido");
    expect((await pagamentoDo(p.codigo))?.situacao).toBe("aguardando");
    // O aviso de um link que ainda não conhecemos espera uma hora; depois, volta sem pagamento.
    await receber(avisoDe("evt_23", "lnk_nenhum"));
    expect((await aProcessar()).map((a) => a.aviso)).not.toContain("evt_23");
    await db.query("update privado.pagamento_avisos set recebido_em = now() - interval '61 minutes', reservado_ate = null where id = 'evt_23'");
    const lote = await aProcessar();
    expect(lote.find((a) => a.aviso === "evt_23")?.pagamento).toBeNull();
    expect(await servico("select public.pagamento_aviso_concluir('evt_23', 'link_desconhecido') as v")).toBe(true);
    expect(await servico("select public.pagamento_aviso_concluir('evt_23', 'link_desconhecido') as v")).toBe(false);
    expect(await recusaAoServico("select public.pagamento_consulta_aplicar('evt_20', '{\"situacao\": \"pago\"}'::jsonb)")).toBe("22023");
  });

  it("o pago depois de o pedido vencer fica pago, mas vira divergência e não estende o pedido", async () => {
    await ligar();
    const p = await aguardando("lnk_tarde");
    await db.query("update public.loja_pedidos set expira_em = now() - interval '1 minute' where codigo = $1", [p.codigo]);
    await receber(avisoDe("evt_30", "lnk_tarde"));
    expect(await aplicar("evt_30", { situacao: "pago", valor_centavos: 7_900, link: "lnk_tarde", id_no_provedor: "pay_30" })).toBe("confirmado");
    expect(await pagamentoDo(p.codigo)).toMatchObject({ situacao: "pago", divergencia: "pago depois de o pedido vencer ou ser cancelado" });
    expect(await consultar(p)).toMatchObject({situacao:"vencido", convites_verificados:false, pagamento:{situacao:"pago"}});
    const i = await aguardando("lnk_reserva_inativa");
    await db.query("select privado.encerrar_reserva(r.estoque_reserva_id,'liberada') from public.loja_reservas r where r.pedido_id=$1", [await idDoPedido(i.codigo)]);
    await receber(avisoDe("evt_reserva_inativa", "lnk_reserva_inativa"));
    expect(await aplicar("evt_reserva_inativa", {situacao:"pago", valor_centavos:7900, link:"lnk_reserva_inativa", id_no_provedor:"pay_reserva_inativa"})).toBe("confirmado");
    expect(await consultar(i)).toMatchObject({situacao:"reservado", convites_verificados:false, pagamento:{situacao:"pago"}});
    expect(JSON.stringify(await consultar(i))).not.toContain("divergencia");
    expect((await db.query<{ v: boolean }>("select expira_em <= now() as v from public.loja_pedidos where codigo = $1", [p.codigo])).rows[0]?.v).toBe(true);
  });
});

describe("os links a desativar (PAY-014a)", () => {
  it("o pedido cancelado ou vencido sem pagamento: o link sai da lista depois de desativado; o pagamento sem link é cancelado na hora; o pago não entra", async () => {
    await ligar();
    const cancelado = await aguardando("lnk_canc");
    const dono = await naLoja(ids.dono, ids.lojaA);
    const idCancelado = await idDoPedido(cancelado.codigo);
    await comoUsuario(db, dono, () => db.query("select public.loja_pedido_cancelar($1, 'Cliente desistiu')", [idCancelado]), { criarSessao: false });
    const semLink = await pedido();
    await pagar(semLink);
    await db.query("update public.loja_pedidos set expira_em = now() - interval '1 minute' where codigo = $1", [semLink.codigo]);
    const pago = await aguardando("lnk_ok");
    await receber(avisoDe("evt_40", "lnk_ok"));
    await aplicar("evt_40", { situacao: "pago", valor_centavos: 7_900, link: "lnk_ok", id_no_provedor: "pay_40" });
    const lista = await servico<{ id: string; link: string }[]>("select public.pagamentos_a_desativar(20) as v");
    expect(lista).toEqual([{ id: cancelado.pagamento, link: "lnk_canc" }]);
    expect((await pagamentoDo(semLink.codigo))?.situacao).toBe("cancelado");
    expect(await servico("select public.pagamento_link_desativado($1) as v", [cancelado.pagamento])).toBe(true);
    expect(await servico("select public.pagamento_link_desativado($1) as v", [cancelado.pagamento])).toBe(false);
    expect(await servico("select public.pagamentos_a_desativar(20) as v")).toEqual([]);
    expect((await pagamentoDo(pago.codigo))?.situacao).toBe("pago");
  });
});

describe("quem pode o quê (PAY-014a)", () => {
  it("as funções do worker só com a chave do servidor; a loja lê os pagamentos dela (RLS), a outra loja e o visitante, não", async () => {
    await ligar();
    const p = await aguardando("lnk_rls");
    const vendedora = await naLoja(ids.vendedorA, ids.lojaA);
    for (const sql of ["select public.pagamentos_a_criar(1)", "select public.pagamento_avisos_a_processar(1)", "select public.pagamentos_a_desativar(1)", "select public.pagamento_configuracao()"]) {
      expect(await comoUsuario(db, vendedora, () => erroDe(() => db.query(sql)), { criarSessao: false }), sql).toBe("42501");
      expect(await recusaAoVisitante(sql, []), sql).toBe("42501");
    }
    const ler = (s: Sessao) => comoUsuario(db, s, async () => (await db.query<{ link_id: string }>("select link_id from public.loja_pagamentos")).rows.map((r) => r.link_id), { criarSessao: false });
    expect(await ler(vendedora)).toEqual(["lnk_rls"]);
    expect(await ler(await naLoja(ids.gerenteB, ids.lojaB))).toEqual([]);
    expect(await recusaAoVisitante("select * from public.loja_pagamentos", [])).toBe("42501");
    expect(p.codigo).toMatch(/^[A-HJ-NP-Z2-9]{6}$/);
  });
});

// AUD-f (auditoria de e7f55b2), item 4: cada situação da Asaas com o seu motivo (o estorno parcial, o estorno em andamento, a
// contestação, o recebido em dinheiro) e a conciliação do pagamento (o líquido, o estornado, a situação na Asaas). Valores e
// ids FICTÍCIOS.
describe("AUD-f: estornos, contestações e a conciliação do pagamento pelo site", () => {
  const aplicarMais = (aviso: string, consulta: Record<string, unknown>) =>
    servico<string>("select public.pagamento_consulta_aplicar($1, $2::jsonb) as v", [aviso, JSON.stringify(consulta)]);
  const PAGO = (link: string, id: string) => ({ situacao: "pago", valor_centavos: 7_900, link, id_no_provedor: id, status: "RECEIVED", liquido_centavos: 7_801, estornado_centavos: 0 });

  it("reversão AUD-f preserva os dados de conciliação gravados", async () => {
    await ligar();
    const p = await aguardando("lnk_reversao");
    await receber(avisoDe("evt_reversao", "lnk_reversao"));
    expect(await aplicarMais("evt_reversao", PAGO("lnk_reversao", "pay_reversao"))).toBe("confirmado");
    const antes = await pagamentoDo(p.codigo);
    expect(antes).toMatchObject({ valor_liquido_centavos: 7_801, situacao_no_provedor: "RECEIVED" });
    expect(await erroDe(() => db.exec(reversao("20261128203400_estornos_e_contestacoes_da_asaas.sql")))).toBe("55000");
    expect(await pagamentoDo(p.codigo)).toEqual(antes);
  });

  it("a compra: o pedido reserva por 24 horas; pago, o pedido fica guardado 7 dias e a conciliação guarda o bruto, o líquido (a taxa é a diferença) e a situação na Asaas", async () => {
    await ligar();
    const p = await aguardando("lnk_conc");
    expect((await db.query<{ v: boolean }>("select expira_em between now() + interval '24 hours' - interval '1 minute' and now() + interval '24 hours' as v from public.loja_pedidos where codigo = $1",
      [p.codigo])).rows[0]?.v).toBe(true);
    await receber(avisoDe("evt_c1", "lnk_conc"));
    expect(await aplicarMais("evt_c1", PAGO("lnk_conc", "pay_c1"))).toBe("confirmado");
    expect(await pagamentoDo(p.codigo)).toMatchObject({ situacao: "pago", valor_centavos: 7_900, valor_liquido_centavos: 7_801, estornado_centavos: 0, situacao_no_provedor: "RECEIVED", divergencia: null });
    expect((await pagamentoDo(p.codigo))?.conferido_em).not.toBeNull();
    expect((await db.query<{ v: boolean }>("select expira_em > now() + interval '6 days' as v from public.loja_pedidos where codigo = $1", [p.codigo])).rows[0]?.v).toBe(true);
  });

  it("o estorno parcial não passa como pago: fica pago, com a divergência e o valor devolvido; o pedido pago segue sem cancelar", async () => {
    await ligar();
    const p = await aguardando("lnk_parc");
    await receber(avisoDe("evt_p1", "lnk_parc"));
    expect(await aplicarMais("evt_p1", PAGO("lnk_parc", "pay_p1"))).toBe("confirmado");
    await receber(avisoDe("evt_p2", "lnk_parc", "PAYMENT_PARTIALLY_REFUNDED"));
    expect(await aplicarMais("evt_p2", { ...PAGO("lnk_parc", "pay_p1"), situacao: "desconhecida", motivo: "estorno_parcial", estornado_centavos: 2_000 })).toBe("situacao_desconhecida");
    expect(await pagamentoDo(p.codigo)).toMatchObject({ situacao: "pago", estornado_centavos: 2_000, divergencia: "estorno parcial na Asaas: confira o valor devolvido e o pedido" });
    const dono = await naLoja(ids.dono, ids.lojaA);
    const pedidoId = await idDoPedido(p.codigo);
    expect(await comoUsuario(db, dono, () => erroDe(() => db.query("select public.loja_pedido_cancelar($1, 'Tentativa')", [pedidoId])), { criarSessao: false })).toBe("OR048");
  });

  it("o estorno em andamento e a contestação não mudam o pagamento; o estorno concluído (REFUNDED) é o que estorna", async () => {
    await ligar();
    const p = await aguardando("lnk_est");
    await receber(avisoDe("evt_e1", "lnk_est"));
    await aplicarMais("evt_e1", PAGO("lnk_est", "pay_e1"));
    await receber(avisoDe("evt_e2", "lnk_est", "PAYMENT_REFUND_IN_PROGRESS"));
    expect(await aplicarMais("evt_e2", { ...PAGO("lnk_est", "pay_e1"), situacao: "desconhecida", motivo: "estorno_em_andamento", status: "REFUND_IN_PROGRESS" })).toBe("situacao_desconhecida");
    expect(await pagamentoDo(p.codigo)).toMatchObject({ situacao: "pago", situacao_no_provedor: "REFUND_IN_PROGRESS", divergencia: "estorno pedido ou em andamento na Asaas: o pagamento só muda quando ele terminar" });
    await receber(avisoDe("evt_e3", "lnk_est", "PAYMENT_REFUNDED"));
    expect(await aplicarMais("evt_e3", { ...PAGO("lnk_est", "pay_e1"), situacao: "estornado", status: "REFUNDED", estornado_centavos: 7_900 })).toBe("estorno_registrado");
    expect(await pagamentoDo(p.codigo)).toMatchObject({ situacao: "estornado", estornado_centavos: 7_900, situacao_no_provedor: "REFUNDED" });

    const c = await aguardando("lnk_cb");
    await receber(avisoDe("evt_cb1", "lnk_cb"));
    await aplicarMais("evt_cb1", PAGO("lnk_cb", "pay_cb1"));
    await receber(avisoDe("evt_cb2", "lnk_cb", "PAYMENT_CHARGEBACK_REQUESTED"));
    expect(await aplicarMais("evt_cb2", { ...PAGO("lnk_cb", "pay_cb1"), situacao: "desconhecida", motivo: "contestacao", status: "CHARGEBACK_REQUESTED" })).toBe("situacao_desconhecida");
    expect(await pagamentoDo(c.codigo)).toMatchObject({ situacao: "pago", divergencia: "contestação (chargeback) aberta na Asaas: não entregue nem cancele sem conferir" });
  });

  it("o recebido em dinheiro na Asaas e o pagamento que chega já com estorno parcial não confirmam sozinhos", async () => {
    await ligar();
    const p = await aguardando("lnk_din");
    await receber(avisoDe("evt_d1", "lnk_din"));
    expect(await aplicarMais("evt_d1", { ...PAGO("lnk_din", "pay_d1"), situacao: "desconhecida", motivo: "recebido_em_dinheiro", status: "RECEIVED_IN_CASH" })).toBe("situacao_desconhecida");
    expect(await pagamentoDo(p.codigo)).toMatchObject({ situacao: "aguardando", divergencia: "a Asaas marcou o pagamento como recebido em dinheiro: confira" });
    const q = await aguardando("lnk_pp");
    await receber(avisoDe("evt_pp1", "lnk_pp"));
    expect(await aplicarMais("evt_pp1", { ...PAGO("lnk_pp", "pay_pp1"), situacao: "desconhecida", motivo: "estorno_parcial", estornado_centavos: 1_000 })).toBe("situacao_desconhecida");
    expect(await pagamentoDo(q.codigo)).toMatchObject({ situacao: "aguardando", estornado_centavos: 1_000 });
  });

  it("fora da forma: o motivo que não existe, o estorno maior que o pagamento, o líquido negativo e a situação fora do padrão são recusados", async () => {
    await ligar();
    await aguardando("lnk_ruim");
    await receber(avisoDe("evt_r1", "lnk_ruim"));
    for (const extra of [{ motivo: "qualquer" }, { estornado_centavos: 8_000 }, { liquido_centavos: -1 }, { status: "received; drop" }, { liquido_centavos: "7801" }]) {
      expect(await recusaAoServico("select public.pagamento_consulta_aplicar($1, $2::jsonb)", ["evt_r1", JSON.stringify({ ...PAGO("lnk_ruim", "pay_r1"), ...extra })]), JSON.stringify(extra))
        .toBe("22023");
    }
  });
});
