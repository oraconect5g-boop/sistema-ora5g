// T4c (ORA-CONNECT-003; a decisão do dono de 15/12/2026): a recarga pelo Pix da Nogle (o LINK) que a Nogle aceitou e o
// cliente não pagou ficava em "aguardando_operadora" para sempre. Nada encerra sozinho, sem prazo automático; só o dono
// encerra, à mão, com o motivo (o que conferiu na Nogle) na operação, no evento e na auditoria, e a recarga sai da reconsulta
// do worker. Banco em memória com todas as migrations; dados e respostas FICTÍCIOS; o worker é simulado chamando as funções
// connect_worker_* como service_role. Cada teste roda numa transação desfeita no fim.
import type { PGlite } from "@electric-sql/pglite";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { comoUsuario, criarBanco, reversao, type Sessao } from "./banco-de-teste";
import { ids, montarCenario } from "./cenario";
import { cat, montarCatalogo } from "./cenario-catalogo";

const MIGRATION = "20261218101642_recarga_link_nao_paga.sql";
const CANCELAR = "select public.connect_cancelar($1, $2) as v";
const ENCERRAR = "select public.connect_encerrar_recarga_nao_paga($1, $2) as v";
const REGISTRAR = "select public.connect_registrar($1, $2::jsonb, $3) as v";
const TIPOS = "{ativacao,recarga,portabilidade}";
const MOTIVO = "Conferi no painel da Nogle: o Pix da recarga não foi pago";
const UUID = /^[0-9a-f-]{36}$/;
const CLIENTE = {
  nome: "Cliente Fictício da Silva", cpf: "123.456.789-09", data_nascimento: "1990-05-20", email: "cliente@exemplo.com",
  telefone: "51999990000", endereco: { rua: "Rua Exemplo", numero: "123", bairro: "Centro", cep: "90000-000", id_cidade: 7703 },
};

let db: PGlite;
let n = 0;
const chave = (prefixo: string) => `t4c:${prefixo}:${++n}`;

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
  const s = { usuario, sessao: `4c000000-0000-4000-8000-${String(++n).padStart(12, "0")}` };
  await comoUsuario(db, s, () => db.query("select public.selecionar_unidade($1)", [unidade]));
  return s;
}
const valor = async <T>(s: Sessao, sql: string, p: unknown[] = []) => comoUsuario(db, s, async () => (await db.query<{ v: T }>(sql, p)).rows[0]?.v as T);
const errou = (s: Sessao, sql: string, p: unknown[] = []) => comoUsuario(db, s, () => erroDe(() => db.query(sql, p)));
const servico = async <T>(acao: () => Promise<T>) => {
  await db.exec("set role service_role");
  try { return await acao(); } finally { await db.exec("reset role"); }
};
const registrar = (s: Sessao, tipo: string, pedido: object) => valor<string>(s, REGISTRAR, [tipo, JSON.stringify(pedido), chave("op")]);
const registrarEnvio = (op: string, resultado: object) => servico(async () =>
  (await db.query<{ v: string }>("select public.connect_worker_registrar_envio($1, $2::jsonb) as v", [op, JSON.stringify(resultado)])).rows[0]?.v);
const registrarConsulta = (op: string, evidencia: object) => servico(async () =>
  (await db.query<{ v: string }>("select public.connect_worker_registrar_consulta($1, $2::jsonb) as v", [op, JSON.stringify(evidencia)])).rows[0]?.v);
// O worker pega a operação registrada e a Nogle aceita (ou não responde): a recarga fica esperando o pagamento do link.
async function enviada(s: Sessao, tipo: string, pedido: object, resultado: object = { resultado: "aceita", status_http: 200, id_externo: "4321",
  data_cadastro: "2026-12-07 10:00:00.000", link_pagamento: "https://pagamento.exemplo.invalid/4321" }) {
  const op = await registrar(s, tipo, pedido);
  await servico(() => db.query("select * from public.connect_worker_reivindicar_envios($1, $2::text[], 10)", [ids.organizacao, TIPOS]));
  await registrarEnvio(op, resultado);
  return op;
}
// O que o worker reconsultaria agora (a reserva de 5 minutos de cada consulta já vencida).
const aConsultar = async () => {
  await db.query("update public.connect_operacoes set proxima_consulta_em = now() - interval '1 second' where proxima_consulta_em is not null");
  return servico(async () => (await db.query<{ operacao_id: string }>(
    "select operacao_id from public.connect_worker_operacoes_a_consultar($1, $2::text[], 50)", [ids.organizacao, TIPOS])).rows.map((o) => o.operacao_id));
};
const operacao = async (id: string) => (await db.query<{ situacao: string; resolvida_por: string | null; motivo_resolucao: string | null;
  proxima_consulta_em: string | null; concluida: boolean }>(
  `select situacao, resolvida_por, motivo_resolucao, proxima_consulta_em, concluida_em is not null as concluida
   from public.connect_operacoes where id = $1`, [id])).rows[0];
