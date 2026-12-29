// Funil de oportunidades e agenda de atividades (lote L5b: ORA-CRM-004, ORA-CRM-005). Banco em memória com
// todas as migrations; dados FICTÍCIOS. Cada teste numa transação desfeita.
import type { PGlite } from "@electric-sql/pglite";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { comoUsuario, comDigitoLuhn, cpf, criarBanco, reversao, type Sessao } from "./banco-de-teste";
import { montarHistoricoDoFunil, pausaDoFunil } from "./cenario-funil";
import { ids, montarCenario } from "./cenario";
import { cat, montarCatalogo } from "./cenario-catalogo";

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
const chave = (prefixo = "form:crm") => `${prefixo}:${String(++chaves).padStart(4, "0")}`;
async function naLoja(usuario: string, unidade: string): Promise<Sessao> {
  const s = { usuario, sessao: `6d000000-0000-4000-8000-${String(++sessoes).padStart(12, "0")}` };
  await comoUsuario(db, s, () => db.query("select public.selecionar_unidade($1)", [unidade]));
  return s;
}
type Falha = { codigo: string; mensagem: string };
async function tentar<T>(s: Sessao | null, sql: string, params: unknown[] = []): Promise<{ v: T } | Falha> {
  return comoUsuario(db, s, async () => {
    await db.exec("savepoint passo");
    try {
      const v = (await db.query<{ v: T }>(sql, params)).rows[0]?.v as T;
      await db.exec("release savepoint passo");
      return { v };
    } catch (e) {
      await db.exec("rollback to savepoint passo");
      await db.exec("release savepoint passo");
      return { codigo: (e as { code?: string }).code ?? "sem-codigo", mensagem: (e as Error).message };
    }
  });
}
async function valor<T>(s: Sessao | null, sql: string, params: unknown[] = []): Promise<T> {
  const r = await tentar<T>(s, sql, params);
  if ("codigo" in r) throw new Error(`${sql.slice(0, 70)} → ${r.mensagem} (${r.codigo})`);
  return r.v;
}
const codigo = async (s: Sessao | null, sql: string, params: unknown[] = []) => {
  const r = await tentar(s, sql, params);
  return "codigo" in r ? r.codigo : null;
};
const linhas = (s: Sessao, sql: string, params: unknown[] = []) => comoUsuario(db, s, async () => (await db.query<Record<string, unknown>>(sql, params)).rows);

const REGISTRAR = "select public.oportunidade_registrar($1, $2::jsonb, $3) as v";
const MOVER = "select public.oportunidade_mover($1, $2, $3::jsonb) as v";
const ATRIBUIR = "select public.oportunidade_atribuir($1, $2, $3) as v";
const ANOTAR = "select public.oportunidade_anotar($1, $2) as v";
const DETALHE = "select public.oportunidade_detalhe($1) as v";
const CRIAR = "select public.atividade_criar($1::jsonb, $2) as v";
const ENCERRAR = "select public.atividade_encerrar($1, $2, $3) as v";
const FUNIL = "select public.crm_funil() as v";
const AGENDA = "select public.crm_agenda() as v";
type Registrada = { id: string; numero: number; repetida: boolean };
type Funil = { gerencia: boolean; oportunidades: { id: string; cliente: string; etapa: string; responsavel: string; atrasada: boolean }[] };
type Agenda = { gerencia: boolean; atividades: { id: string; descricao: string; cliente: string | null; oportunidade_numero: number | null; atrasada: boolean }[] };
type Detalhe = { etapa: string; eventos: { tipo: string; de: string | null; para: string | null; texto: string | null; usuario: string }[]; equipe: { id: string; nome: string }[] | null };

const amanha = () => new Date(Date.now() + 86_400_000).toISOString();
const ontem = () => new Date(Date.now() - 3_600_000).toISOString();
async function clienteDe(s: Sessao, nome: string, base: string) {
  return (await valor<{ id: string }>(s, "select public.cliente_salvar(null, $1::jsonb, null, $2) as v",
    [JSON.stringify({ tipo: "pessoa_fisica", nome, documento: cpf(base), telefone: `419${base.slice(0, 8)}` }), chave("form:cli")])).id;
}
const lead = (extra: object = {}) => JSON.stringify({ origem: "whatsapp", campanha: "Black Friday", interesse: "Galaxy A15 e chip", valor_estimado: 149_900,
  proximo_passo: "Ligar para mostrar o aparelho", proximo_passo_em: amanha(), ...extra });

