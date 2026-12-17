// O WhatsApp oficial e a caixa de entrada no CRM (lote WHATS-b, 03/12/2026; ORA-WHATS-001 a 006): o aviso da Meta (só
// com o segredo, guardado uma vez), a leitura pelo worker (a conversa na loja certa, uma vez), a caixa por loja e por
// pessoa, a atribuição e a transferência na história, a janela de 24 horas, os modelos (utilidade, aprovado,
// finalidade, consentimento e limites), as etiquetas, as respostas rápidas, o SLA, o repasse para humano, a retenção e
// o histórico do cliente. O worker é o papel service_role chamando as funções dele; o site, o papel anon com o segredo
// do aviso. Banco em memória com todas as migrations; dados FICTÍCIOS (números, nomes e ids da Meta inventados aqui).
import type { PGlite } from "@electric-sql/pglite";
import { createHash } from "node:crypto";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

import {cat,montarCatalogo} from "./cenario-catalogo";
import { comDigitoLuhn, comoUsuario, criarBanco, type Sessao } from "./banco-de-teste";
import { ids, montarCenario } from "./cenario";

let db: PGlite;
beforeAll(async () => {
  db = await criarBanco();
  await montarCenario(db);
});
beforeEach(async () => { await db.exec("begin"); });
afterEach(async () => { await db.exec("rollback"); });
afterAll(async () => { await db.close(); });

let sessoes = 0;
let chaves = 0;
const chave = (p: string) => `whatsb:${p}:${String(++chaves).padStart(4, "0")}`;
async function naLoja(usuario: string, unidade: string): Promise<Sessao> {
  const s = { usuario, sessao: `7d200000-0000-4000-8000-${String(++sessoes).padStart(12, "0")}` };
  await comoUsuario(db, s, () => db.query("select public.selecionar_unidade($1)", [unidade]));
  return s;
}
async function tentar<T>(s: Sessao | null, sql: string, params: unknown[] = []): Promise<{ v: T } | { codigo: string; mensagem: string }> {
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
  }, { criarSessao: false });
}
async function valor<T>(s: Sessao | null, sql: string, params: unknown[] = []): Promise<T> {
  const r = await tentar<T>(s, sql, params);
  if ("codigo" in r) throw new Error(`${sql.slice(0, 70)} → ${r.mensagem} (${r.codigo})`);
  return r.v;
}
const codigo = async (s: Sessao | null, sql: string, params: unknown[] = []) => { const r = await tentar(s, sql, params); return "codigo" in r ? r.codigo : null; };
async function comoWorker<T>(sql: string, params: unknown[] = []): Promise<T> {
  await db.exec("savepoint worker");
  await db.exec("set local role service_role");
  try {
    const v = (await db.query<{ v: T }>(sql, params)).rows[0]?.v as T;
    await db.exec("reset role");
    await db.exec("release savepoint worker");
    return v;
  } catch (e) {
    await db.exec("rollback to savepoint worker");
    await db.exec("release savepoint worker");
    throw e;
  }
}

// O segredo do aviso (no servidor, derivado do segredo do app) e o número da Meta: fictícios.
const SEGREDO = "segredo-do-aviso-ficticio-0123456789abcdef0123456789";
const IMPRESSAO = createHash("sha256").update(SEGREDO).digest("hex");
const NUMERO = "109876543210";
const agoraEmSegundos = () => Math.floor(Date.now() / 1000);
const ASSINATURA = `sha256=${"a".repeat(64)}`;
let wamids = 0;
const wamid = () => `wamid.FICTICIO.${++wamids}`;

/** O worker registra o número e o segredo; o Dono liga o número à rede (com a loja A como padrão, se pedido). */
async function ligar(opcoes: { lojaPadrao?: string } = {}) {
  await comoWorker("select public.whatsapp_worker_ligar($1, $2) as v", [NUMERO, IMPRESSAO]);
  const dono = await naLoja(ids.dono, ids.lojaA);
  await valor(dono, "select public.atendimento_ajustar($1::jsonb) as v", [JSON.stringify({ numero: NUMERO, ...(opcoes.lojaPadrao ? { unidade_padrao: opcoes.lojaPadrao } : {}) })]);
  return dono;
}
/** O aviso como o site guarda e o worker aplica (eventos já lidos do corpo da Meta). */
async function aplicar(eventos: object[], assinaturaValida = true) {
  const corpo = JSON.stringify({ object: "whatsapp_business_account", eventos, n: ++wamids });
  expect(await valor(null, "select public.whatsapp_aviso_receber($1, $2, $3) as v", [SEGREDO, corpo, ASSINATURA])).toBe("guardado");
  const lote = await comoWorker<{ id: number; corpo: string }[]>("select public.whatsapp_worker_avisos(10) as v");
  const aviso = lote.find((a) => a.corpo === corpo);
  expect(aviso).toBeDefined();
  return comoWorker<Record<string, number | boolean>>("select public.whatsapp_worker_aviso_aplicar($1, $2::jsonb) as v",
    [aviso?.id, JSON.stringify({ assinatura_valida: assinaturaValida, eventos })]);
}
const mensagem = (texto: string, de: { wa_id?: string; usuario?: string; nome?: string } = {}, extra: object = {}) => ({
  tipo: "mensagem", numero: NUMERO, numero_exibicao: "554130000000", id: wamid(), usuario: de.usuario ?? "BR.0000ficticio1",
  wa_id: de.wa_id ?? "5541987650001", nome: de.nome ?? "Carla (perfil)", ocorrido_em: agoraEmSegundos(), tipo_mensagem: "texto", texto, ...extra,
});
/** A cliente Carla, com o WhatsApp do número fictício 41987650001, cadastrada pela Ana na loja A. */
async function carla(consentir: ("servico" | "pos_venda")[] = []) {
  const ana = await naLoja(ids.vendedorA, ids.lojaA);
  const id = (await valor<{ id: string }>(ana, "select public.cliente_salvar(null, $1::jsonb, null, $2) as v",
    [JSON.stringify({ tipo: "pessoa_fisica", nome: "Carla Cliente", telefone: "41987650001" }), chave("cliente")])).id;
  for (const finalidade of consentir) await valor(ana, "select public.cliente_consentir($1, 'whatsapp', $2, true, 'loja') as v", [id, finalidade]);
  return id;
}
const conversaDo = async (wa_id: string) => (await db.query<{ id: string; unidade_id: string | null; atendente_id: string | null; origem: string; campanha: unknown; situacao: string; modo: string; pede_humano: boolean }>(
  `select c.id, c.unidade_id, c.atendente_id, c.origem, c.campanha, c.situacao, c.modo, c.pede_humano from privado.whatsapp_conversas c
   join privado.whatsapp_contatos k on k.id = c.contato_id where k.wa_id = $1 order by c.aberta_em desc, c.numero desc limit 1`, [wa_id])).rows[0];
