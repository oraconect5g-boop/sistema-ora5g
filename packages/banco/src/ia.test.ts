// A IA pela API da Claude no banco (04/12/2026; ADR-031; migration 20261204074350_ia_pela_api_da_claude): as permissões
// (ia.sugerir, ia.base, ia.analisar e ia.gerir), a IA desligada até a chave (OR090: sem o sinal do worker), o orçamento
// do mês (OR091; a reserva do pior caso numa trava; o aviso de 80%), o texto do cliente mascarado antes de ser guardado,
// os produtos só da loja do turno com estoque, a base em versões, a aprovação que vira só rascunho (ORA-PERF-010), a
// avaliação só do Dono e a guarda dos textos (apagados depois dos dias; os metadados ficam). Valores FICTÍCIOS; cada teste
// numa transação desfeita. A paridade da máscara com a do domínio está no teste de ponta a ponta do worker.
import type { PGlite } from "@electric-sql/pglite";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { comoUsuario, criarBanco, type Sessao } from "./banco-de-teste";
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
async function naLoja(usuario: string, unidade: string): Promise<Sessao> {
  const s: Sessao = { usuario, sessao: `4a000000-0000-4000-8000-${String(++sessoes).padStart(12, "0")}` };
  await comoUsuario(db, s, () => db.query("select public.selecionar_unidade($1)", [unidade]));
  return s;
}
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
const valor = <T>(s: Sessao, sql: string, params: unknown[] = []) =>
  comoUsuario(db, s, async () => (await db.query<{ v: T }>(sql, params)).rows[0]?.v as T, { criarSessao: false });
const recusa = (s: Sessao, sql: string, params: unknown[] = []) => comoUsuario(db, s, () => erroDe(() => db.query(sql, params)), { criarSessao: false });
async function naChaveSecreta<T>(sql: string, params: unknown[] = []): Promise<T> {
  await db.exec("set role service_role");
  try { return (await db.query<{ v: T }>(sql, params)).rows[0]?.v as T; } finally { await db.exec("reset role"); }
}
/** O código do erro na chave secreta: o savepoint desfaz o erro e o papel juntos (sem "current transaction is aborted"). */
async function recusaNaChaveSecreta(sql: string, params: unknown[] = []): Promise<string | null> {
  await db.exec("savepoint tentativa");
  await db.exec("set role service_role");
  try {
    await db.query(sql, params);
    await db.exec("reset role");
    await db.exec("release savepoint tentativa");
    return null;
  } catch (e) {
    await db.exec("rollback to savepoint tentativa");
    await db.exec("release savepoint tentativa");
    await db.exec("reset role");
    return (e as { code?: string }).code ?? "sem-codigo";
  }
}

const LIGADAS = { sugestao: { ligada: true, modelo: "claude-opus-5-5", esforco: "medium" }, resumo: { ligada: true, modelo: "claude-sonnet-5-5", esforco: "low" },
  recomendacao: { ligada: true, modelo: "claude-opus-5-5", esforco: "high" } };
const AJUSTAR = "select public.ia_ajustar($1, $2, $3::jsonb) as v";
const PAINEL = "select public.ia_painel() as v";
const SUGESTAO = "select public.ia_pedir_sugestao($1, $2) as v";
const ANALISE = "select public.ia_pedir_analise($1, $2::jsonb, $3) as v";
const PEGAR = "select public.ia_worker_pegar($1, 5) as v";
const RESERVAR = "select public.ia_worker_reservar($1, $2) as v";
const REGISTRAR = "select public.ia_worker_registrar($1, $2::jsonb) as v";
const CONCLUIR = "select public.ia_worker_concluir($1, $2, $3::jsonb, $4) as v";
const NANO_POR_CENTAVO = 10_000_000;

type Pedido = { id: string; repetido: boolean };
type Fila = { funcoes: Record<string, { ligada: boolean; modelo: string; esforco: string }>; pedidos: { id: string; funcao: string; modelo: string | null; entrada: string | null; contexto: unknown }[] };