describe("contrato anterior à pausa do Funil (ORA-CRM-004)", () => {
  beforeEach(async () => { await db.exec(reversao(pausaDoFunil)); });

  it("quem atende registra do cliente da rede; chave repetida devolve a mesma; o funil mostra a cada um o que é seu e à gerência a loja", async () => {
    const ana = await naLoja(ids.vendedorA, ids.lojaA);
    const cliente = await clienteDe(ana, "Maria Teste", "529982247");
    const k = chave();
    const dados = lead();
    const op = await valor<Registrada>(ana, REGISTRAR, [cliente, dados, k]);
    expect(op.repetida).toBe(false);
    expect(await valor(ana, REGISTRAR, [cliente, dados, k])).toEqual({ ...op, repetida: true });
    expect(await codigo(ana, REGISTRAR, [cliente, lead({ interesse: "Outra coisa" }), k])).toBe("OR004");

    expect(await codigo(ana, REGISTRAR, [cliente, lead({ origem: "" }), chave()])).toBe("22023");
    expect(await codigo(ana, REGISTRAR, [cliente, lead({ interesse: "ok" }), chave()])).toBe("22023");
    expect(await codigo(ana, REGISTRAR, [cliente, lead({ proximo_passo_em: "" }), chave()])).toBe("22023");
    expect(await codigo(ana, REGISTRAR, [cliente, lead({ responsavel: ids.vendedorAB }), chave()])).toBe("42501");
    expect(await codigo(ana, REGISTRAR, ["00000000-0000-4000-8000-000000009999", lead(), chave()])).toBe("P0002");
    expect(await codigo(await naLoja(ids.administrador, ids.lojaA), REGISTRAR, [cliente, lead(), chave()])).toBe("42501");

    const funilAna = await valor<Funil>(ana, FUNIL);
    expect(funilAna).toMatchObject({ gerencia: false, oportunidades: [{ id: op.id, cliente: "Maria Teste", etapa: "novo", responsavel: "vendedor.a", atrasada: false }] });
    expect((await valor<Funil>(await naLoja(ids.vendedorAB, ids.lojaA), FUNIL)).oportunidades).toEqual([]);
    expect(await valor<Funil>(await naLoja(ids.dono, ids.lojaA), FUNIL)).toMatchObject({ gerencia: true, oportunidades: [{ id: op.id }] });
    expect((await valor<Funil>(await naLoja(ids.gerenteB, ids.lojaB), FUNIL)).oportunidades).toEqual([]);
    expect(await codigo(await naLoja(ids.tecnico, ids.assistencia), FUNIL)).toBe("42501");

    // Leitura direta pelas regras do banco (RLS).
    expect((await linhas(ana, "select id from public.oportunidades")).map((o) => o.id)).toEqual([op.id]);
    expect(await linhas(await naLoja(ids.vendedorAB, ids.lojaA), "select id from public.oportunidades")).toEqual([]);
    expect(await linhas(await naLoja(ids.gerenteB, ids.lojaB), "select id from public.oportunidades")).toEqual([]);
    expect((await linhas(ana, "select tipo, para from public.oportunidade_eventos where oportunidade_id = $1", [op.id]))).toEqual([{ tipo: "criada", para: "novo" }]);
  });

  it("etapas abertas com próximo passo e histórico; perdida pede o motivo; ganha aponta a venda do mesmo cliente; reabrir é da gerência", async () => {
    const ana = await naLoja(ids.vendedorA, ids.lojaA);
    const cliente = await clienteDe(ana, "Maria Teste", "529982247");
    const outro = await clienteDe(ana, "Outro Cliente", "111444777");
    const op = await valor<Registrada>(ana, REGISTRAR, [cliente, lead(), chave()]);
    expect(await valor(ana, MOVER, [op.id, "contato", JSON.stringify({ proximo_passo: "Mandar a proposta", proximo_passo_em: amanha() })])).toBe(true);
    expect(await valor(ana, MOVER, [op.id, "contato", JSON.stringify({ proximo_passo: "Mandar a proposta", proximo_passo_em: (await db.query<{ v: string }>(
      "select proximo_passo_em::text as v from public.oportunidades where id = $1", [op.id])).rows[0]?.v })])).toBe(false);
    expect(await valor(ana, MOVER, [op.id, "proposta", JSON.stringify({ proximo_passo: "Cobrar resposta", proximo_passo_em: ontem() })])).toBe(true);
    expect((await valor<Funil>(ana, FUNIL)).oportunidades[0]).toMatchObject({ etapa: "proposta", atrasada: true });
    expect(await codigo(ana, MOVER, [op.id, "voando", "{}"])).toBe("22023");
    expect(await codigo(ana, MOVER, [op.id, "perdida", "{}"])).toBe("22023");
    expect(await codigo(ana, MOVER, [op.id, "perdida", JSON.stringify({ motivo_perda: "outro" })])).toBe("22023");
    expect(await valor(ana, MOVER, [op.id, "perdida", JSON.stringify({ motivo_perda: "preco", observacao: "Achou mais barato" })])).toBe(true);
    expect((await db.query("select etapa, motivo_perda, proximo_passo, encerrado_em is not null as encerrada from public.oportunidades where id = $1", [op.id])).rows[0])
      .toEqual({ etapa: "perdida", motivo_perda: "preco", proximo_passo: null, encerrada: true });
    expect(await codigo(ana, MOVER, [op.id, "negociacao", JSON.stringify({ motivo: "Voltou" })])).toBe("42501");
    const dono = await naLoja(ids.dono, ids.lojaA);
    expect(await codigo(dono, MOVER, [op.id, "negociacao", "{}"])).toBe("22023");
    expect(await valor(dono, MOVER, [op.id, "negociacao", JSON.stringify({ motivo: "Cliente voltou pedindo condição" })])).toBe(true);

    // Ganha com a venda concluída do mesmo cliente.
    await valor(ana, "select public.abrir_caixa(10000, $1) as v", [chave("caixa")]);
    const venda = await valor<string>(ana, "select public.criar_venda($1) as v", [chave("venda")]);
    await valor(ana, "select public.adicionar_item($1, $2, null, 1, $3) as v", [venda, cat.capa, chave("item")]);
    await valor(ana, "select public.concluir_venda($1, $2::jsonb, $3::jsonb, $4) as v",
      [venda, JSON.stringify([{ meio: "dinheiro", valor: 7_900 }]), JSON.stringify({ id: outro }), chave("concluir")]);
    expect(await codigo(ana, MOVER, [op.id, "ganha", JSON.stringify({ venda })])).toBe("22023");
    await valor(ana, "select public.venda_vincular_cliente($1, $2, 'Era a Maria') as v", [venda, cliente]);
    expect(await valor(ana, MOVER, [op.id, "ganha", JSON.stringify({ venda })])).toBe(true);
    expect(await valor(ana, MOVER, [op.id, "ganha", "{}"])).toBe(false);

    const eventos = (await valor<Detalhe>(ana, DETALHE, [op.id])).eventos.map((e) => [e.tipo, e.de, e.para]).reverse();
    expect(eventos).toEqual([
      ["criada", null, "novo"], ["etapa", "novo", "contato"], ["proximo_passo", "Ligar para mostrar o aparelho", "Mandar a proposta"],
      ["etapa", "contato", "proposta"], ["proximo_passo", "Mandar a proposta", "Cobrar resposta"], ["etapa", "proposta", "perdida"],
      ["reaberta", "perdida", "negociacao"], ["etapa", "negociacao", "ganha"],
    ]);
  });

  it("trocar o responsável é da gerência, para quem atende na loja; quem perdeu a oportunidade não conduz mais", async () => {
    const ana = await naLoja(ids.vendedorA, ids.lojaA);
    const cliente = await clienteDe(ana, "Maria Teste", "529982247");
    const op = await valor<Registrada>(ana, REGISTRAR, [cliente, lead(), chave()]);
    const bia = await naLoja(ids.vendedorAB, ids.lojaA);
    expect(await codigo(bia, MOVER, [op.id, "contato", "{}"])).toBe("P0002");
    expect(await codigo(bia, ANOTAR, [op.id, "Tentativa"])).toBe("P0002");
    expect(await codigo(ana, ATRIBUIR, [op.id, ids.vendedorAB, "Folga"])).toBe("P0002");
    const dono = await naLoja(ids.dono, ids.lojaA);
    await db.query("update public.perfis_usuario set status = 'bloqueado' where id = $1", [ids.bloqueado]);
    expect(await codigo(dono, ATRIBUIR, [op.id, ids.bloqueado, "Bloqueado"])).toBe("22023");
    expect(await codigo(dono, ATRIBUIR, [op.id, ids.gerenteB, "Outra loja"])).toBe("22023");
    expect(await codigo(dono, ATRIBUIR, [op.id, ids.tecnico, "Não vende"])).toBe("22023");
    expect(await codigo(dono, ATRIBUIR, [op.id, ids.vendedorAB, ""])).toBe("22023");
    expect(await valor(dono, ATRIBUIR, [op.id, ids.vendedorAB, "Ana está de férias"])).toBe(true);
    expect(await valor(dono, ATRIBUIR, [op.id, ids.vendedorAB, "De novo"])).toBe(false);
    expect(await codigo(ana, MOVER, [op.id, "contato", "{}"])).toBe("P0002");
    expect(await valor(bia, ANOTAR, [op.id, "Cliente pediu para ligar depois das 18h"])).toBe(true);
    expect(await codigo(bia, ANOTAR, [op.id, "ok"])).toBe("22023");
    const detalhe = await valor<Detalhe>(dono, DETALHE, [op.id]);
    expect(detalhe.eventos.slice(0, 2).map((e) => [e.tipo, e.de, e.para, e.texto])).toEqual([
      ["nota", null, null, "Cliente pediu para ligar depois das 18h"], ["responsavel", "vendedor.a", "vendedor.ab", "Ana está de férias"],
    ]);
    expect(detalhe.equipe?.map((p) => p.nome)).toEqual(["dono", "vendedor.a", "vendedor.ab"]);
    expect((await valor<Detalhe>(bia, DETALHE, [op.id])).equipe).toBeNull();
    expect(await codigo(ana, DETALHE, [op.id])).toBe("P0002");
    expect((await db.query<{ motivo: string }>("select motivo from public.auditoria where acao = 'oportunidades.alterado' and alvo_id = $1", [op.id])).rows.map((r) => r.motivo))
      .toEqual(["Responsável da oportunidade: Ana está de férias"]);
  });
});