const eventos = async (conversa: string) => (await db.query<{ tipo: string; de: string | null; para: string | null; detalhe: string | null }>(
  "select tipo, de, para, detalhe from privado.whatsapp_conversa_eventos where conversa_id = $1 order by id", [conversa])).rows;
const caixa = (s: Sessao, filtro: string | null = null, cliente: string | null = null) =>
  valor<{ conversas: { id: string; atrasada: boolean; pede_humano: boolean; nome: string; telefone: string }[]; contagens: Record<string, number>; ligado: boolean; cliente: unknown; modelos: unknown[] }>(
    s, "select public.atendimento_caixa($1, $2) as v", [filtro, cliente]);
const MODELOS = [
  { nome: "pedido_pronto", idioma: "pt_BR", id: "111", categoria: "UTILITY", situacao: "APPROVED", formato: "POSITIONAL", corpo: "Olá {{1}}, seu pedido {{2}} está pronto.", parametros: ["1", "2"], cabecalho: "nenhum", extras_com_variavel: false },
  { nome: "pos_venda_obrigado", idioma: "pt_BR", id: "112", categoria: "UTILITY", situacao: "APPROVED", formato: "NAMED", corpo: "Oi {{nome}}, como está o aparelho?", parametros: ["nome"], cabecalho: "nenhum", extras_com_variavel: false },
  { nome: "nota_fiscal", idioma: "pt_BR", id: "113", categoria: "UTILITY", situacao: "APPROVED", formato: "POSITIONAL", corpo: "Olá {{1}}, segue a nota {{2}}.", parametros: ["1", "2"], cabecalho: "documento", extras_com_variavel: false },
  { nome: "promocao", idioma: "pt_BR", id: "114", categoria: "MARKETING", situacao: "APPROVED", formato: "POSITIONAL", corpo: "Promoção!", parametros: [], cabecalho: "nenhum", extras_com_variavel: false },
  { nome: "pedido_em_analise", idioma: "pt_BR", id: "115", categoria: "UTILITY", situacao: "PENDING", formato: "POSITIONAL", corpo: "Em análise", parametros: [], cabecalho: "nenhum", extras_com_variavel: false },
];
async function modelos(dono: Sessao) {
  await comoWorker("select public.whatsapp_worker_modelos($1, $2::jsonb) as v", [NUMERO, JSON.stringify(MODELOS)]);
  const id = async (nome: string) => (await db.query<{ id: string }>("select id from privado.whatsapp_modelos where nome = $1", [nome])).rows[0]?.id ?? "";
  const m = { pedido: await id("pedido_pronto"), posVenda: await id("pos_venda_obrigado"), nota: await id("nota_fiscal"), promocao: await id("promocao"), pendente: await id("pedido_em_analise") };
  await valor(dono, "select public.atendimento_modelo_finalidade($1, 'pedido') as v", [m.pedido]);
  await valor(dono, "select public.atendimento_modelo_finalidade($1, 'pos_venda') as v", [m.posVenda]);
  return m;
}

describe("o aviso da Meta (a rota pública do site → o banco)", () => {
  it("só passa com o segredo do aviso, guarda o corpo uma vez e não deixa ninguém ler a fila", async () => {
    const corpo = JSON.stringify({ object: "whatsapp_business_account", entry: [] });
    // Antes de o worker gravar a impressão do segredo, nada passa.
    expect(await codigo(null, "select public.whatsapp_aviso_receber($1, $2, $3)", [SEGREDO, corpo, ASSINATURA])).toBe("42501");
    await comoWorker("select public.whatsapp_worker_ligar($1, $2) as v", [NUMERO, IMPRESSAO]);
    expect(await valor(null, "select public.whatsapp_aviso_receber($1, $2, $3) as v", [SEGREDO, corpo, ASSINATURA])).toBe("guardado");
    expect(await valor(null, "select public.whatsapp_aviso_receber($1, $2, $3) as v", [SEGREDO, corpo, ASSINATURA])).toBe("repetido");
    expect(await codigo(null, "select public.whatsapp_aviso_receber($1, $2, $3)", [`${SEGREDO}x`, corpo, ASSINATURA])).toBe("42501");
    expect(await codigo(null, "select public.whatsapp_aviso_receber($1, $2, $3)", [SEGREDO, corpo, "sha256=XYZ"])).toBe("22023");
    expect(await codigo(null, "select public.whatsapp_aviso_receber($1, $2, $3)", [SEGREDO, "", ASSINATURA])).toBe("22023");
    // A fila e as conversas não são lidas direto por ninguém de fora (nem pelo anônimo, nem por quem está logado).
    expect(await codigo(null, "select count(*) from privado.whatsapp_avisos")).toBe("42501");
    const dono = await naLoja(ids.dono, ids.lojaA);
    expect(await codigo(dono, "select count(*) from privado.whatsapp_conversas")).toBe("42501");
    expect(await codigo(dono, "select public.whatsapp_worker_avisos(10)")).toBe("42501");
    // A fila tem teto: com 5.000 à espera, o próximo aviso é recusado (a Meta tenta de novo depois).
    await db.query(`insert into privado.whatsapp_avisos (impressao, corpo, assinatura)
                    select sha256(convert_to('x' || g, 'UTF8')), '{}', $1 from generate_series(1, 4999) g`, [ASSINATURA]);
    expect(await codigo(null, "select public.whatsapp_aviso_receber($1, $2, $3)", [SEGREDO, "{\"outro\": 1}", ASSINATURA])).toBe("OR070");
  });

  it("o worker lê: número sem rede não vira conversa; a assinatura que não confere é recusada e o corpo some", async () => {
    await comoWorker("select public.whatsapp_worker_ligar($1, $2) as v", [NUMERO, IMPRESSAO]);
    expect(await aplicar([mensagem("Oi")])).toMatchObject({ mensagens: 0, sem_rede: 1 });
    expect((await db.query("select count(*)::int as n from privado.whatsapp_conversas")).rows[0]).toEqual({ n: 0 });
    expect(await aplicar([mensagem("Oi")], false)).toEqual({ recusado: true });
    expect((await db.query("select situacao, corpo, assinatura from privado.whatsapp_avisos order by id desc limit 1")).rows[0])
      .toEqual({ situacao: "recusado", corpo: null, assinatura: null });
    expect((await db.query("select count(*)::int as n from privado.whatsapp_avisos where corpo is not null")).rows[0]).toEqual({ n: 0 });
  });
});