/** O Dono liga as funções com o orçamento (em centavos de dólar) e o worker dá o sinal de que tem a chave. */
async function ligar(orcamentoCentavos: number | null = 500) {
  const dono = await naLoja(ids.dono, ids.lojaA);
  await valor(dono, AJUSTAR, [orcamentoCentavos, 30, JSON.stringify(LIGADAS)]);
  await naChaveSecreta(PEGAR, [ids.organizacao]);
  return dono;
}
const chamada = (custo: number, situacao = "ok") =>
  JSON.stringify({ modelo: "claude-opus-5-5", situacao, tokens_entrada: 100, tokens_saida: 50, tokens_cache_leitura: 0, tokens_cache_escrita: 0, custo_nano: custo });

describe("as permissões da IA", () => {
  it("o painel diz o que cada papel pode; o orçamento e a avaliação só o Dono vê; sem nenhuma permissão, recusa", async () => {
    const dono = await naLoja(ids.dono, ids.lojaA);
    const gerente = await naLoja(ids.gerenteB, ids.lojaB);
    const vendedor = await naLoja(ids.vendedorA, ids.lojaA);
    const tecnico = await naLoja(ids.tecnico, ids.assistencia);
    type Painel = { pode: Record<string, boolean>; orcamento: unknown; avaliacao: unknown; chave: { ligada: boolean }; funcoes: Record<string, { ligada: boolean }>; retencao_dias: number };
    const doDono = await valor<Painel>(dono, PAINEL);
    expect(doDono.pode).toEqual({ sugerir: true, base: true, analisar: true, gerir: true });
    expect(doDono.orcamento).toMatchObject({ orcamento_centavos: null, consumo_nano: 0, reservado_nano: 0, por_funcao: [], por_dia: [] });
    expect(doDono).toMatchObject({ chave: { ligada: false }, retencao_dias: 30, funcoes: { sugestao: { ligada: false }, resumo: { ligada: false }, recomendacao: { ligada: false } } });
    const doGerente = await valor<Painel>(gerente, PAINEL);
    expect(doGerente.pode).toEqual({ sugerir: true, base: true, analisar: true, gerir: false });
    expect([doGerente.orcamento, doGerente.avaliacao]).toEqual([null, null]);
    expect((await valor<Painel>(vendedor, PAINEL)).pode).toEqual({ sugerir: true, base: false, analisar: false, gerir: false });
    expect(await recusa(tecnico, PAINEL)).toBe("42501");
  });

  it("só o Dono ajusta (orçamento, guarda e funções), com a forma conferida e a auditoria", async () => {
    const dono = await naLoja(ids.dono, ids.lojaA);
    const gerente = await naLoja(ids.gerenteB, ids.lojaB);
    expect(await recusa(gerente, AJUSTAR, [500, 30, "{}"])).toBe("42501");
    expect(await recusa(dono, AJUSTAR, [-1, 30, "{}"])).toBe("22023");
    expect(await recusa(dono, AJUSTAR, [500, 0, "{}"])).toBe("22023");
    expect(await recusa(dono, AJUSTAR, [500, 30, JSON.stringify({ sugestao: { ligada: true, modelo: "gpt-9", esforco: "medium" } })])).toBe("22023");
    expect(await recusa(dono, AJUSTAR, [500, 30, JSON.stringify({ sugestao: { ligada: true, modelo: "claude-opus-5-5", esforco: "max" } })])).toBe("22023");
    expect(await recusa(dono, AJUSTAR, [500, 30, JSON.stringify({ desconto: { ligada: true, modelo: "claude-opus-5-5", esforco: "low" } })])).toBe("22023");
    const r = await valor<{ funcoes: Record<string, unknown> }>(dono, AJUSTAR, [500, 45, JSON.stringify({ resumo: LIGADAS.resumo })]);
    expect(r.funcoes).toEqual({ ...{ sugestao: { ligada: false, modelo: "claude-opus-5-5", esforco: "medium" } }, resumo: LIGADAS.resumo,
      recomendacao: { ligada: false, modelo: "claude-opus-5-5", esforco: "medium" } });
    const auditoria = (await db.query<{ acao: string; usuario_id: string }>("select acao, usuario_id from public.auditoria where acao = 'ia.ajustes'")).rows;
    expect(auditoria).toEqual([{ acao: "ia.ajustes", usuario_id: ids.dono }]);
  });

  it("as funções do worker não abrem para quem está logado (só a chave secreta)", async () => {
    const dono = await naLoja(ids.dono, ids.lojaA);
    expect(await recusa(dono, PEGAR, [ids.organizacao])).toBe("42501");
    expect(await recusa(dono, "select public.ia_worker_limpar($1) as v", [ids.organizacao])).toBe("42501");
  });
});