const eventos = async (id: string) => (await db.query<{ tipo: string; situacao_anterior: string | null; situacao_nova: string | null; mensagem: string | null;
  usuario_id: string | null }>("select tipo, situacao_anterior, situacao_nova, mensagem, usuario_id from public.connect_eventos where operacao_id = $1 order by id", [id])).rows;
const auditoria = async (id: string) => (await db.query(
  `select usuario_id, unidade_id, organizacao_id, acao, alvo_tipo, antes, depois, motivo, origem from public.auditoria
   where alvo_tipo = 'connect_operacoes' and alvo_id = $1 order by id`, [id])).rows;
const producao = async (id: string) => (await db.query("select 1 from public.connect_producao where operacao_id = $1", [id])).rows;

// Venda e recebimento do serviço da recarga no caixa da loja A (o REC-99999, do plano 99999).
async function servicoPagoNoCaixa(s: Sessao) {
  await valor(s, "select public.abrir_caixa(10000, $1) as v", [chave("caixa")]);
  const venda = await valor<string>(s, "select public.criar_venda($1) as v", [chave("venda")]);
  const item = await valor<string>(s, "select public.adicionar_item($1, $2, null, 1, $3) as v", [venda, cat.recarga, chave("item")]);
  await valor(s, "select public.concluir_venda($1, $2::jsonb, '{}'::jsonb, $3) as v", [venda, JSON.stringify([{ meio: "dinheiro", valor: 4990 }]), chave("concluir")]);
  return item;
}

beforeAll(async () => {
  db = await criarBanco();
  await montarCenario(db);
  await montarCatalogo(db);
});
beforeEach(async () => {
  await db.exec("begin");
  const admin = await naLoja(ids.administrador, ids.lojaA);
  for (const tipo of ["ativacao", "recarga"]) {
    await valor(admin, "select public.connect_habilitar($1, true, 'Homologado com linha de teste (fictício)') as v", [tipo]);
  }
  const listas: [string, object[]][] = [
    ["plano", [{ codigo: "99999", nome: "7 GB", valor_centavos: 4490 }]],
    ["ddd", [{ codigo: "51", nome: "51", uf: "RS" }]],
    ["cidade", [{ codigo: "7703", nome: "Aceguá", uf: "RS" }]],
  ];
  for (const [tipo, lista] of listas) {
    await servico(() => db.query("select public.connect_worker_atualizar_referencias($1, $2, $3::jsonb)", [ids.organizacao, tipo, JSON.stringify(lista)]));
  }
  await db.query(
    `insert into public.precos (organizacao_id, variante_id, unidade_id, valor_centavos, inicio, origem)
     values ($1, $2, null, 4990, now() - interval '1 day', 'manual')`, [ids.organizacao, cat.recarga]);
});
afterEach(async () => { await db.exec("rollback"); });
afterAll(async () => { await db.close(); });