describe("a conversa que chega (o worker aplica o aviso)", () => {
  it("vira conversa uma vez, com o cliente ligado sozinho pelo telefone (wa_id sem o nono dígito), na loja padrão, com o anúncio de origem", async () => {
    const cliente = await carla();
    await ligar({ lojaPadrao: ids.lojaA });
    const primeira = mensagem("Quero saber do Galaxy", { wa_id: "554187650001" }, { anuncio: { source_type: "ad", source_id: "120000001", headline: "Galaxy em 12x", ctwa_clid: "clid-ficticio", outro: "fora" } });
    expect(await aplicar([primeira, { ...primeira }])).toMatchObject({ mensagens: 1, repetidas: 1 });
    const c = await conversaDo("554187650001");
    expect(c).toMatchObject({ unidade_id: ids.lojaA, atendente_id: null, origem: "anuncio", situacao: "aberta", modo: "humano", pede_humano: false });
    expect(c?.campanha).toEqual({ source_type: "ad", source_id: "120000001", headline: "Galaxy em 12x", ctwa_clid: "clid-ficticio" });
    expect((await db.query("select telefone, cliente_id from privado.whatsapp_contatos where wa_id = '554187650001'")).rows[0]).toEqual({ telefone: "41987650001", cliente_id: cliente });
    // O mesmo aviso de novo (a Meta repete por até 7 dias) não duplica a mensagem.
    expect(await aplicar([primeira])).toMatchObject({ mensagens: 0, repetidas: 1 });
    expect((await db.query("select count(*)::int as n from privado.whatsapp_mensagens")).rows[0]).toEqual({ n: 1 });
    expect(await eventos(c!.id)).toEqual([{ tipo: "aberta", de: null, para: "Loja A", detalhe: "O cliente escreveu por um anúncio" }]);
    // O número de exibição fica guardado para a tela de ajustes.
    expect((await db.query("select numero_exibicao from privado.whatsapp_numeros")).rows[0]).toEqual({ numero_exibicao: "554130000000" });
  });

  it("sem loja padrão nem histórico, chega sem loja: só a gerência da rede vê, e quem assume leva para a loja do turno", async () => {
    await ligar();
    await aplicar([mensagem("Boa tarde", { wa_id: "5541999990002", usuario: "BR.0000ficticio2" })]);
    const c = await conversaDo("5541999990002");
    expect(c?.unidade_id).toBeNull();
    const dono = await naLoja(ids.dono, ids.lojaB);
    const gerenteB = await naLoja(ids.gerenteB, ids.lojaB);
    const ana = await naLoja(ids.vendedorA, ids.lojaA);
    expect((await caixa(dono, "sem_loja")).conversas.map((x) => x.id)).toEqual([c?.id]);
    expect((await caixa(gerenteB, "loja")).conversas).toEqual([]);
    expect((await caixa(ana)).conversas).toEqual([]);
    expect(await codigo(ana, "select public.atendimento_conversa($1)", [c?.id])).toBe("P0002");
    expect(await valor(dono, "select public.atendimento_atribuir($1, $2, null) as v", [c?.id, ids.dono])).toBe(true);
    expect(await conversaDo("5541999990002")).toMatchObject({ unidade_id: ids.lojaB, atendente_id: ids.dono });
  });
});

describe("a caixa de entrada por loja e por pessoa (ORA-WHATS-002)", () => {
  it("quem atende vê as sem dono e as suas; a gerência, a loja; outra loja e outra rede, nada; a atribuição e a transferência ficam na história", async () => {
    const dono = await ligar({ lojaPadrao: ids.lojaA });
    await aplicar([mensagem("Oi, tudo bem?", { wa_id: "5541999990003", usuario: "BR.0000ficticio3", nome: "Bia" })]);
    const c = (await conversaDo("5541999990003"))!;
    const ana = await naLoja(ids.vendedorA, ids.lojaA);
    const beto = await naLoja(ids.vendedorAB, ids.lojaA);
    const gerenteB = await naLoja(ids.gerenteB, ids.lojaB);
    const outraRede = await naLoja(ids.donoOutraOrg, ids.lojaOutraOrg);
    expect((await caixa(ana)).conversas.map((x) => [x.id, x.nome, x.telefone])).toEqual([[c.id, "Bia", "(41) •••••-0003"]]);
    expect((await caixa(ana)).contagens).toMatchObject({ sem_dono: 1, minhas: 0 });
    expect((await caixa(gerenteB)).conversas).toEqual([]);
    expect((await caixa(outraRede)).conversas).toEqual([]);
    expect(await codigo(outraRede, "select public.atendimento_conversa($1)", [c.id])).toBe("P0002");
    // A Ana assume: some da caixa do Beto (vendedor da mesma loja), fica na dela e na do Dono.
    expect(await valor(ana, "select public.atendimento_atribuir($1, $2, null) as v", [c.id, ids.vendedorA])).toBe(true);
    expect((await caixa(beto)).conversas).toEqual([]);
    expect(await codigo(beto, "select public.atendimento_conversa($1)", [c.id])).toBe("P0002");
    expect(await codigo(beto, "select public.atendimento_atribuir($1, $2, 'Quero esta')", [c.id, ids.vendedorAB])).toBe("P0002");
    expect((await caixa(ana, "minhas")).conversas.map((x) => x.id)).toEqual([c.id]);
    expect((await caixa(dono, "loja")).conversas.map((x) => x.id)).toEqual([c.id]);
    // Passar para outra pessoa é da gerência, com motivo, para quem atende na loja da conversa.
    expect(await codigo(ana, "select public.atendimento_atribuir($1, $2, 'Folga')", [c.id, ids.vendedorAB])).toBe("42501");
    expect(await tentar(dono, "select public.atendimento_atribuir($1, $2, null) as v", [c.id, ids.vendedorAB])).toMatchObject({ codigo: "22023" });
    expect(await tentar(dono, "select public.atendimento_atribuir($1, $2, 'Não atende aqui') as v", [c.id, ids.gerenteB])).toMatchObject({ codigo: "22023", mensagem: "A pessoa escolhida não atende nesta loja" });
    expect(await valor(dono, "select public.atendimento_atribuir($1, $2, 'Ana saiu de folga') as v", [c.id, ids.vendedorAB])).toBe(true);
    expect((await caixa(ana)).conversas).toEqual([]);
    // A transferência de loja (gerência, com motivo) devolve à fila da outra loja, sem dono.
    expect(await codigo(beto, "select public.atendimento_transferir($1, $2, 'Cliente mora perto da B')", [c.id, ids.lojaB])).toBe("42501");
    expect(await valor(dono, "select public.atendimento_transferir($1, $2, 'Cliente mora perto da B') as v", [c.id, ids.lojaB])).toBe(true);
    expect((await caixa(gerenteB, "loja")).conversas.map((x) => x.id)).toEqual([c.id]);
    expect(await eventos(c.id)).toEqual([
      { tipo: "aberta", de: null, para: "Loja A", detalhe: "O cliente escreveu" },
      { tipo: "assumida", de: null, para: "vendedor.a", detalhe: null },
      { tipo: "atribuida", de: "vendedor.a", para: "vendedor.ab", detalhe: "Ana saiu de folga" },
      { tipo: "transferida", de: "Loja A", para: "Loja B", detalhe: "Cliente mora perto da B" },
    ]);
    // A história é só de inserção e vai para a auditoria.
    await db.exec("savepoint historia");
    await expect(db.query("update privado.whatsapp_conversa_eventos set detalhe = 'x'")).rejects.toThrow("só aceita inserção");
    await db.exec("rollback to savepoint historia");
    expect((await db.query("select count(*)::int as n from public.auditoria where acao = 'whatsapp_conversa_eventos.criado'")).rows[0]).toEqual({ n: 4 });
  });
});