describe("desligada até a chave (OR090) e o orçamento do mês (OR091)", () => {
  it("função desligada, worker sem sinal, sem orçamento: cada um recusa com o motivo; ligada, o pedido entra uma vez por chave", async () => {
    const dono = await naLoja(ids.dono, ids.lojaA);
    const vendedor = await naLoja(ids.vendedorA, ids.lojaA);
    expect(await recusa(vendedor, SUGESTAO, ["quero uma capa", "chave-0000001"])).toBe("OR090");
    await valor(dono, AJUSTAR, [null, 30, JSON.stringify(LIGADAS)]);
    expect(await recusa(vendedor, SUGESTAO, ["quero uma capa", "chave-0000001"])).toBe("OR090");
    await naChaveSecreta(PEGAR, [ids.organizacao]);
    expect((await valor<{ chave: { ligada: boolean } }>(dono, PAINEL)).chave.ligada).toBe(true);
    expect(await recusa(vendedor, SUGESTAO, ["quero uma capa", "chave-0000001"])).toBe("OR091");
    await valor(dono, AJUSTAR, [500, 30, JSON.stringify(LIGADAS)]);
    const p = await valor<Pedido>(vendedor, SUGESTAO, ["quero uma capa", "chave-0000001"]);
    expect(p).toEqual({ id: expect.any(String), repetido: false });
    expect(await valor<Pedido>(vendedor, SUGESTAO, ["outra mensagem", "chave-0000001"])).toEqual({ id: p.id, repetido: true });
    // O sinal velho (mais de 3 minutos): de novo "aguardando chave".
    await db.query("update privado.ia_ajustes set worker_visto_em = now() - interval '4 minutes'");
    expect(await recusa(vendedor, SUGESTAO, ["quero uma capa", "chave-0000002"])).toBe("OR090");
    expect(await recusa(vendedor, SUGESTAO, ["", "chave-0000003"])).toBe("22023");
    expect(await recusa(vendedor, SUGESTAO, ["quero", "curta"])).toBe("22023");
  });

  it("o worker reserva o pior caso numa trava: consumo + reservas + a nova acima do orçamento não passa; a 80% o sino avisa o Dono; a 100% nada entra", async () => {
    const dono = await ligar(100); // US$ 1,00
    const vendedor = await naLoja(ids.vendedorA, ids.lojaA);
    const a = await valor<Pedido>(vendedor, SUGESTAO, ["quero uma capa", "chave-orc-0001"]);
    const b = await valor<Pedido>(vendedor, SUGESTAO, ["quero uma capa", "chave-orc-0002"]);
    const fila = await naChaveSecreta<Fila>(PEGAR, [ids.organizacao]);
    expect(fila.pedidos.map((x) => x.id)).toEqual([a.id, b.id]);
    expect(await naChaveSecreta<boolean>(RESERVAR, [a.id, 60 * NANO_POR_CENTAVO])).toBe(true);
    expect(await naChaveSecreta<boolean>(RESERVAR, [b.id, 50 * NANO_POR_CENTAVO])).toBe(false);
    expect(await naChaveSecreta<boolean>(RESERVAR, [b.id, 40 * NANO_POR_CENTAVO])).toBe(true);
    // Reservar de novo o mesmo pedido troca a reserva dele (não soma).
    expect(await naChaveSecreta<boolean>(RESERVAR, [b.id, 40 * NANO_POR_CENTAVO])).toBe(true);
    expect(await valor<{ percentual: number }>(dono, "select public.ia_orcamento_aviso() as v")).toEqual({ percentual: 100 });
    expect(await recusa(vendedor, SUGESTAO, ["quero uma capa", "chave-orc-0003"])).toBe("OR091");
    await naChaveSecreta(REGISTRAR, [a.id, chamada(30 * NANO_POR_CENTAVO)]);
    await naChaveSecreta(REGISTRAR, [b.id, chamada(55 * NANO_POR_CENTAVO)]);
    expect(await valor<{ percentual: number }>(dono, "select public.ia_orcamento_aviso() as v")).toEqual({ percentual: 85 });
    expect(await valor(vendedor, "select public.ia_orcamento_aviso() as v")).toBeNull();
    expect(await valor<Pedido>(vendedor, SUGESTAO, ["quero uma capa", "chave-orc-0004"])).toMatchObject({ repetido: false });
    await naChaveSecreta(REGISTRAR, [a.id, chamada(15 * NANO_POR_CENTAVO)]);
    expect(await recusa(vendedor, SUGESTAO, ["quero uma capa", "chave-orc-0005"])).toBe("OR091");
    const painel = await valor<{ orcamento: { consumo_nano: number; por_funcao: unknown[]; por_dia: unknown[] } }>(dono, PAINEL);
    expect(painel.orcamento.consumo_nano).toBe(100 * NANO_POR_CENTAVO);
    expect(painel.orcamento.por_funcao).toEqual([{ funcao: "sugestao", chamadas: 3, custo_nano: 100 * NANO_POR_CENTAVO }]);
    expect(painel.orcamento.por_dia).toHaveLength(1);
    // A chamada fica: só de inserção.
    expect(await erroDe(() => db.query("update privado.ia_chamadas set custo_nano = 0"))).not.toBeNull();
    expect(await naChaveSecreta<boolean>(RESERVAR, [a.id, 1])).toBe(false);
    expect(await recusaNaChaveSecreta(REGISTRAR, [a.id, JSON.stringify({ modelo: "x", situacao: "ok", custo_nano: 1 })])).toBe("22023");
  });
});