it("a pausa impede criar e mover pela loja, WhatsApp e gerência, e preserva o histórico e as notas autorizadas", async () => {
  const ana = await naLoja(ids.vendedorA, ids.lojaA);
  const dono = await naLoja(ids.dono, ids.lojaA);
  const cliente = await clienteDe(ana, "Maria Teste", "529982247");
  const [aberta, fechada] = await montarHistoricoDoFunil(db, async () => {
    const a = await valor<Registrada>(ana, REGISTRAR, [cliente, lead(), chave()]);
    const f = await valor<Registrada>(ana, REGISTRAR, [cliente, lead(), chave()]);
    await valor(ana, MOVER, [f.id, "perdida", JSON.stringify({ motivo_perda: "sem_resposta" })]);
    return [a, f] as const;
  });
  const cartoes = () => db.query("select * from public.oportunidades order by id");
  const eventos = () => db.query("select * from public.oportunidade_eventos order by id");
  const anteriores = (await cartoes()).rows;
  const historico = (await eventos()).rows;
  for (const origem of ["loja", "whatsapp"]) {
    expect(await tentar(ana, REGISTRAR, [cliente, lead({ origem }), chave()]))
      .toMatchObject({ codigo: "42501", mensagem: expect.stringContaining("Funil pausado") });
  }
  expect(await codigo(ana, MOVER, [aberta.id, "contato", "{}"])).toBe("42501");
  expect(await codigo(ana, MOVER, [aberta.id, "novo", JSON.stringify({
    proximo_passo: "Novo retorno", proximo_passo_em: amanha(),
  })])).toBe("42501");
  expect(await codigo(dono, MOVER, [fechada.id, "novo", JSON.stringify({ motivo: "Cliente voltou" })])).toBe("42501");
  expect(await codigo(dono, ATRIBUIR, [aberta.id, ids.vendedorAB, "Mudança de turno"])).toBe("42501");

  // A API autenticada tem apenas leitura nas tabelas. Uma chamada interna das
  // mesmas RPCs também recebe a pausa; os privilégios de manutenção não mudam.
  expect(await codigo(dono, "update public.oportunidades set etapa = 'negociacao' where id = $1", [aberta.id])).toBe("42501");
  const viaTabelas = await db.query(`select papel, tabela from
    (values ('anon'), ('authenticated')) p(papel)
    cross join (values ('public.oportunidades'), ('public.oportunidade_eventos')) t(tabela)
    where has_table_privilege(papel::name, tabela, 'INSERT, UPDATE, DELETE, TRUNCATE')
       or has_any_column_privilege(papel::name, tabela, 'INSERT, UPDATE')`);
  expect(viaTabelas.rows).toEqual([]);
  const outraLoja = await naLoja(ids.gerenteB, ids.lojaB);
  const recusa = { codigo: "42501", mensagem: "Funil pausado: criação e movimentação de oportunidades suspensas" };
  expect(await tentar(outraLoja, MOVER, [aberta.id, "contato", "{}"])).toEqual(recusa);
  expect(await tentar(outraLoja, MOVER, [ids.lojaB, "contato", "{}"])).toEqual(recusa);
  const internas: [string, unknown[]][] = [
    [REGISTRAR, [cliente, lead(), chave()]],
    [MOVER, [aberta.id, "contato", "{}"]],
    [ATRIBUIR, [aberta.id, ids.vendedorAB, "Mudança de turno"]],
  ];
  for (const [sql, params] of internas) {
    await db.exec("savepoint interna; set local role service_role");
    await expect(db.query(sql, params)).rejects.toMatchObject({ code: "42501", message: expect.stringContaining("Funil pausado") });
    await db.exec("rollback to savepoint interna; release savepoint interna");
  }
  expect((await cartoes()).rows).toEqual(anteriores);
  expect((await eventos()).rows).toEqual(historico);
  expect((await valor<Funil>(ana, FUNIL)).oportunidades.map(o => o.id).sort()).toEqual([aberta.id, fechada.id].sort());
  expect(await valor(ana, ANOTAR, [aberta.id, "Nota do atendimento"])).toBe(true);
  expect((await valor<Detalhe>(ana, DETALHE, [aberta.id])).eventos[0]).toMatchObject({ tipo: "nota", texto: "Nota do atendimento" });
  expect(await codigo(outraLoja, ANOTAR, [aberta.id, "Fora da loja"])).toBe("P0002");
  expect(await codigo(outraLoja, DETALHE, [aberta.id])).toBe("P0002");
  expect((await cartoes()).rows).toEqual(anteriores);
});