describe("responder e a fila de saída (ORA-WHATS-001)", () => {
  it("resposta livre só com a janela de 24 horas aberta; a mesma chave não duplica; o worker expede, e os avisos de entrega e leitura não voltam estado", async () => {
    await ligar({ lojaPadrao: ids.lojaA });
    await aplicar([mensagem("Vocês abrem sábado?", { wa_id: "5541999990004", usuario: "BR.0000ficticio4" })]);
    const c = (await conversaDo("5541999990004"))!;
    const ana = await naLoja(ids.vendedorA, ids.lojaA);
    const RESPONDER = "select public.atendimento_responder($1, $2, $3) as v";
    const id = await valor<number>(ana, RESPONDER, [c.id, "Abrimos sim, das 9h às 13h.", "form:resposta:0001"]);
    expect(await valor<number>(ana, RESPONDER, [c.id, "Abrimos sim, das 9h às 13h.", "form:resposta:0001"])).toBe(id);
    // Responder a conversa sem dono faz dela de quem respondeu; o SLA para.
    expect(await conversaDo("5541999990004")).toMatchObject({ atendente_id: ids.vendedorA });
    expect((await db.query("select aguardando_desde from privado.whatsapp_conversas where id = $1", [c.id])).rows[0]).toEqual({ aguardando_desde: null });
    expect(await tentar(ana, RESPONDER, [c.id, "   ", "form:resposta:0002"])).toMatchObject({ codigo: "22023" });
    // O worker pega a fila do número ligado, uma vez.
    const lote = await comoWorker<{ id: number; wa_id: string; tipo: string; texto: string }[]>("select public.whatsapp_worker_saidas($1, 10) as v", [NUMERO]);
    expect(lote).toEqual([expect.objectContaining({ id, wa_id: "5541999990004", usuario: "BR.0000ficticio4", tipo: "texto", texto: "Abrimos sim, das 9h às 13h." })]);
    expect(await comoWorker("select public.whatsapp_worker_saidas($1, 10) as v", [NUMERO])).toEqual([]);
    expect(await comoWorker("select public.whatsapp_worker_saidas('999999', 10) as v")).toEqual([]);
    expect(await comoWorker("select public.whatsapp_worker_saida_resultado($1, $2::jsonb) as v", [id, JSON.stringify({ situacao: "aceita", provedor_id: "wamid.SAIDA.1" })])).toBe("aceita");
    expect(await comoWorker("select public.whatsapp_worker_saida_resultado($1, $2::jsonb) as v", [id, JSON.stringify({ situacao: "falhou", erro: "x" })])).toBe("ignorado");
    const situacao = async () => (await db.query<{ situacao: string }>("select situacao from privado.whatsapp_mensagens where id = $1", [id])).rows[0]?.situacao;
    await aplicar([{ tipo: "situacao", numero: NUMERO, id: "wamid.SAIDA.1", situacao: "delivered", ocorrido_em: agoraEmSegundos() }]);
    expect(await situacao()).toBe("entregue");
    await aplicar([{ tipo: "situacao", numero: NUMERO, id: "wamid.SAIDA.1", situacao: "read", ocorrido_em: agoraEmSegundos() },
      { tipo: "situacao", numero: NUMERO, id: "wamid.SAIDA.1", situacao: "sent", ocorrido_em: agoraEmSegundos() }]);
    expect(await situacao()).toBe("lida");
    await aplicar([{ tipo: "situacao", numero: NUMERO, id: "wamid.SAIDA.1", situacao: "failed", erro: "131026 Message undeliverable" }]);
    expect(await situacao()).toBe("lida");
    // A janela fechou (o cliente escreveu há mais de 24 horas): só modelo.
    await db.query("update privado.whatsapp_conversas set ultima_entrada_em = now() - interval '25 hours' where id = $1", [c.id]);
    expect(await tentar(ana, RESPONDER, [c.id, "Ainda precisa?", "form:resposta:0003"])).toMatchObject({ codigo: "OR071" });
    // A chave de outra conversa é recusada.
    await aplicar([mensagem("Outro assunto", { wa_id: "5541999990005", usuario: "BR.0000ficticio5" })]);
    const outra = (await conversaDo("5541999990005"))!;
    expect(await codigo(ana, RESPONDER, [outra.id, "Oi", "form:resposta:0001"])).toBe("OR004");
  });

  it("envio que não terminou vira desconhecido; a falha volta à fila só até 5 tentativas; a janela que fecha antes do envio falha sem mandar", async () => {
    await ligar({ lojaPadrao: ids.lojaA });
    await aplicar([mensagem("Oi", { wa_id: "5541999990006", usuario: "BR.0000ficticio6" })]);
    const c = (await conversaDo("5541999990006"))!;
    const ana = await naLoja(ids.vendedorA, ids.lojaA);
    const a = await valor<number>(ana, "select public.atendimento_responder($1, 'Primeira', $2) as v", [c.id, chave("r")]);
    const b = await valor<number>(ana, "select public.atendimento_responder($1, 'Segunda', $2) as v", [c.id, chave("r")]);
    await comoWorker("select public.whatsapp_worker_saidas($1, 10) as v", [NUMERO]);
    await db.query("update privado.whatsapp_mensagens set enviando_desde = now() - interval '6 minutes' where id = $1", [a]);
    expect(await comoWorker("select public.whatsapp_worker_saida_resultado($1, $2::jsonb) as v", [b, JSON.stringify({ situacao: "na_fila", erro: "130429 limite de vazão" })])).toBe("na_fila");
    await db.query("update privado.whatsapp_mensagens set tentativas = 5 where id = $1", [b]);
    await db.query("update privado.whatsapp_conversas set ultima_entrada_em = now() - interval '25 hours' where id = $1", [c.id]);
    expect(await comoWorker("select public.whatsapp_worker_saidas($1, 10) as v", [NUMERO])).toEqual([]);
    expect((await db.query("select id, situacao, erro from privado.whatsapp_mensagens where id in ($1, $2) order by id", [a, b])).rows).toEqual([
      { id: a, situacao: "desconhecida", erro: "O envio não terminou: conferir com a Meta antes de mandar de novo" },
      { id: b, situacao: "falhou", erro: "A janela de 24 horas fechou antes do envio: nada foi enviado; use um modelo" },
    ]);
  });
});