describe("a sugestão no atendimento: o texto mascarado e os produtos da loja do turno", () => {
  it("o CPF, o telefone e o e-mail não chegam a ser guardados; os produtos vêm da loja do turno, com estoque livre e o preço do balcão", async () => {
    await ligar();
    const vendedor = await naLoja(ids.vendedorA, ids.lojaA);
    const p = await valor<Pedido>(vendedor, SUGESTAO, ["Oi! Meu CPF é 123.456.789-09, fone (41) 99999-8888, joao@exemplo.com. Tem capa de proteção?", "chave-mask-001"]);
    const guardado = (await db.query<{ entrada: string; contexto: { produtos: unknown[] }; modelo: string; esforco: string }>(
      "select entrada, contexto, modelo, esforco from privado.ia_pedidos where id = $1", [p.id])).rows[0];
    expect(guardado?.entrada).toBe("Oi! Meu CPF é [cpf], fone [telefone], [e-mail]. Tem capa de proteção?");
    expect(guardado?.contexto.produtos).toEqual([{ id: cat.capa, nome: "Capa de proteção", preco_centavos: 7_900, disponivel: 10 }]);
    expect([guardado?.modelo, guardado?.esforco]).toEqual(["claude-opus-5-5", "medium"]);
    expect(await valor(vendedor, "select public.ia_pedido($1) as v", [p.id])).toMatchObject({ id: p.id, situacao: "pendente", entrada: guardado?.entrada });

    const ab = await naLoja(ids.vendedorAB, ids.lojaB);
    const naB = await valor<Pedido>(ab, SUGESTAO, ["vocês têm o galaxy a15 ou capa?", "chave-mask-002"]);
    const produtos = (await db.query<{ p: unknown[] }>("select contexto -> 'produtos' as p from privado.ia_pedidos where id = $1", [naB.id])).rows[0]?.p;
    expect(produtos).toEqual([
      { id: cat.aparelho, nome: "Galaxy A15 128 GB Azul", preco_centavos: 139_900, disponivel: 1 },
      { id: cat.capa, nome: "Capa de proteção", preco_centavos: 7_900, disponivel: 3 },
    ]);
    // Sem palavra que case: a lista vai vazia (a IA não sugere produto). A loja do outro não vê o pedido.
    const vazio = await valor<Pedido>(vendedor, SUGESTAO, ["bom dia, tudo bem?", "chave-mask-003"]);
    expect((await db.query<{ p: unknown[] }>("select contexto -> 'produtos' as p from privado.ia_pedidos where id = $1", [vazio.id])).rows[0]?.p).toEqual([]);
    expect(await valor(ab, "select public.ia_pedido($1) as v", [p.id])).toBeNull();
    const dono = await naLoja(ids.dono, ids.lojaA);
    expect(await valor(dono, "select public.ia_pedido($1) as v", [p.id])).toBeNull();
  });

  it("a base de conhecimento em versões: Dono e gerência gravam, o vendedor não; cada pedido guarda a versão usada; as antigas não mudam", async () => {
    await ligar();
    const vendedor = await naLoja(ids.vendedorA, ids.lojaA);
    const gerente = await naLoja(ids.gerenteB, ids.lojaB);
    const dono = await naLoja(ids.dono, ids.lojaA);
    const BASE = "select public.ia_base_salvar($1, $2::jsonb) as v";
    const perguntas = JSON.stringify([{ pergunta: "Vocês entregam?", resposta: "Só a retirada na loja." }]);
    expect(await recusa(vendedor, BASE, ["Troca em 7 dias.", perguntas])).toBe("42501");
    expect(await valor(gerente, BASE, ["Troca em 7 dias.", perguntas])).toEqual({ versao: 1 });
    expect(await valor(dono, BASE, ["Troca em 7 dias. No Pix, 5% nos acessórios.", "[]"])).toEqual({ versao: 2 });
    expect(await recusa(dono, BASE, ["", "[]"])).toBe("22023");
    expect(await recusa(dono, BASE, ["x", JSON.stringify([{ pergunta: "", resposta: "y" }])])).toBe("22023");
    expect(await recusa(dono, BASE, ["x", JSON.stringify([{ pergunta: "a", resposta: "b", extra: 1 }])])).toBe("22023");
    const p = await valor<Pedido>(vendedor, SUGESTAO, ["quero uma capa", "chave-base-001"]);
    expect(await valor(vendedor, "select public.ia_pedido($1) ->> 'base_versao' as v", [p.id])).toBe("2");
    const fila = await naChaveSecreta<{ pedidos: { base: { versao: number; politicas: string } }[] }>(PEGAR, [ids.organizacao]);
    expect(fila.pedidos[0]?.base).toMatchObject({ versao: 2, politicas: "Troca em 7 dias. No Pix, 5% nos acessórios." });
    expect(await erroDe(() => db.query("update privado.ia_base_versoes set politicas = 'outra'"))).not.toBeNull();
    const painel = await valor<{ base: { versao: number }; versoes: { versao: number }[] }>(vendedor, PAINEL);
    expect([painel.base.versao, painel.versoes.map((v) => v.versao)]).toEqual([2, [2, 1]]);
  });
});