describe("T4c — a recarga pelo Pix da Nogle que não foi paga", () => {
  it("nada encerra sozinho: a reconsulta sem evidência segue esperando, sem fim", async () => {
    const op = await enviada(await naLoja(ids.vendedorAB, ids.lojaB), "recarga", { linha: "51988887777", plano: 99999, metodo: "LINK" });
    for (let i = 0; i < 15; i++) {
      expect(await aConsultar()).toEqual([op]);
      expect(await registrarConsulta(op, { evidencia: "em_andamento", mensagem: "Recarga aguardando o pagamento" })).toBe("aguardando_operadora");
    }
    expect(await operacao(op)).toMatchObject({ situacao: "aguardando_operadora", concluida: false });
    expect((await operacao(op))?.proxima_consulta_em).not.toBeNull();
  });

  it("só o dono encerra, com o que conferiu na Nogle: sai da reconsulta, com o motivo na operação, no evento e na auditoria", async () => {
    const vendedor = await naLoja(ids.vendedorAB, ids.lojaB);
    const op = await enviada(vendedor, "recarga", { linha: "51988887777", plano: 99999, metodo: "LINK" });
    expect(await operacao(op)).toMatchObject({ situacao: "aguardando_operadora" });
    expect(await aConsultar()).toEqual([op]);

    // Quem não pode: o visitante sem login, o gerente da loja (gere a Ora Connect só na loja), quem registrou, o
    // administrador, o dono com outra loja no turno e o dono de outra rede.
    expect(await comoUsuario(db, null, () => erroDe(() => db.query(ENCERRAR, [op, MOTIVO])))).toBe("42501");
    expect(await errou(await naLoja(ids.gerenteB, ids.lojaB), ENCERRAR, [op, MOTIVO])).toBe("42501");
    expect(await errou(vendedor, ENCERRAR, [op, MOTIVO])).toBe("42501");
    expect(await errou(await naLoja(ids.administrador, ids.lojaB), ENCERRAR, [op, MOTIVO])).toBe("P0002");
    expect(await errou(await naLoja(ids.dono, ids.lojaA), ENCERRAR, [op, MOTIVO])).toBe("P0002");
    expect(await errou(await naLoja(ids.donoOutraOrg, ids.lojaOutraOrg), ENCERRAR, [op, MOTIVO])).toBe("P0002");

    // O motivo é obrigatório, de 10 a 300 letras: vazio, só espaços, curto ou longo demais são recusados.
    const dono = await naLoja(ids.dono, ids.lojaB);
    for (const motivo of [null, "", "   ", "Não pago!", "x".repeat(301)]) expect(await errou(dono, ENCERRAR, [op, motivo]), String(motivo)).toBe("22023");
    expect(await operacao(op)).toMatchObject({ situacao: "aguardando_operadora" });
    expect(await auditoria(op)).toEqual([]);

    expect(await valor<boolean>(dono, ENCERRAR, [op, `  ${MOTIVO}  `])).toBe(true);
    expect(await operacao(op)).toEqual({ situacao: "cancelada", resolvida_por: ids.dono, motivo_resolucao: MOTIVO, proxima_consulta_em: null, concluida: true });
    expect(await aConsultar()).toEqual([]);
    expect((await eventos(op)).at(-1)).toEqual({ tipo: "cancelada", situacao_anterior: "aguardando_operadora", situacao_nova: "cancelada", mensagem: MOTIVO, usuario_id: ids.dono });
    expect(await auditoria(op)).toEqual([{
      usuario_id: ids.dono, unidade_id: ids.lojaB, organizacao_id: ids.organizacao, acao: "connect_operacoes.link_nao_pago_encerrada", alvo_tipo: "connect_operacoes",
      antes: { numero: expect.any(Number), situacao: "aguardando_operadora" }, depois: { numero: expect.any(Number), situacao: "cancelada" }, motivo: MOTIVO, origem: "aplicacao",
    }]);

    // A resposta que chegar depois (a consulta já reservada pelo worker) não muda a recarga encerrada nem conta produção.
    const quantos = (await eventos(op)).length;
    const tardia = { evidencia: "confirmada", dados: { data_cadastro: "2026-12-07 10:00:00.000", data_recarga: "2026-12-07" } };
    expect(await registrarConsulta(op, { ...tardia, dados: { ...tardia.dados, uuid: "outro" } })).toBe("cancelada");
    expect(await eventos(op)).toHaveLength(quantos);
    for (let i = 0; i < 2; i++) expect(await registrarConsulta(op, tardia)).toBe("cancelada");
    expect(await operacao(op)).toMatchObject({ situacao: "cancelada", proxima_consulta_em: null });
    expect(await eventos(op)).toHaveLength(quantos + 1);
    expect((await eventos(op)).at(-1)).toMatchObject({ tipo: "conferencia", situacao_nova: "cancelada" });
    expect(await aConsultar()).toEqual([]);
    expect(await producao(op)).toEqual([]);
    // O estado final também exige autorização, inclusive para quem registrou.
    expect(await errou(vendedor, ENCERRAR, [op, MOTIVO])).toBe("42501");
    // O clique repetido não encerra de novo nem grava outra auditoria.
    expect(await valor<boolean>(dono, ENCERRAR, [op, MOTIVO])).toBe(false);
    expect(await auditoria(op)).toHaveLength(1);
  });

  it("confere o UUID da recarga encerrada e só registra um alerta quando há data", async () => {
    const dono = await naLoja(ids.dono, ids.lojaB);
    const uuid = "184d26de-ba03-4abd-870c-000000000002";
    const op = await enviada(dono, "recarga", { linha: "51988887777", plano: 99999, metodo: "LINK" },
      { resultado: "aceita", status_http: 200, id_externo: "4321", uuid, link_pagamento: "https://pagamento.exemplo.invalid/4321" });
    expect(await valor<boolean>(dono, ENCERRAR, [op, MOTIVO])).toBe(true);
    const conferir = (dados: object) => registrarConsulta(op, { evidencia: "confirmada", dados });
    const antes = (await eventos(op)).length;
    await conferir({ uuid });
    await conferir({ uuid: "outro", data_pagamento: "2026-12-07" });
    expect(await eventos(op)).toHaveLength(antes);
    await conferir({ uuid, data_pagamento: "2026-12-07" });
    expect(await eventos(op)).toHaveLength(antes + 1);
    expect((await db.query("select evidencia->>'conferencia_tardia' as alerta from public.connect_operacoes where id=$1", [op])).rows).toEqual([{ alerta: "true" }]);
    expect(await producao(op)).toEqual([]);
  });

  it("o dono encerra também a recarga que ele mesmo registrou (as 6 paradas de 07/12 foram pedidas pela conta do dono)", async () => {
    const dono = await naLoja(ids.dono, ids.lojaB);
    const op = await enviada(dono, "recarga", { linha: "51988887777", plano: 99999, metodo: "LINK" });
    expect(await operacao(op)).toMatchObject({ situacao: "aguardando_operadora" });
    expect(await aConsultar()).toEqual([op]);
    expect(await valor<boolean>(dono, ENCERRAR, [op, MOTIVO])).toBe(true);
    expect(await operacao(op)).toEqual({ situacao: "cancelada", resolvida_por: ids.dono, motivo_resolucao: MOTIVO, proxima_consulta_em: null, concluida: true });
    expect(await aConsultar()).toEqual([]);
    expect(await auditoria(op)).toEqual([expect.objectContaining({ usuario_id: ids.dono, acao: "connect_operacoes.link_nao_pago_encerrada", motivo: MOTIVO })]);
  });

  it("o motivo no limite: 10 e 300 letras passam", async () => {
    const vendedor = await naLoja(ids.vendedorAB, ids.lojaB);
    const dono = await naLoja(ids.dono, ids.lojaB);
    const curta = await enviada(vendedor, "recarga", { linha: "51988887777", plano: 99999, metodo: "LINK" });
    expect(await valor<boolean>(dono, ENCERRAR, [curta, "Não pagou."])).toBe(true);
    const longa = await enviada(vendedor, "recarga", { linha: "51977776666", plano: 99999, metodo: "LINK" });
    expect(await valor<boolean>(dono, ENCERRAR, [longa, "x".repeat(300)])).toBe(true);
    expect((await operacao(longa))?.motivo_resolucao).toHaveLength(300);
  });

  it("com o serviço pago no caixa (a loja paga o link): encerrada pelo dono, o serviço volta a valer para a nova tentativa", async () => {
    const ana = await naLoja(ids.vendedorA, ids.lojaA);
    const servicoPago = await servicoPagoNoCaixa(ana);
    const op = await enviada(ana, "recarga", { linha: "51988887777", plano: 99999, metodo: "LINK", venda_item: servicoPago });
    expect(await operacao(op)).toMatchObject({ situacao: "aguardando_operadora" });
    const novaTentativa = ["recarga", JSON.stringify({ linha: "51988887777", plano: 99999, metodo: "LINK", venda_item: servicoPago })];
    expect(await errou(ana, REGISTRAR, [...novaTentativa, chave("op")])).toBe("OR013");
    expect(await valor<boolean>(await naLoja(ids.dono, ids.lojaA), ENCERRAR, [op, MOTIVO])).toBe(true);
    expect(await valor<string>(ana, REGISTRAR, [...novaTentativa, chave("op")])).toMatch(UUID);
  });

  it("P0 (27/12): confirmação tardia (entregue duas vezes) prende o serviço pago — um alerta, zero produção, nova tentativa recusada (OR013); não retroage no pedido que já existia", async () => {
    const ana = await naLoja(ids.vendedorA, ids.lojaA);
    const dono = await naLoja(ids.dono, ids.lojaA);
    const uuid = "aaaaaaaa-0000-4000-8000-000000000027";
    const tentativa = (item: string) => ["recarga", JSON.stringify({ linha: "51988887777", plano: 99999, metodo: "LINK", venda_item: item })];
    const uuid2 = "aaaaaaaa-0000-4000-8000-000000000028";
    const confirmarTarde = (op: string, u = uuid) => registrarConsulta(op, { evidencia: "confirmada", dados: { uuid: u, data_pagamento: "2026-12-07" } });

    // 1) Encerrada, confirmação tardia (duas vezes), e SÓ DEPOIS a nova tentativa com chave nova: recusada.
    const pago = await servicoPagoNoCaixa(ana);
    const op = await enviada(ana, "recarga", JSON.parse(tentativa(pago)[1] ?? "{}"),
      { resultado: "aceita", status_http: 200, id_externo: "4321", uuid, link_pagamento: "https://pagamento.exemplo.invalid/4321" });
    expect(await valor<boolean>(dono, ENCERRAR, [op, MOTIVO])).toBe(true);
    const antes = (await eventos(op)).length;
    expect(await confirmarTarde(op)).toBe("cancelada");
    expect(await confirmarTarde(op)).toBe("cancelada");
    expect(await eventos(op)).toHaveLength(antes + 1);
    expect(await producao(op)).toEqual([]);
    expect(await errou(ana, REGISTRAR, [...tentativa(pago), chave("op")])).toBe("OR013");
    expect(await errou(dono, REGISTRAR, [...tentativa(pago), chave("op")])).toBe("OR013");
    expect(Number((await db.query<{ n: string }>("select count(*) as n from public.connect_operacoes where venda_item_id = $1", [pago])).rows[0]?.n)).toBe(1);

    // 2) Ordem inversa: o novo pedido já existe quando a confirmação tardia chega. O alerta é gravado na cancelada e o
    //    pedido novo segue como estava (não retroage).
    // O segundo serviço pago, no mesmo caixa já aberto.
    const venda2 = await valor<string>(ana, "select public.criar_venda($1) as v", [chave("venda")]);
    const outroPago = await valor<string>(ana, "select public.adicionar_item($1, $2, null, 1, $3) as v", [venda2, cat.recarga, chave("item")]);
    await valor(ana, "select public.concluir_venda($1, $2::jsonb, '{}'::jsonb, $3) as v", [venda2, JSON.stringify([{ meio: "dinheiro", valor: 4990 }]), chave("concluir")]);
    const velha = await enviada(ana, "recarga", { linha: "51977776666", plano: 99999, metodo: "LINK", venda_item: outroPago },
      { resultado: "aceita", status_http: 200, id_externo: "4322", uuid: uuid2, link_pagamento: "https://pagamento.exemplo.invalid/4322" });
    expect(await valor<boolean>(dono, ENCERRAR, [velha, MOTIVO])).toBe(true);
    const nova = await registrar(ana, "recarga", { linha: "51977776666", plano: 99999, metodo: "LINK", venda_item: outroPago });
    expect(await confirmarTarde(velha, uuid2)).toBe("cancelada");
    expect((await db.query("select evidencia->>'conferencia_tardia' as alerta from public.connect_operacoes where id=$1", [velha])).rows).toEqual([{ alerta: "true" }]);
    expect(await operacao(nova)).toMatchObject({ situacao: "registrada" });
    expect(await producao(velha)).toEqual([]);
  });

  it("reversão da trava do serviço já recarregado: tira só o gatilho e a função", async () => {
    await db.exec(reversao("20261227010000_recarga_tardia_prende_o_servico_pago.sql"));
    expect(Number((await db.query<{ n: string }>("select count(*) as n from pg_trigger where tgname = 'connect_operacoes_servico_ja_recarregado'")).rows[0]?.n)).toBe(0);
    expect(Number((await db.query<{ n: string }>("select count(*) as n from pg_proc where proname = 'connect_servico_ja_recarregado'")).rows[0]?.n)).toBe(0);
  });

  it("só a recarga pelo LINK aceita pela Nogle e sem pagamento confirmado: o crédito da carteira, a ativação e o desconhecido seguem como estavam", async () => {
    const ana = await naLoja(ids.vendedorA, ids.lojaA);
    const dono = await naLoja(ids.dono, ids.lojaA);
    // A recarga pelo crédito da carteira (SALDO), aceita pela Nogle.
    const saldo = await enviada(ana, "recarga", { linha: "51988887777", plano: 99999, metodo: "SALDO", venda_item: await servicoPagoNoCaixa(ana) });
    // A ativação pelo Pix da Nogle (eSIM), aceita.
    const ativacao = await enviada(ana, "ativacao", { metodo: "LINK", esim: true, ddd: 51, plano: 99999, cliente: CLIENTE }, { resultado: "aceita", status_http: 200, id_externo: "777" });
    // A recarga pelo LINK sem resposta clara da Nogle: a gerência decide pelo connect_resolver.
    const desconhecida = await enviada(ana, "recarga", { linha: "51977776666", plano: 99999, metodo: "LINK" }, { resultado: "desconhecida", mensagem: "Tempo esgotado depois do envio" });
    // A recarga pelo LINK com o pagamento já confirmado pela Nogle.
    const paga = await enviada(ana, "recarga", { linha: "51966665555", plano: 99999, metodo: "LINK" });
    await db.query("update public.connect_operacoes set pagamento_confirmado_em = now() where id = $1", [paga]);
    // A recarga pelo LINK que a Nogle já confirmou (o histórico da linha): feita, conta na produção e não se encerra.
    const feita = await enviada(ana, "recarga", { linha: "51944443333", plano: 99999, metodo: "LINK" });
    expect(await registrarConsulta(feita, { evidencia: "confirmada", mensagem: "Recarga no histórico da linha",
      dados: { data_cadastro: "2026-12-07 10:00:00.000", data_recarga: "2026-12-07" } })).toBe("confirmada");
    const situacoes = { [saldo]: "aguardando_operadora", [ativacao]: "aguardando_operadora", [desconhecida]: "resultado_desconhecido",
      [paga]: "aguardando_operadora", [feita]: "confirmada" };
    for (const [op, situacao] of Object.entries(situacoes)) {
      expect(await operacao(op), op).toMatchObject({ situacao });
      expect(await errou(dono, ENCERRAR, [op, MOTIVO]), op).toBe("22023");
      expect(await operacao(op), op).toMatchObject({ situacao });
      expect(await auditoria(op), op).toEqual([]);
    }
    expect(await producao(feita)).toHaveLength(1);
    // O cancelamento antes do envio não muda: quem registrou cancela, com o motivo curto, sem a auditoria do encerramento.
    const registrada = await registrar(ana, "recarga", { linha: "51955554444", plano: 99999, metodo: "LINK" });
    expect(await errou(dono, ENCERRAR, [registrada, MOTIVO])).toBe("22023");
    expect(await valor<boolean>(ana, CANCELAR, [registrada, "Cliente desistiu"])).toBe(true);
    expect(await operacao(registrada)).toMatchObject({ situacao: "cancelada", resolvida_por: ids.vendedorA, motivo_resolucao: "Cliente desistiu" });
    expect(await auditoria(registrada)).toEqual([]);
  });

  it("a reversão volta à definição anterior: o dono não encerra mais, e a recarga já encerrada segue cancelada, com a auditoria", async () => {
    const vendedor = await naLoja(ids.vendedorAB, ids.lojaB);
    const dono = await naLoja(ids.dono, ids.lojaB);
    const encerrada = await enviada(vendedor, "recarga", { linha: "51988887777", plano: 99999, metodo: "LINK" });
    expect(await valor<boolean>(dono, ENCERRAR, [encerrada, MOTIVO])).toBe(true);
    const parada = await enviada(vendedor, "recarga", { linha: "51977776666", plano: 99999, metodo: "LINK" });

    expect(await errou(dono, CANCELAR, [parada, MOTIVO])).toBe("22023");
    expect(await auditoria(parada)).toEqual([]);
    await db.exec(reversao(MIGRATION));
    expect(await errou(dono, ENCERRAR, [parada, MOTIVO])).toBe("42883");
    expect(await operacao(parada)).toMatchObject({ situacao: "aguardando_operadora" });
    expect(await aConsultar()).toEqual([parada]);
    expect(await operacao(encerrada)).toMatchObject({ situacao: "cancelada", motivo_resolucao: MOTIVO });
    expect(await auditoria(encerrada)).toHaveLength(1);
  });
});