describe("os modelos: utilidade, aprovado, finalidade, consentimento e limites (ORA-WHATS-006)", () => {
  it("o Dono escolhe a finalidade só de modelo de utilidade; o envio pede o cliente ligado, o consentimento da finalidade e respeita os limites", async () => {
    const cliente = await carla();
    const dono = await ligar({ lojaPadrao: ids.lojaA });
    const m = await modelos(dono);
    const ana = await naLoja(ids.vendedorA, ids.lojaA);
    const FINALIDADE = "select public.atendimento_modelo_finalidade($1, $2) as v";
    expect(await tentar(dono, FINALIDADE, [m.promocao, "pedido"])).toMatchObject({ codigo: "22023", mensagem: expect.stringContaining("Só modelo de utilidade") });
    expect(await tentar(dono, FINALIDADE, [m.pedido, "nota"])).toMatchObject({ codigo: "22023" });
    expect(await valor(dono, FINALIDADE, [m.nota, "nota"])).toBe(true);
    expect(await codigo(ana, FINALIDADE, [m.nota, null])).toBe("42501");
    // A Carla escreve: a conversa fica ligada a ela (um cliente só com o telefone).
    await aplicar([mensagem("Meu pedido chegou?", { wa_id: "5541987650001" })]);
    const c = (await conversaDo("5541987650001"))!;
    const ENVIAR = "select public.atendimento_enviar_modelo($1, $2, $3::jsonb, $4) as v";
    // Sem o consentimento dos avisos do serviço: recusado.
    expect(await tentar(ana, ENVIAR, [c.id, m.pedido, JSON.stringify(["Carla", "123"]), chave("m")])).toMatchObject({ codigo: "OR072" });
    await valor(ana, "select public.cliente_consentir($1, 'whatsapp', 'servico', true, 'whatsapp') as v", [cliente]);
    expect(await tentar(ana, ENVIAR, [c.id, m.pedido, JSON.stringify(["Carla"]), chave("m")])).toMatchObject({ codigo: "22023" });
    expect(await tentar(ana, ENVIAR, [c.id, m.promocao, "[]", chave("m")])).toMatchObject({ codigo: "OR074" });
    expect(await tentar(ana, ENVIAR, [c.id, m.pendente, "[]", chave("m")])).toMatchObject({ codigo: "OR074" });
    expect(await tentar(ana, ENVIAR, [c.id, m.nota, JSON.stringify(["Carla", "1"]), chave("m")])).toMatchObject({ codigo: "OR074" });
    const id = await valor<number>(ana, ENVIAR, [c.id, m.pedido, JSON.stringify(["Carla", " 123 "]), chave("m")]);
    expect((await db.query("select tipo, texto, parametros, situacao from privado.whatsapp_mensagens where id = $1", [id])).rows[0])
      .toEqual({ tipo: "modelo", texto: "Olá Carla, seu pedido 123 está pronto.", parametros: ["Carla", "123"], situacao: "na_fila" });
    // O pós-venda pede o consentimento do pós-venda (o do serviço não vale).
    expect(await tentar(ana, ENVIAR, [c.id, m.posVenda, JSON.stringify(["Carla"]), chave("m")])).toMatchObject({ codigo: "OR072" });
    await valor(ana, "select public.cliente_consentir($1, 'whatsapp', 'pos_venda', true, 'loja') as v", [cliente]);
    await valor<number>(ana, ENVIAR, [c.id, m.posVenda, JSON.stringify(["Carla"]), chave("m")]);
    // O limite: 2 modelos por cliente em 24 horas (nunca em massa).
    expect(await tentar(ana, ENVIAR, [c.id, m.pedido, JSON.stringify(["Carla", "124"]), chave("m")])).toMatchObject({ codigo: "OR073" });
    // O worker monta o modelo: nome, idioma, formato e os valores, na ordem.
    const lote = await comoWorker<{ tipo: string; modelo: { nome: string; formato: string; parametros: string[] }; valores: string[] }[]>(
      "select public.whatsapp_worker_saidas($1, 10) as v", [NUMERO]);
    expect(lote.map((x) => [x.tipo, x.modelo.nome, x.modelo.formato, x.modelo.parametros, x.valores])).toEqual([
      ["modelo", "pedido_pronto", "POSITIONAL", ["1", "2"], ["Carla", "123"]],
      ["modelo", "pos_venda_obrigado", "NAMED", ["nome"], ["Carla"]],
    ]);
  });

  it("o consentimento retirado depois do pedido derruba o envio no worker; o limite por pessoa por hora vale para a rede", async () => {
    const cliente = await carla(["servico"]);
    const dono = await ligar({ lojaPadrao: ids.lojaA });
    const m = await modelos(dono);
    await valor(dono, "select public.atendimento_ajustar($1::jsonb) as v", [JSON.stringify({ modelos_por_atendente_hora: 1 })]);
    await aplicar([mensagem("Oi", { wa_id: "5541987650001" })]);
    const c = (await conversaDo("5541987650001"))!;
    const ana = await naLoja(ids.vendedorA, ids.lojaA);
    const ENVIAR = "select public.atendimento_enviar_modelo($1, $2, $3::jsonb, $4) as v";
    const id = await valor<number>(ana, ENVIAR, [c.id, m.pedido, JSON.stringify(["Carla", "9"]), chave("m")]);
    expect(await tentar(ana, ENVIAR, [c.id, m.pedido, JSON.stringify(["Carla", "10"]), chave("m")])).toMatchObject({ codigo: "OR073", mensagem: expect.stringContaining("por hora") });
    await valor(ana, "select public.cliente_consentir($1, 'whatsapp', 'servico', false, 'whatsapp') as v", [cliente]);
    expect(await comoWorker("select public.whatsapp_worker_saidas($1, 10) as v", [NUMERO])).toEqual([]);
    expect((await db.query("select situacao, erro from privado.whatsapp_mensagens where id = $1", [id])).rows[0])
      .toEqual({ situacao: "falhou", erro: "Sem o consentimento do cliente na hora do envio: nada foi enviado" });
  });

  it("começar a conversa pelo cliente: só com o número ligado, no celular do cadastro e com o consentimento; sem isso, nada é criado", async () => {
    const cliente = await carla();
    const ana = await naLoja(ids.vendedorA, ids.lojaA);
    const INICIAR = "select public.atendimento_iniciar($1, $2, $3::jsonb, $4) as v";
    await comoWorker("select public.whatsapp_worker_ligar($1, $2) as v", [NUMERO, IMPRESSAO]);
    expect(await tentar(ana, INICIAR, [cliente, ids.organizacao, "[]", chave("i")])).toMatchObject({ codigo: "OR074" });
    const dono = await ligar();
    const m = await modelos(dono);
    expect(await tentar(ana, INICIAR, [cliente, m.pedido, JSON.stringify(["Carla", "77"]), chave("i")])).toMatchObject({ codigo: "OR072" });
    expect((await db.query("select count(*)::int as n from privado.whatsapp_conversas")).rows[0]).toEqual({ n: 0 });
    await valor(ana, "select public.cliente_consentir($1, 'whatsapp', 'servico', true, 'loja') as v", [cliente]);
    const k = chave("i");
    const conversa = await valor<string>(ana, INICIAR, [cliente, m.pedido, JSON.stringify(["Carla", "77"]), k]);
    expect(await valor<string>(ana, INICIAR, [cliente, m.pedido, JSON.stringify(["Carla", "77"]), k])).toBe(conversa);
    expect((await db.query(`select c.unidade_id, c.atendente_id, c.origem, k.wa_id, k.telefone, k.cliente_id from privado.whatsapp_conversas c
                            join privado.whatsapp_contatos k on k.id = c.contato_id where c.id = $1`, [conversa])).rows[0])
      .toEqual({ unidade_id: ids.lojaA, atendente_id: ids.vendedorA, origem: "loja", wa_id: "5541987650001", telefone: "41987650001", cliente_id: cliente });
    // Quando a cliente responde (wa_id antigo, sem o nono dígito), cai na mesma conversa.
    await aplicar([mensagem("Obrigada!", { wa_id: "554187650001", usuario: "BR.0000ficticio9" })]);
    expect((await db.query("select count(*)::int as n from privado.whatsapp_conversas")).rows[0]).toEqual({ n: 1 });
    // Outra rede não começa conversa com cliente daqui.
    const outraRede = await naLoja(ids.donoOutraOrg, ids.lojaOutraOrg);
    expect(await codigo(outraRede, INICIAR, [cliente, m.pedido, "[]", chave("i")])).toBe("P0002");
  });
});