describe("o resumo, as recomendações e a avaliação", () => {
  it("a análise é do Dono e da gerência, sem dado pessoal na entrada; aprovar uma recomendação vira só rascunho, uma vez", async () => {
    const dono = await ligar();
    const vendedor = await naLoja(ids.vendedorA, ids.lojaA);
    const gerente = await naLoja(ids.gerenteB, ids.lojaB);
    const numeros = JSON.stringify({ vendas: { total_reais: 12345.6, quantidade: 37 } });
    expect(await recusa(vendedor, ANALISE, ["resumo", numeros, "chave-ana-001"])).toBe("42501");
    expect(await recusa(gerente, ANALISE, ["previsao", numeros, "chave-ana-001"])).toBe("22023");
    expect(await recusa(gerente, ANALISE, ["resumo", "[1, 2]", "chave-ana-001"])).toBe("22023");
    expect(await recusa(gerente, ANALISE, ["resumo", JSON.stringify({ cliente: "CPF 123.456.789-09" }), "chave-ana-001"])).toBe("22023");
    const r = await valor<Pedido>(gerente, ANALISE, ["recomendacao", numeros, "chave-ana-002"]);
    expect(await recusa(gerente, "select public.ia_aprovar_rascunho($1, 0) as v", [r.id])).toBe("22023");

    const fila = await naChaveSecreta<Fila>(PEGAR, [ids.organizacao]);
    expect(fila.pedidos).toEqual([expect.objectContaining({ id: r.id, funcao: "recomendacao", modelo: "claude-opus-5-5", entrada: null, contexto: JSON.parse(numeros) })]);
    const recomendacao = { tipo: "campanha", titulo: "Acessórios com o aparelho", justificativa: "Vendas de R$ 12.345,60.",
      proposta: { descricao: "Capa e película na venda do aparelho", periodo: "dezembro", alvo: "20%" }, numeros: [] };
    await naChaveSecreta(CONCLUIR, [r.id, "concluido", JSON.stringify({ recomendacoes: [recomendacao], descartadas: [] }), null]);
    expect(await recusaNaChaveSecreta(CONCLUIR, [r.id, "concluido", "{}", null])).toBe("P0002");

    expect(await recusa(vendedor, "select public.ia_aprovar_rascunho($1, 0) as v", [r.id])).toBe("42501");
    expect(await recusa(gerente, "select public.ia_aprovar_rascunho($1, 3) as v", [r.id])).toBe("22023");
    const rascunho = await valor<Pedido>(gerente, "select public.ia_aprovar_rascunho($1, 0) as v", [r.id]);
    expect(rascunho).toEqual({ id: expect.any(String), repetido: false });
    expect(await valor(dono, "select public.ia_aprovar_rascunho($1, 0) as v", [r.id])).toEqual({ id: rascunho.id, repetido: true });
    const donoDeFora = await naLoja(ids.donoOutraOrg, ids.lojaOutraOrg);
    expect(await recusa(donoDeFora, "select public.ia_aprovar_rascunho($1, 0) as v", [r.id])).toBe("P0002");
    expect((await db.query("select tipo, titulo, unidade_id, aprovado_por from privado.ia_rascunhos")).rows).toEqual([
      { tipo: "campanha", titulo: "Acessórios com o aparelho", unidade_id: ids.lojaB, aprovado_por: ids.gerenteB }]);
    expect((await db.query("select count(*)::int as n from public.auditoria where acao = 'ia.rascunho_aprovado'")).rows).toEqual([{ n: 1 }]);
    const painel = await valor<{ rascunhos: { titulo: string }[]; pedidos: { id: string }[] }>(gerente, PAINEL);
    expect([painel.rascunhos.map((x) => x.titulo), painel.pedidos.map((x) => x.id)]).toEqual([["Acessórios com o aparelho"], [r.id]]);
    // O Dono vê os rascunhos de todas as lojas.
    expect((await valor<{ rascunhos: unknown[] }>(dono, PAINEL)).rascunhos).toHaveLength(1);
  });

  it("a avaliação: só o Dono pede, uma por vez, e mesmo com as funções desligadas (precisa do worker e do orçamento)", async () => {
    const dono = await naLoja(ids.dono, ids.lojaA);
    const gerente = await naLoja(ids.gerenteB, ids.lojaB);
    const AVALIAR = "select public.ia_pedir_avaliacao($1) as v";
    expect(await recusa(gerente, AVALIAR, ["chave-aval-001"])).toBe("42501");
    expect(await recusa(dono, AVALIAR, ["chave-aval-001"])).toBe("OR090");
    await valor(dono, AJUSTAR, [500, 30, "{}"]);
    await naChaveSecreta(PEGAR, [ids.organizacao]);
    const a = await valor<Pedido>(dono, AVALIAR, ["chave-aval-001"]);
    expect(a.repetido).toBe(false);
    expect(await recusa(dono, AVALIAR, ["chave-aval-002"])).toBe("22023");
    expect(await valor(dono, AVALIAR, ["chave-aval-001"])).toEqual({ id: a.id, repetido: true });
    const fila = await naChaveSecreta<Fila>(PEGAR, [ids.organizacao]);
    expect(fila.pedidos).toEqual([expect.objectContaining({ id: a.id, funcao: "avaliacao", modelo: null })]);
    expect(fila.funcoes.sugestao).toEqual({ ligada: false, modelo: "claude-opus-5-5", esforco: "medium" });
    await naChaveSecreta(CONCLUIR, [a.id, "concluido", JSON.stringify({ total: 4, passou: 4, casos: [] }), null]);
    expect((await valor<{ avaliacao: { situacao: string; resultado: { passou: number } } }>(dono, PAINEL)).avaliacao).toMatchObject({ situacao: "concluido", resultado: { passou: 4 } });
    expect((await db.query("select count(*)::int as n from public.auditoria where acao = 'ia.avaliacao_pedida'")).rows).toEqual([{ n: 1 }]);
  });
});