it("inventaria as funções do banco que consultam o cartão, chamam as portas pausadas ou gravam seu histórico", async () => {
  // Catálogo efetivo depois de aplicar as migrations, sem contar versões antigas de uma função.
  const { rows } = await db.query<{ nome: string; corpo: string }>(`
    select n.nspname || '.' || p.proname as nome, p.prosrc as corpo
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname in ('public', 'privado')
      and (p.prosrc ~* 'oportunidade|crm_evento' or p.proname in ('oportunidade_registrar', 'oportunidade_mover', 'oportunidade_atribuir'))
    order by 1`);
  const funcoes = rows.map(({ nome, corpo }) => ({
    nome, corpo: corpo.replace(/--[^\n]*|\/\*[\s\S]*?\*\//g, " ").replace(/"/g, "").replace(/\s+/g, " ").toLowerCase(),
  }));
  const nomes = (expressao: RegExp) => funcoes.filter(f => expressao.test(f.corpo)).map(f => f.nome);
  const consultas = /\b(?:from|join) (?:only )?(?:public\s*\.\s*)?oportunidades\b/;
  expect(nomes(consultas)).toEqual([
    "public.anuncios_painel", "public.atendimento_conversa", "public.atividade_criar",
    "public.cliente_dados_do_titular", "public.crm_agenda", "public.crm_funil", "public.oportunidade_anotar", "public.oportunidade_detalhe",
  ]);
  // A venda não movimenta cartão; anúncios e WhatsApp apenas o consultam.
  expect(nomes(/\boportunidade_(?:registrar|mover|atribuir)\s*\(/)).toEqual([]);
  const portas = funcoes.filter(f => /\.oportunidade_(?:registrar|mover|atribuir)$/.test(f.nome));
  expect(portas).toHaveLength(3);
  expect(portas.every(f => f.corpo.includes("raise exception 'funil pausado:"))).toBe(true);
  const escrita = /\b(?:insert into|update|delete from|merge into|truncate(?: table)?) (?:only )?(?:public\s*\.\s*)?oportunidades\b[^;]*/g;
  expect(funcoes.flatMap(f => [...f.corpo.matchAll(escrita)].map(m => [f.nome, m[0]]))).toEqual([
    ["public.clientes_mesclar", "update public.oportunidades o set cliente_id = v_fica.id where o.cliente_id = v_sai.id"],
  ]);
  expect(nomes(/\b(?:insert into|update|delete from|merge into|truncate(?: table)?) (?:only )?(?:public\s*\.\s*)?oportunidade_eventos\b/))
    .toEqual(["privado.crm_evento"]);
  expect(nomes(/\bcrm_evento\s*\(/)).toEqual(["public.atividade_criar", "public.atividade_encerrar", "public.oportunidade_anotar"]);
});

describe("agenda de atividades (ORA-CRM-005)", () => {
  it("cada um vê a sua agenda e a gerência a da loja; concluir e cancelar pedem o resultado; a oportunidade guarda o que foi feito", async () => {
    const ana = await naLoja(ids.vendedorA, ids.lojaA);
    const cliente = await clienteDe(ana, "Maria Teste", "529982247");
    const [op, fechada] = await montarHistoricoDoFunil(db, async () => {
      const aberta = await valor<Registrada>(ana, REGISTRAR, [cliente, lead(), chave()]);
      const encerrada = await valor<Registrada>(ana, REGISTRAR, [cliente, lead(), chave()]);
      await valor(ana, MOVER, [encerrada.id, "perdida", JSON.stringify({ motivo_perda: "desistiu" })]);
      return [aberta, encerrada] as const;
    });
    const k = chave();
    const lerCartao = async () => (await db.query("select * from public.oportunidades where id = $1", [op.id])).rows;
    const cartaoAnterior = await lerCartao();
    expect(cartaoAnterior).toHaveLength(1);
    const atividade = JSON.stringify({ tipo: "ligacao", descricao: "Ligar sobre a proposta", vence_em: ontem(), oportunidade: op.id });
    const ligar = await valor<{ id: string; repetida: boolean }>(ana, CRIAR, [atividade, k]);
    expect(await lerCartao()).toEqual(cartaoAnterior);
    expect(await valor(ana, CRIAR, [atividade, k])).toEqual({ ...ligar, repetida: true });
    await valor(ana, CRIAR, [JSON.stringify({ tipo: "mensagem", descricao: "Mandar foto da capa", vence_em: amanha(), cliente }), chave()]);
    await valor(ana, CRIAR, [JSON.stringify({ tipo: "tarefa", descricao: "Conferir vitrine", vence_em: amanha() }), chave()]);
    expect(await codigo(ana, CRIAR, [JSON.stringify({ tipo: "voar", descricao: "x", vence_em: amanha() }), chave()])).toBe("22023");
    expect(await codigo(ana, CRIAR, [JSON.stringify({ tipo: "tarefa", descricao: "Sem data", vence_em: "amanhã" }), chave()])).toBe("22023");
    expect(await codigo(ana, CRIAR, [JSON.stringify({ tipo: "tarefa", descricao: "Para a colega", vence_em: amanha(), responsavel: ids.vendedorAB }), chave()])).toBe("42501");

    const agenda = await valor<Agenda>(ana, AGENDA);
    expect(agenda.atividades.map((a) => [a.descricao, a.cliente, a.oportunidade_numero, a.atrasada])).toEqual([
      ["Ligar sobre a proposta", "Maria Teste", op.numero, true], ["Mandar foto da capa", "Maria Teste", null, false], ["Conferir vitrine", null, null, false],
    ]);
    const bia = await naLoja(ids.vendedorAB, ids.lojaA);
    expect((await valor<Agenda>(bia, AGENDA)).atividades).toEqual([]);
    expect(await codigo(bia, CRIAR, [JSON.stringify({ tipo: "tarefa", descricao: "Na oportunidade dela", vence_em: amanha(), oportunidade: op.id }), chave()])).toBe("P0002");
    expect(await codigo(bia, ENCERRAR, [ligar.id, true, "Tentativa"])).toBe("P0002");
    const dono = await naLoja(ids.dono, ids.lojaA);
    expect((await valor<Agenda>(dono, AGENDA)).atividades).toHaveLength(3);
    expect(await valor(dono, CRIAR, [JSON.stringify({ tipo: "visita", descricao: "Visitar a cliente", vence_em: amanha(), responsavel: ids.vendedorA, oportunidade: op.id }), chave()]))
      .toMatchObject({ repetida: false });

    expect(await codigo(ana, ENCERRAR, [ligar.id, true, ""])).toBe("22023");
    expect(await valor(ana, ENCERRAR, [ligar.id, true, "Cliente vem amanhã"])).toBe(true);
    expect(await lerCartao()).toEqual(cartaoAnterior);
    expect(await valor(ana, ENCERRAR, [ligar.id, true, "Cliente vem amanhã"])).toBe(false);
    expect(await codigo(ana, ENCERRAR, [ligar.id, false, "Cancelar a feita"])).toBe("22023");
    expect((await db.query("select situacao, resultado, encerrada_por from public.atividades where id = $1", [ligar.id])).rows[0])
      .toEqual({ situacao: "feita", resultado: "Cliente vem amanhã", encerrada_por: ids.vendedorA });
    expect((await valor<Agenda>(ana, AGENDA)).atividades.map((a) => a.descricao)).toEqual(["Mandar foto da capa", "Conferir vitrine", "Visitar a cliente"]);
    const eventos = (await valor<Detalhe>(ana, DETALHE, [op.id])).eventos.filter((e) => e.tipo === "atividade").map((e) => [e.de, e.para, e.texto, e.usuario]).reverse();
    expect(eventos).toEqual([
      [null, "aberta", "Ligar sobre a proposta", "vendedor.a"], [null, "aberta", "Visitar a cliente", "dono"], ["aberta", "feita", "Ligar sobre a proposta: Cliente vem amanhã", "vendedor.a"],
    ]);
    // Oportunidade encerrada não recebe atividade nova.
    expect(await codigo(ana, CRIAR, [JSON.stringify({ tipo: "ligacao", descricao: "Tentar de novo", vence_em: amanha(), oportunidade: fechada.id }), chave()])).toBe("22023");
  });
});

it("encomenda sem saldo reserva ICCID por 24h na loja, sem enviar mensagem sem consentimento", async () => {
  const b = await naLoja(ids.vendedorAB,ids.lojaB);
  const a = await naLoja(ids.vendedorA,ids.lojaA);
  const cliente = await clienteDe(b,"Maria Teste","529982247");
  const criar="select public.encomenda_registrar($1,$2,$3) as v";
  const args=[cliente,"CHI-0001","00000000-0000-4000-8000-000000000071"];
  expect(await codigo(a,criar,args)).toBe("55000");
  const pedido=await valor<string>(b,criar,args);
  expect(await valor(b,criar,args)).toBe(pedido);
  expect(await codigo(b,criar,[cliente,args[1],ids.lojaB])).toBe("23505");
  const lista="select id,disponivel from public.encomendas_da_loja()";
  expect(await linhas(a,lista)).toEqual([]);
  expect(await linhas(b,lista)).toEqual([{id:pedido,disponivel:false}]);
  await db.query("select privado.registrar_item_serializado($1,$2,null,null,$3,'entrada_importacao','teste:reposicao')",[ids.lojaB,cat.chip,comDigitoLuhn("895510000000000002")]);
  expect(await linhas(b,lista)).toEqual([{id:pedido,disponivel:true}]);
  expect((await db.query("select quantidade,reservado from public.estoque_saldos where unidade_id=$1 and variante_id=$2",[ids.lojaB,cat.chip])).rows).toEqual([{quantidade:1,reservado:0}]);
  const reservar="select public.encomenda_reservar($1) as v";
  expect(await codigo(a,reservar,[pedido])).toBe("P0002");
  expect(await valor(b,reservar,[pedido])).toBe("consentimento");
  expect(await valor(b,reservar,[pedido])).toBe("consentimento");
  expect(await linhas(b,"select estado,disponivel,aviso from public.encomendas_da_loja()")).toEqual([{estado:"ativa",disponivel:false,aviso:null}]);
  expect((await db.query("select expira_em-criado_em=interval '24 hours' as prazo from public.estoque_reservas where variante_id=$1 and unidade_id=$2",[cat.chip,ids.lojaB])).rows).toEqual([{prazo:true}]);
  expect((await db.query("select reservado from public.estoque_saldos where unidade_id=$1 and variante_id=$2",[ids.lojaB,cat.chip])).rows).toEqual([{reservado:1}]);
  const fechar="select public.encomenda_encerrar($1) as v";
  expect(await codigo(a,fechar,[pedido])).toBe("P0002");
  await valor(b,fechar,[pedido]);
  expect((await db.query("select reservado from public.estoque_saldos where unidade_id=$1 and variante_id=$2",[ids.lojaB,cat.chip])).rows).toEqual([{reservado:0}]);
  expect(await linhas(b,lista)).toEqual([]);
  expect(await valor(b,criar,args)).toBe(pedido);
  expect(await linhas(b,lista)).toEqual([]);
});

it("reposição automática prioriza a primeira encomenda e transfere o ICCID ao PDV uma vez", async()=>{
  const s=await naLoja(ids.vendedorAB,ids.lojaB);
  const outro=await naLoja(ids.vendedorA,ids.lojaA);
  const criar="select public.encomenda_registrar($1,'CHI-0001',gen_random_uuid()) as v";
  const cliente=await clienteDe(s,"Maria Teste","529982247");
  const primeiro=await valor<string>(s,criar,[cliente]);
  await db.query("update privado.encomendas set criada_em=now()-interval '1 minute' where id=$1",[primeiro]);
  const segundo=await valor<string>(s,criar,[await clienteDe(s,"Cliente Teste","123456789")]);
  await db.query("select privado.registrar_item_serializado($1,$2,null,null,$3,'entrada_importacao','teste:reposicao')",[ids.lojaB,cat.chip,comDigitoLuhn("895510000000000002")]);
  await db.exec("set constraints all immediate");
  const lista="select id,estado,aviso from public.encomendas_da_loja()";
  expect(await linhas(s,lista)).toEqual([{id:primeiro,estado:"ativa",aviso:null},{id:segundo,estado:null,aviso:null}]);
  const atender="select public.encomenda_atender($1) as v";
  expect(await codigo(outro,atender,[primeiro])).toBe("P0002");
  expect(await codigo(s,atender,[segundo])).toBe("22023");
  const erro=await codigo(s,atender,[primeiro]);
  expect(erro).not.toBeNull();
  expect(await linhas(s,lista)).toMatchObject([{estado:"ativa"},{estado:null}]);
  await db.query("insert into public.precos(organizacao_id,variante_id,unidade_id,valor_centavos,inicio,origem) values($1,$2,$3,1000,now()-interval '1 day','manual')",[ids.organizacao,cat.chip,ids.lojaB]);
  await valor(s,"select public.abrir_caixa(10000,$1) as v",[chave()]);
  const venda=await valor(s,atender,[primeiro]);
  expect(await valor(s,atender,[primeiro])).toBe(venda);
  const concluir="select public.concluir_venda($1,$2::jsonb,$3::jsonb,$4) as v";
  const dinheiro=JSON.stringify([{meio:"dinheiro",valor:1000}]);
  const diferente=await clienteDe(s,"Cadastro Diferente","987654321");
  expect(await codigo(s,concluir,[venda,dinheiro,JSON.stringify({id:diferente}),chave()])).toBe("22023");
  await valor(s,concluir,[venda,dinheiro,"{}",chave()]);
  expect((await db.query("select situacao,cliente_id from public.vendas where id=$1",[venda])).rows).toEqual([{situacao:"concluida",cliente_id:cliente}]);
  expect(await linhas(s,lista)).toEqual([{id:segundo,estado:null,aviso:null}]);
  expect((await db.query("select i.item_serializado_id=r.item_serializado_id as mesmo from public.venda_itens i join privado.encomendas e on e.venda_id=i.venda_id join public.estoque_reservas r on r.id=e.reserva_id where e.id=$1",[primeiro])).rows).toEqual([{mesmo:true}]);
});