describe("etiquetas, respostas rápidas, SLA, repasse para humano e encerramento (ORA-WHATS-005)", () => {
  it("a gerência cria etiquetas e respostas; quem atende usa; o pedido de pessoa sobe na fila; o SLA atrasado aparece; encerrar e o cliente voltar abre outra", async () => {
    const dono = await ligar({ lojaPadrao: ids.lojaA });
    const ana = await naLoja(ids.vendedorA, ids.lojaA);
    const gerenteB = await naLoja(ids.gerenteB, ids.lojaB);
    const ETIQUETA = "select public.atendimento_etiqueta_salvar($1, $2, $3, $4) as v";
    expect(await codigo(ana, ETIQUETA, [null, "Troca", "azul", true])).toBe("42501");
    const troca = await valor<string>(gerenteB, ETIQUETA, [null, "Troca", "azul", true]);
    expect(await tentar(dono, ETIQUETA, [null, "troca", "verde", true])).toMatchObject({ codigo: "22023", mensagem: "Já existe uma etiqueta com este nome" });
    const RESPOSTA = "select public.atendimento_resposta_salvar($1, $2, $3, $4, $5) as v";
    expect(await codigo(ana, RESPOSTA, [null, "horario", "Das 9h às 18h.", false, true])).toBe("42501");
    expect(await codigo(gerenteB, RESPOSTA, [null, "horario", "Das 9h às 18h.", true, true])).toBe("42501");
    await valor(dono, RESPOSTA, [null, "horario", "Abrimos das 9h às 18h.", true, true]);
    await valor(dono, RESPOSTA, [null, "pix", "A chave Pix da loja A é a do CNPJ.", false, true]);
    await valor(gerenteB, RESPOSTA, [null, "pix", "A chave Pix da loja B é a do CNPJ.", false, true]);
    // O cliente pede uma pessoa (sem acento e com maiúsculas, palavra inteira): a conversa sobe e sai do automático.
    await aplicar([mensagem("Bom dia", { wa_id: "5541999990007", usuario: "BR.0000ficticio7" })]);
    const c = (await conversaDo("5541999990007"))!;
    await db.query("update privado.whatsapp_conversas set modo = 'automatico' where id = $1", [c.id]);
    await aplicar([mensagem("Quero falar com um ATENDENTE por favor", { wa_id: "5541999990007", usuario: "BR.0000ficticio7" })]);
    expect(await conversaDo("5541999990007")).toMatchObject({ modo: "humano", pede_humano: true });
    await aplicar([mensagem("Oi", { wa_id: "5541999990008", usuario: "BR.0000ficticio8" })]);
    await db.query("update privado.whatsapp_conversas c set aguardando_desde = now() - interval '20 minutes' from privado.whatsapp_contatos k where k.id = c.contato_id and k.wa_id = '5541999990008'");
    const lista = await caixa(ana);
    expect(lista.conversas.map((x) => [x.id === c.id, x.pede_humano, x.atrasada])).toEqual([[true, true, false], [false, false, true]]);
    expect(lista.contagens).toMatchObject({ sem_dono: 2, atrasadas: 1, pedem_humano: 1 });
    // A conversa traz as respostas da loja e da rede, as etiquetas e o que a pessoa pode fazer.
    const detalhe = await valor<{ respostas: { atalho: string; texto: string }[]; etiquetas: { nome: string; posta: boolean }[]; atendentes: unknown[]; gerencia: boolean; janela_aberta_ate: string | null }>(
      ana, "select public.atendimento_conversa($1) as v", [c.id]);
    expect(detalhe.respostas).toEqual([{ atalho: "horario", texto: "Abrimos das 9h às 18h." }, { atalho: "pix", texto: "A chave Pix da loja A é a do CNPJ." }]);
    expect(detalhe.etiquetas).toEqual([{ id: troca, nome: "Troca", cor: "azul", posta: false }]);
    expect(detalhe).toMatchObject({ gerencia: false, atendentes: [] });
    expect(detalhe.janela_aberta_ate).not.toBeNull();
    // Etiquetar (quem vê a conversa); a história registra.
    expect(await valor(ana, "select public.atendimento_etiquetar($1, $2, true) as v", [c.id, troca])).toBe(true);
    expect(await valor(ana, "select public.atendimento_etiquetar($1, $2, true) as v", [c.id, troca])).toBe(false);
    // Encerrar é de quem está com a conversa ou da gerência.
    expect(await codigo(ana, "select public.atendimento_encerrar($1)", [c.id])).toBe("42501");
    await valor(ana, "select public.atendimento_atribuir($1, $2, null) as v", [c.id, ids.vendedorA]);
    expect(await valor(ana, "select public.atendimento_encerrar($1) as v", [c.id])).toBe(true);
    expect((await eventos(c.id)).map((e) => e.tipo)).toEqual(["aberta", "repasse_humano", "etiqueta_posta", "assumida", "encerrada"]);
    // O cliente volta: abre outra conversa, na mesma loja (a da última conversa); a anterior aparece no histórico.
    await aplicar([mensagem("Esqueci uma coisa", { wa_id: "5541999990007", usuario: "BR.0000ficticio7" })]);
    const nova = (await conversaDo("5541999990007"))!;
    expect(nova.id).not.toBe(c.id);
    expect(nova).toMatchObject({ unidade_id: ids.lojaA, situacao: "aberta", pede_humano: false });
    const comHistorico = await valor<{ anteriores: { id: string; pode_abrir: boolean; mensagens: number }[] }>(ana, "select public.atendimento_conversa($1) as v", [nova.id]);
    expect(comHistorico.anteriores).toEqual([expect.objectContaining({ id: c.id, pode_abrir: true, mensagens: 2 })]);
  });
});