describe("o worker e a guarda dos textos", () => {
  it("o pedido parado no meio (o worker caiu) falha depois de 10 minutos, e a reserva conta como gasta", async () => {
    await ligar();
    const vendedor = await naLoja(ids.vendedorA, ids.lojaA);
    const p = await valor<Pedido>(vendedor, SUGESTAO, ["quero uma capa", "chave-parado-01"]);
    await naChaveSecreta(PEGAR, [ids.organizacao]);
    expect(await naChaveSecreta<boolean>(RESERVAR, [p.id, 12_345])).toBe(true);
    expect((await naChaveSecreta<Fila>(PEGAR, [ids.organizacao])).pedidos).toEqual([]);
    await db.query("update privado.ia_pedidos set iniciado_em = now() - interval '11 minutes' where id = $1", [p.id]);
    await naChaveSecreta(PEGAR, [ids.organizacao]);
    expect((await db.query("select situacao, custo_reservado_nano::int as r from privado.ia_pedidos where id = $1", [p.id])).rows).toEqual([{ situacao: "falhou", r: 0 }]);
    expect((await db.query("select situacao, custo_nano::int as c from privado.ia_chamadas where pedido_id = $1", [p.id])).rows).toEqual([{ situacao: "incerto", c: 12_345 }]);
    expect(await valor(vendedor, "select public.ia_pedido($1) ->> 'motivo' as v", [p.id])).toBe("O servidor da IA parou no meio; peça de novo");
  });

  it("a limpeza apaga os textos dos pedidos mais velhos que os dias de guarda (o Dono muda) e deixa os metadados e as chamadas", async () => {
    const dono = await ligar();
    const vendedor = await naLoja(ids.vendedorA, ids.lojaA);
    const velho = await valor<Pedido>(vendedor, SUGESTAO, ["quero uma capa", "chave-limpa-001"]);
    const novo = await valor<Pedido>(vendedor, SUGESTAO, ["quero uma película", "chave-limpa-002"]);
    const pendente = await valor<Pedido>(vendedor, SUGESTAO, ["quero um fone", "chave-limpa-003"]);
    await db.query("update privado.ia_pedidos set situacao = 'concluido', resultado = '{\"resposta\": \"x\"}', concluido_em = now() where id = any($1)", [[velho.id, novo.id]]);
    await db.query("update privado.ia_pedidos set pedido_em = now() - interval '31 days' where id = any($1)", [[velho.id, pendente.id]]);
    await db.query("insert into privado.ia_chamadas (organizacao_id, pedido_id, modelo, situacao, custo_nano) values ($1, $2, 'claude-opus-5-5', 'ok', 10)", [ids.organizacao, velho.id]);
    expect(await naChaveSecreta<number>("select public.ia_worker_limpar($1) as v", [ids.organizacao])).toBe(1);
    const linhas = (await db.query<{ id: string; entrada: string | null; contexto: unknown; resultado: unknown; apagado: boolean; funcao: string }>(
      "select id, entrada, contexto, resultado, textos_apagados_em is not null as apagado, funcao from privado.ia_pedidos where id = any($1) order by pedido_em", [[velho.id, novo.id, pendente.id]])).rows;
    expect(linhas.find((l) => l.id === velho.id)).toEqual({ id: velho.id, entrada: null, contexto: null, resultado: null, apagado: true, funcao: "sugestao" });
    expect(linhas.find((l) => l.id === novo.id)?.apagado).toBe(false);
    expect(linhas.find((l) => l.id === pendente.id)?.entrada).toBe("quero um fone");
    expect((await db.query("select count(*)::int as n from privado.ia_chamadas where pedido_id = $1", [velho.id])).rows).toEqual([{ n: 1 }]);
    expect(await valor(vendedor, "select public.ia_pedido($1) ->> 'textos_apagados' as v", [velho.id])).toBe("true");
    // O Dono encurta a guarda para 1 dia: o pedido de ontem também perde o texto.
    await valor(dono, AJUSTAR, [500, 1, JSON.stringify(LIGADAS)]);
    await db.query("update privado.ia_pedidos set pedido_em = now() - interval '2 days' where id = $1", [novo.id]);
    expect(await naChaveSecreta<number>("select public.ia_worker_limpar($1) as v", [ids.organizacao])).toBe(1);
  });
});