describe("o histórico do cliente e a retenção (ORA-WHATS-004)", () => {
  it("as conversas do cliente por filtro, com os modelos que servem; a limpeza apaga avisos velhos e, com a retenção escolhida, as mensagens antigas", async () => {
    const cliente = await carla(["servico"]);
    const dono = await ligar({ lojaPadrao: ids.lojaA });
    await modelos(dono);
    await aplicar([mensagem("Oi", { wa_id: "5541987650001" })]);
    const c = (await conversaDo("5541987650001"))!;
    const historico = await caixa(dono, "cliente", cliente);
    expect(historico.conversas.map((x) => x.id)).toEqual([c.id]);
    expect(historico.cliente).toMatchObject({ id: cliente, nome: "Carla Cliente", servico: true, pos_venda: false });
    expect(historico.modelos.map((x) => (x as { nome: string }).nome).sort()).toEqual(["pedido_pronto", "pos_venda_obrigado"]);
    expect(await codigo(dono, "select public.atendimento_caixa('cliente', null)")).toBe("22023");
    // Sem retenção escolhida, nada de mensagem é apagado; os avisos lidos há mais de 30 dias, sim.
    await valor(dono, "select public.atendimento_encerrar($1) as v", [c.id]);
    await db.query("update privado.whatsapp_conversas set encerrada_em = now() - interval '200 days' where id = $1", [c.id]);
    await db.query("update privado.whatsapp_avisos set recebido_em = now() - interval '31 days'");
    expect(await comoWorker("select public.whatsapp_worker_limpar() as v")).toEqual({ avisos: 1, mensagens: 0 });
    expect(await tentar(dono, "select public.atendimento_ajustar($1::jsonb) as v", [JSON.stringify({ retencao_dias: 30 })])).toMatchObject({ codigo: "22023" });
    await valor(dono, "select public.atendimento_ajustar($1::jsonb) as v", [JSON.stringify({ retencao_dias: 180 })]);
    expect(await comoWorker("select public.whatsapp_worker_limpar() as v")).toEqual({ avisos: 0, mensagens: 1 });
    expect((await eventos(c.id)).map((e) => e.tipo)).toEqual(["aberta", "encerrada"]);
  });

  it("os ajustes: a gerência lê; só o Dono muda e liga o número; desligar o número para a entrada e a saída", async () => {
    const gerenteB = await naLoja(ids.gerenteB, ids.lojaB);
    const ana = await naLoja(ids.vendedorA, ids.lojaA);
    expect(await codigo(ana, "select public.atendimento_ajustes()")).toBe("42501");
    expect(await codigo(gerenteB, "select public.atendimento_ajustar('{\"sla_minutos\": 5}'::jsonb)")).toBe("42501");
    await comoWorker("select public.whatsapp_worker_ligar($1, $2) as v", [NUMERO, IMPRESSAO]);
    const leitura = await valor<{ rede: boolean; numero: unknown; numeros_livres: unknown[]; ajustes: Record<string, unknown> }>(gerenteB, "select public.atendimento_ajustes() as v");
    expect(leitura).toMatchObject({ rede: false, numero: null, numeros_livres: [], ajustes: { sla_minutos: 15, modelos_por_cliente_dia: 2, modelos_por_atendente_hora: 30, retencao_dias: null } });
    const dono = await ligar();
    expect(await valor<{ numero: { phone_number_id: string } }>(dono, "select public.atendimento_ajustes() as v")).toMatchObject({ numero: { phone_number_id: NUMERO } });
    expect(await tentar(dono, "select public.atendimento_ajustar($1::jsonb) as v", [JSON.stringify({ palavras_humano: ["ok", "x y"] })])).toMatchObject({ codigo: "22023" });
    await valor(dono, "select public.atendimento_ajustar($1::jsonb) as v", [JSON.stringify({ sla_minutos: 30, palavras_humano: ["Atendente", "Gerente"] })]);
    expect(await valor<{ ajustes: Record<string, unknown> }>(dono, "select public.atendimento_ajustes() as v")).toMatchObject({ ajustes: { sla_minutos: 30, palavras_humano: ["atendente", "gerente"] } });
    // Desligado, o número não recebe nem expede nada.
    await valor(dono, "select public.atendimento_ajustar('{\"numero\": null}'::jsonb) as v");
    expect(await aplicar([mensagem("Oi")])).toMatchObject({ mensagens: 0, sem_rede: 1 });
    expect(await comoWorker("select public.whatsapp_worker_saidas($1, 10) as v", [NUMERO])).toEqual([]);
    // Outra rede não liga o número que já é desta (nem vê o que é daqui).
    await valor(dono, "select public.atendimento_ajustar($1::jsonb) as v", [JSON.stringify({ numero: NUMERO })]);
    const outraRede = await naLoja(ids.donoOutraOrg, ids.lojaOutraOrg);
    expect(await codigo(outraRede, "select public.atendimento_ajustar($1::jsonb)", [JSON.stringify({ numero: NUMERO })])).toBe("22023");
    expect(await valor<{ numero: unknown; numeros_livres: unknown[] }>(outraRede, "select public.atendimento_ajustes() as v")).toMatchObject({ numero: null, numeros_livres: [] });
  });
});

it("visão consolidada do dono em outra loja, sem liberar atribuição ou dados entre redes", async () => {
  await ligar({ lojaPadrao: ids.lojaA });
  await aplicar([mensagem("Pedido da loja A", { wa_id: "5541999990003", usuario: "BR.0000ficticio3", nome: "Bia" })]);
  const c = (await conversaDo("5541999990003"))!;
  const dono = await naLoja(ids.dono,ids.lojaB);
  const fora = await naLoja(ids.donoOutraOrg,ids.lojaOutraOrg);
  const sql = "select public.atendimento_rede(0,$1) as v";
  expect(await valor(dono,sql,[null])).toMatchObject([{id:c.id,turno:false, mensagens:[{ texto:"Pedido da loja A" }]}]);
  expect(await valor(dono,sql,[c.id])).toMatchObject([{id:c.id,loja:"Loja A"}]);
  expect(await codigo(dono,"select public.atendimento_conversa($1)",[c.id])).toBe("P0002");
  expect(await valor(fora,sql,[null])).toEqual([]);
  expect(await codigo(fora,sql,[c.id])).toBe("P0002");
  const enviar="select public.atendimento_responder_rede($1,$2,$3,$4) as v";
  const args=[ids.lojaA,c.id,"Posso ajudar?","form:resposta-rede"];
  expect(await codigo(fora,enviar,args)).toBe("42501");
  expect(await codigo(dono,enviar,[ids.lojaB,...args.slice(1)])).toBe("P0002");
  for(const u of [ids.gerenteB,ids.vendedorAB]) expect(await codigo(await naLoja(u,ids.lojaB),enviar,args)).toBe("42501");
  const enviado=await valor(dono,enviar,args);
  expect(await valor(dono,enviar,args)).toBe(enviado);
  expect(await codigo(dono,enviar,[ids.lojaA,c.id,"Texto diferente",args[3]])).toBe("OR004");
  expect(await valor(dono,"select public.unidade_atual() as v")).toBe(ids.lojaB);
  expect(await valor(dono,sql,[c.id])).toMatchObject([{unidade_resposta:ids.lojaA,turno:false,janela:true}]);
  await db.query("update privado.whatsapp_conversas set ultima_entrada_em=now()-interval '25 hours' where id=$1",[c.id]);
  expect(await codigo(dono,enviar,[ids.lojaA,c.id,"Oi","form:outra-resposta"])).toBe("OR071");
  expect(await codigo(dono,"select public.atendimento_rede(-1)")).toBe("22023");
  for(const u of [ids.gerenteB,ids.vendedorAB]) expect(await codigo(await naLoja(u,ids.lojaB),sql,[null])).toBe("42501");
});

it.each(["valida","encerrada","revogada","expirada"])("aviso da encomenda com reserva %s", async (caso) => {
  await montarCatalogo(db);
  const dono=await ligar({lojaPadrao:ids.lojaB});
  const vendedor=await naLoja(ids.vendedorAB,ids.lojaB);
  const cliente=await carla(["servico"]);
  const modelo={nome:"encomenda_disponivel",idioma:"pt_BR",id:"9876",categoria:"UTILITY",situacao:"APPROVED",formato:"NAMED",
    corpo:"Olá {{cliente}}, {{produto}} na loja {{loja}} até {{validade}}.",parametros:["cliente","produto","loja","validade"],cabecalho:"nenhum",extras_com_variavel:false};
  await comoWorker("select public.whatsapp_worker_modelos($1, $2::jsonb) as v",[NUMERO,JSON.stringify([modelo])]);
  await valor(dono,"select public.atendimento_modelo_finalidade($1,'pedido') as v",[(await db.query<{id:string}>("select id from privado.whatsapp_modelos where nome='encomenda_disponivel'")).rows[0]?.id]);
  const id=await valor(vendedor,"select public.encomenda_registrar($1,'CHI-0001',gen_random_uuid()) as v",[cliente]);
  await db.query("select privado.registrar_item_serializado($1,$2,null,null,$3,'entrada_importacao','teste:reposicao')",[ids.lojaB,cat.chip,comDigitoLuhn("895510000000000002")]);
  const reservar="select public.encomenda_reservar($1) as v";
  await db.exec("set constraints all immediate");
  expect((await db.query("select situacao from privado.whatsapp_mensagens where chave=$1",["encomenda:"+id])).rows).toEqual([{situacao:"na_fila"}]);
  expect(await valor(vendedor,reservar,[id])).toBe("registrada");
  if(caso==="encerrada")await valor(vendedor,"select public.encomenda_encerrar($1) as v",[id]);
  if(caso==="revogada")await valor(vendedor,"select public.cliente_consentir($1,'whatsapp','servico',false,'loja') as v",[cliente]);
  if(caso==="expirada")await db.query("update public.estoque_reservas set expira_em=now()-interval '1 min',criado_em=now()-interval '25 hours' where id=(select reserva_id from privado.encomendas where id=$1)",[id]);
  const lote=await comoWorker("select public.whatsapp_worker_saidas($1,10) as v",[NUMERO]);
  expect(lote).toHaveLength(caso==="valida"?1:0);
});
