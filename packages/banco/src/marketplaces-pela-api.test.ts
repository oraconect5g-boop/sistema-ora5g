// Lote MKTPL-b (03/12/2026; ORA-MKTPL-001, 002, 005 e 007; migration 20261203204217_marketplaces_pela_api; ADR-028): os
// marketplaces pela API. A conexão da conta (o state pela impressão, o código até o worker trocar, os tokens só cifrados),
// a fila dos avisos com o token da fila, o anúncio com a reserva ANTES de publicar (o mesmo IMEI nunca em dois lugares),
// o pedido do canal com os eventos uma vez só e o efeito no estoque reservado. Dados FICTÍCIOS; nada fala com canal
// nenhum; cada teste numa transação desfeita.
import { createHash } from "node:crypto";

import type { PGlite } from "@electric-sql/pglite";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { comoUsuario, criarBanco, type Sessao } from "./banco-de-teste";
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
  const s = { usuario, sessao: `4e000000-0000-4000-8000-${String(++sessoes).padStart(12, "0")}` };
  await comoUsuario(db, s, () => db.query("select public.selecionar_unidade($1)", [unidade]));
  return s;
}
const valor = <T>(s: Sessao, sql: string, params: unknown[] = []) =>
  comoUsuario(db, s, async () => (await db.query<{ v: T }>(sql, params)).rows[0]?.v as T, { criarSessao: false });
const recusa = (s: Sessao | null, sql: string, params: unknown[] = []) =>
  comoUsuario(db, s, () => erroDe(() => db.query(sql, params)), { criarSessao: false });
const servico = async <T>(sql: string, params: unknown[] = []) => {
  await db.exec("set role service_role");
  try { return (await db.query<{ v: T }>(sql, params)).rows[0]?.v as T; } finally { await db.exec("reset role"); }
};
const divergencias = async () => (await db.query<{ regra: string }>("select regra from privado.divergencias_estoque()")).rows;
const sha256 = (texto: string) => createHash("sha256").update(texto, "utf8").digest("hex");
// Um texto no formato da cifra do worker (v1.<iv>.<etiqueta>.<cifrado>): o banco só guarda, nunca decifra.
const cifrado = (n: number) => `v1.${"A".repeat(15)}${n % 10}.${"B".repeat(22)}.${"C".repeat(20 + n)}`;

const ESTADO = "estado-ficticio-do-teste-0000000001";
const VERIFICADOR = "verificador-ficticio-do-pkce-".padEnd(64, "x");

/** O dono conecta a conta do Mercado Livre (a conta 900001 do canal, fictícia), de ponta a ponta sem o canal. */
async function conectar(dono: Sessao, canal = "mercado_livre", conta = "900001", estado = ESTADO) {
  await valor(dono, "select public.marketplace_autorizacao_iniciar($1, $2, $3) as v", [canal, sha256(estado), canal === "mercado_livre" ? VERIFICADOR : null]);
  await valor(dono, "select public.marketplace_autorizacao_receber($1, $2, 'TG-codigo-ficticio-1') as v", [canal, estado]);
  const [pedido] = await servico<{ id: string; codigo: string; verificador: string | null }[]>("select public.marketplace_worker_autorizacoes($1) as v", [canal]);
  const r = await servico<{ situacao: string; contas?: string[] }>("select public.marketplace_worker_autorizacao_concluir($1, $2::jsonb, null) as v", [pedido?.id,
    JSON.stringify([{ conta_externa: conta, nome: "Loja de teste", cifra_da_loja: null, acesso_cifrado: cifrado(1), renovacao_cifrado: cifrado(2),
      acesso_vence_em: new Date(Date.now() + 6 * 3600_000).toISOString(), renovacao_vence_em: null }])]);
  return { pedido, conta: r.contas?.[0] ?? "", r };
}

describe("a conexão da conta do marketplace (MKTPL-b)", () => {
  it("o dono inicia e volta com o state; o worker troca o código; o painel mostra a conta sem token nenhum", async () => {
    const dono = await naLoja(ids.dono, ids.lojaA);
    const { pedido, r } = await conectar(dono);
    expect(pedido).toEqual({ id: expect.any(String), codigo: "TG-codigo-ficticio-1", verificador: VERIFICADOR });
    expect(r.situacao).toBe("trocada");
    // O código e o verificador saem depois da troca; a conta fica com os tokens cifrados.
    const guardado = (await db.query<{ codigo: string | null; verificador: string | null; situacao: string }>(
      "select codigo, verificador, situacao from privado.marketplace_autorizacoes where id = $1", [pedido?.id])).rows[0];
    expect(guardado).toEqual({ codigo: null, verificador: null, situacao: "trocada" });
    const painel = await valor<{ contas: Record<string, unknown>[] }>(dono, "select public.marketplace_contas_painel() as v");
    expect(painel.contas).toHaveLength(1);
    expect(painel.contas[0]).toMatchObject({ canal: "mercado_livre", conta_externa: "900001", nome: "Loja de teste", situacao: "conectada" });
    expect(JSON.stringify(painel)).not.toMatch(/v1\.|acesso_cifrado|renovacao_cifrado|TG-codigo/);
    // A volta repetida (a página recarregada) não muda nada; o state errado não acha pedido.
    expect(await valor<{ repetido: boolean }>(dono, "select public.marketplace_autorizacao_receber('mercado_livre', $1, 'TG-outro') as v", [ESTADO]))
      .toMatchObject({ repetido: true, situacao: "trocada" });
    expect(await recusa(dono, "select public.marketplace_autorizacao_receber('mercado_livre', 'estado-que-nao-existe-000000', 'TG-x')")).toBe("P0002");
    // O Mercado Livre pede o state; sem ele, recusa.
    expect(await recusa(dono, "select public.marketplace_autorizacao_receber('mercado_livre', null, 'TG-x')")).toBe("22023");
  });

  it("só o dono conecta; a Shopee espera o contrato; a conta de outra rede não muda de rede", async () => {
    const vendedor = await naLoja(ids.vendedorA, ids.lojaA);
    expect(await recusa(vendedor, "select public.marketplace_autorizacao_iniciar('mercado_livre', $1, null)", [sha256("x")])).toBe("42501");
    expect(await recusa(vendedor, "select public.marketplace_contas_painel()")).toBe("42501");
    expect(await recusa(null, "select public.marketplace_contas_painel()")).toBe("42501");
    const dono = await naLoja(ids.dono, ids.lojaA);
    expect(await recusa(dono, "select public.marketplace_autorizacao_iniciar('shopee', $1, null)", [sha256("x")])).toBe("22023");
    await conectar(dono);
    // O dono da outra rede tenta conectar a mesma conta do canal: a troca falha, a conta segue na rede A.
    const outro = await naLoja(ids.donoOutraOrg, ids.lojaOutraOrg);
    const { r, pedido } = await conectar(outro, "mercado_livre", "900001", "estado-ficticio-da-outra-rede-0001");
    expect(r.situacao).toBe("falhou");
    expect((await db.query("select codigo is null as codigo_limpo, verificador is null as verificador_limpo from privado.marketplace_autorizacoes where id=$1", [pedido?.id])).rows[0])
      .toEqual({codigo_limpo:true,verificador_limpo:true});
    expect((await db.query<{ organizacao_id: string }>("select organizacao_id from privado.marketplace_contas where conta_externa = '900001'")).rows)
      .toEqual([{ organizacao_id: ids.organizacao }]);
  });

  it("Dono reconecta em outra loja da mesma rede sem trocar conta ou checkpoint; outra rede não vê o vínculo", async () => {
    const donoA = await naLoja(ids.dono, ids.lojaA);
    const primeiro = await conectar(donoA);
    await db.query("update privado.marketplace_contas set consultado_ate = now() where id = $1", [primeiro.conta]);
    const antes = (await db.query("select id,organizacao_id,consultado_ate from privado.marketplace_contas where id=$1", [primeiro.conta])).rows;
    const donoB = await naLoja(ids.dono, ids.lojaB);
    const segundo = await conectar(donoB, "mercado_livre", "900001", "estado-da-loja-b-ficticio-0001");
    expect(segundo.r.situacao).toBe("trocada");
    expect(segundo.conta).toBe(primeiro.conta);
    expect((await db.query("select id,organizacao_id,consultado_ate from privado.marketplace_contas where id=$1", [primeiro.conta])).rows).toEqual(antes);
    expect((await db.query("select organizacao_id from public.auditoria where acao='marketplace_contas.conectada' and alvo_id=$1 order by id", [primeiro.conta])).rows)
      .toEqual([{ organizacao_id: ids.organizacao }, { organizacao_id: ids.organizacao }]);
    const outro = await naLoja(ids.donoOutraOrg, ids.lojaOutraOrg);
    const falhou = await conectar(outro, "mercado_livre", "900001", "estado-ficticio-da-rede-b-0002");
    expect(falhou.r).toEqual({ situacao: "falhou", repetido: false });
    expect((await valor<{ contas: unknown[] }>(outro, "select public.marketplace_contas_painel() as v")).contas).toEqual([]);
    expect((await db.query("select organizacao_id from public.auditoria where acao='marketplace_contas.conectada' and alvo_id=$1 order by id", [primeiro.conta])).rows)
      .toEqual([{ organizacao_id: ids.organizacao }, { organizacao_id: ids.organizacao }]);
  });

  it("o TikTok Shop volta sem state: vale o pedido aberto desta pessoa; o vencido não troca", async () => {
    const dono = await naLoja(ids.dono, ids.lojaA);
    await valor(dono, "select public.marketplace_autorizacao_iniciar('tiktok_shop', $1, null) as v", [sha256("estado-tiktok-0000000001")]);
    expect(await valor<{ situacao: string }>(dono, "select public.marketplace_autorizacao_receber('tiktok_shop', null, 'codigo-tiktok-ficticio') as v"))
      .toMatchObject({ situacao: "recebida" });
    await valor(dono, "select public.marketplace_autorizacao_iniciar('tiktok_shop', $1, null) as v", [sha256("estado-tiktok-0000000002")]);
    await db.query("update privado.marketplace_autorizacoes set expira_em = now() - interval '1 minute' where situacao = 'aguardando'");
    expect(await valor<{ situacao: string }>(dono, "select public.marketplace_autorizacao_receber('tiktok_shop', 'estado-tiktok-0000000002', 'codigo-2') as v"))
      .toMatchObject({ situacao: "expirada" });
  });
});

describe("a fila dos avisos (MKTPL-b)", () => {
  it("sem a impressão registrada pelo worker, ninguém põe aviso; com o token certo, entra uma vez e volta depois de lido", async () => {
    const token = "token-ficticio-da-fila-do-mercado-livre-00000";
    const aviso = JSON.stringify({ chave: "orders_v2:/orders/2000001", conta: "900001", recurso: "/orders/2000001", topico: "orders_v2" });
    const RECEBER = "select public.marketplace_aviso_receber('mercado_livre', $1, $2::jsonb)";
    expect(await recusa(null, RECEBER, [token, aviso])).toBe("42501");
    await servico("select public.marketplace_worker_ligar_fila('mercado_livre', $1) as v", [sha256(token)]);
    expect(await recusa(null, RECEBER, ["outro-token", aviso])).toBe("42501");
    expect(await recusa(null, "select public.marketplace_aviso_receber('tiktok_shop', $1, $2::jsonb)", [token, aviso])).toBe("42501");
    const receber = () => comoUsuario(db, null, async () => (await db.query<{ v: string }>(`${RECEBER} as v`, [token, aviso])).rows[0]?.v);
    expect(await receber()).toBe("na_fila");
    expect(await receber()).toBe("repetido");
    const [pendente] = await servico<{ id: string; conta_id: string | null }[]>("select public.marketplace_worker_avisos('mercado_livre', 10) as v");
    expect(pendente).toMatchObject({ recurso: "/orders/2000001", topico: "orders_v2", conta_id: null });
    expect(await servico("select public.marketplace_worker_aviso_concluir($1, 'processado', null) as v", [pendente?.id])).toBe("processado");
    // O mesmo pedido avisado de novo: volta para a fila (é "leia de novo"), sem linha nova.
    expect(await receber()).toBe("na_fila");
    expect((await db.query("select 1 from privado.marketplace_avisos")).rows).toHaveLength(1);
    // O visitante logado (sem ser o site) não executa a fila.
    const vendedor = await naLoja(ids.vendedorA, ids.lojaA);
    expect(await recusa(vendedor, RECEBER, [token, aviso])).toBe("42501");
    expect(await recusa(null, "select public.marketplace_worker_avisos('mercado_livre', 10)")).toBe("42501");
  });

  it("na 10ª tentativa sem sucesso, o aviso falha e sai da fila", async () => {
    await db.query("insert into privado.marketplace_avisos (canal, chave, conta_externa, recurso, topico) values ('mercado_livre', 'k1', '900001', '/orders/1', 'orders_v2')");
    const id = (await db.query<{ id: string }>("select id from privado.marketplace_avisos")).rows[0]?.id;
    for (let n = 1; n < 10; n++) expect(await servico("select public.marketplace_worker_aviso_concluir($1, 'pendente', 'mercado_livre_indisponivel') as v", [id])).toBe("pendente");
    expect(await servico("select public.marketplace_worker_aviso_concluir($1, 'pendente', 'mercado_livre_indisponivel') as v", [id])).toBe("falhou");
  });
});

describe("o anúncio com a reserva antes de publicar e o pedido do canal (MKTPL-b)", () => {
  const SALVAR = "select public.marketplace_anuncio_salvar($1, $2, $3, $4, $5, $6, $7) as v";
  const situacaoDoItem = async (item: string) => (await db.query<{ situacao: string }>("select situacao from public.itens_serializados where id = $1", [item])).rows[0]?.situacao;
  const reservado = async (variante: string, loja = ids.lojaA) =>
    (await db.query<{ reservado: number }>("select reservado from public.estoque_saldos where variante_id = $1 and unidade_id = $2", [variante, loja])).rows[0]?.reservado;
  const pedidoPago = (anuncio: string, quantidade: number, efeito = "pago", id = "2000001") => JSON.stringify({
    id_externo: id, data: "2026-12-03", situacao: efeito === "pago" ? "paid" : "cancelled", bruto: 149_900 * quantidade, tarifas: 17_988 * quantidade, efeito,
    eventos: [{ evento: `situacao:${efeito === "pago" ? "paid" : "cancelled"}` }],
    itens: [{ numero: 1, codigo: anuncio, titulo: "Galaxy A15", quantidade, valor: 149_900 * quantidade, anuncio }],
  });

  it("reserva os IMEIs antes de publicar: o PDV não vende o que está no anúncio; baixar a quantidade solta só depois de o canal baixar", async () => {
    const dono = await naLoja(ids.dono, ids.lojaA);
    const { conta } = await conectar(dono);
    const salvo = await valor<{ anuncio: string; no_anuncio: number }>(dono, SALVAR, [conta, "apa-0001", ids.lojaA, "MLB1000000001", null, 159_900, 2]);
    expect(salvo.no_anuncio).toBe(2);
    expect(await situacaoDoItem(itens.a1)).toBe("reservado");
    expect(await situacaoDoItem(itens.a2)).toBe("reservado");
    expect(await reservado(cat.aparelho)).toBe(2);
    expect(await divergencias()).toEqual([]);
    // O vendedor da loja tenta reservar o IMEI do anúncio no PDV: recusado.
    const vendedor = await naLoja(ids.vendedorA, ids.lojaA);
    expect(await recusa(vendedor, "select public.reservar_estoque($1, 1, $2, 'pdv:imei-do-anuncio', 'pdv', 15)", [cat.aparelho, itens.a1])).toBe("OR002");
    // Pedir mais do que a loja tem recusa tudo.
    expect(await recusa(dono, SALVAR, [conta, "ACE-0001", ids.lojaA, "MLB1000000002", null, 7_900, 11])).toBe("OR001");
    expect(await reservado(cat.capa)).toBe(0);
    // O worker manda a quantidade ao canal; o resultado na mesma versão deixa o anúncio sincronizado.
    const [aMandar] = await servico<{ id: string; quantidade: number; preco_centavos: number; versao: string; sku: string }[]>(
      "select public.marketplace_worker_anuncios('mercado_livre', 10) as v");
    expect(aMandar).toMatchObject({ id: salvo.anuncio, quantidade: 2, preco_centavos: 159_900, sku: "APA-0001", id_externo: "MLB1000000001" });
    const RESULTADO = "select public.marketplace_worker_anuncio_resultado($1, $2::jsonb) as v";
    expect(await servico(RESULTADO, [salvo.anuncio, JSON.stringify({ tipo: "sincronizado", versao: aMandar?.versao, quantidade: 2, preco_centavos: 159_900 })]))
      .toBe("sincronizado");
    expect(await servico<unknown[]>("select public.marketplace_worker_anuncios('mercado_livre', 10) as v")).toEqual([]);
    // O dono baixa para 1: nada é solto antes de o canal baixar.
    await valor(dono, SALVAR, [conta, "APA-0001", ids.lojaA, "MLB1000000001", null, 159_900, 1]);
    expect(await reservado(cat.aparelho)).toBe(2);
    const [baixar] = await servico<{ quantidade: number; versao: string }[]>("select public.marketplace_worker_anuncios('mercado_livre', 10) as v");
    expect(baixar?.quantidade).toBe(1);
    // O resultado de uma versão velha não solta nada.
    expect(await servico(RESULTADO, [salvo.anuncio, JSON.stringify({ tipo: "sincronizado", versao: aMandar?.versao, quantidade: 1, preco_centavos: 159_900 })]))
      .toBe("a_sincronizar");
    expect(await reservado(cat.aparelho)).toBe(2);
    expect(await servico(RESULTADO, [salvo.anuncio, JSON.stringify({ tipo: "sincronizado", versao: baixar?.versao, quantidade: 1, preco_centavos: 159_900 })]))
      .toBe("sincronizado");
    expect(await reservado(cat.aparelho)).toBe(1);
    expect([await situacaoDoItem(itens.a1), await situacaoDoItem(itens.a2)].sort()).toEqual(["disponivel", "reservado"]);
    expect(await divergencias()).toEqual([]);
  });

  it("o pedido pago prende a unidade uma vez só; o cancelado devolve ao anúncio; os eventos não se repetem", async () => {
    const dono = await naLoja(ids.dono, ids.lojaA);
    const { conta } = await conectar(dono);
    const { anuncio } = await valor<{ anuncio: string }>(dono, SALVAR, [conta, "APA-0001", ids.lojaA, "MLB1000000001", null, 149_900, 2]);
    const GRAVAR = "select public.marketplace_worker_pedido_gravar($1, $2::jsonb) as v";
    const primeiro = await servico<{ pedido: string; novo: boolean; eventos_novos: number; unidades_ligadas: number }>(GRAVAR, [conta, pedidoPago("MLB1000000001", 1)]);
    expect(primeiro).toMatchObject({ novo: true, eventos_novos: 1, unidades_ligadas: 1, faltaram: 0 });
    // O mesmo pedido de novo (o aviso repetido e a consulta periódica): nada se repete.
    expect(await servico(GRAVAR, [conta, pedidoPago("MLB1000000001", 1)])).toMatchObject({ novo: false, eventos_novos: 0, unidades_ligadas: 0 });
    const painel = await valor<{ anuncios: { no_anuncio: number; em_pedidos: number; quantidade_desejada: number }[] }>(dono, "select public.marketplace_contas_painel() as v");
    expect(painel.anuncios[0]).toMatchObject({ no_anuncio: 1, em_pedidos: 1, quantidade_desejada: 1 });
    // O pedido aparece no painel dos marketplaces (MKTPL-a), ligado ao produto pelo anúncio, com a conta e sem importação.
    const gravado = (await db.query<{ importacao_id: string | null; conta_id: string; bruto_centavos: number; tarifas_centavos: number }>(
      "select importacao_id, conta_id, bruto_centavos, tarifas_centavos from public.marketplace_pedidos where id = $1", [primeiro.pedido])).rows[0];
    expect(gravado).toEqual({ importacao_id: null, conta_id: conta, bruto_centavos: 149_900, tarifas_centavos: 17_988 });
    expect((await db.query("select variante_id from public.marketplace_pedido_itens where pedido_id = $1", [primeiro.pedido])).rows).toEqual([{ variante_id: cat.aparelho }]);
    expect(await reservado(cat.aparelho)).toBe(2);
    expect(await divergencias()).toEqual([]);
    // Cancelado no canal: a unidade volta ao anúncio, e o canal recebe a quantidade de novo.
    expect(await servico(GRAVAR, [conta, pedidoPago("MLB1000000001", 1, "cancelado")])).toMatchObject({ novo: false, eventos_novos: 1 });
    const depois = await valor<{ anuncios: { no_anuncio: number; em_pedidos: number; situacao: string; quantidade_desejada: number }[] }>(dono,
      "select public.marketplace_contas_painel() as v");
    expect(depois.anuncios[0]).toMatchObject({ no_anuncio: 2, em_pedidos: 0, situacao: "a_sincronizar", quantidade_desejada: 2 });
    expect(await servico(GRAVAR, [conta, pedidoPago("MLB1000000001", 1, "cancelado")])).toMatchObject({ eventos_novos: 0 });
    expect((await db.query<{ evento: string }>("select evento from privado.marketplace_eventos order by evento")).rows.map((r) => r.evento))
      .toEqual(["efeito:cancelado", "efeito:pago", "situacao:cancelled", "situacao:paid"]);
    expect(anuncio).toEqual(expect.any(String));
    expect(await divergencias()).toEqual([]);
  });

  it("o pedido maior do que o anúncio liga o que há e marca o anúncio para conferir; o pedido fora do formato não entra", async () => {
    const dono = await naLoja(ids.dono, ids.lojaA);
    const { conta } = await conectar(dono);
    await valor(dono, SALVAR, [conta, "ACE-0001", ids.lojaA, "MLB2000000001", null, 7_900, 2]);
    expect(await reservado(cat.capa)).toBe(2);
    const GRAVAR = "select public.marketplace_worker_pedido_gravar($1, $2::jsonb) as v";
    const r = await servico<{ unidades_ligadas: number; faltaram: number }>(GRAVAR, [conta, JSON.stringify({
      id_externo: "2000009", data: "2026-12-03", situacao: "paid", bruto: 23_700, efeito: "pago", eventos: [],
      itens: [{ numero: 1, quantidade: 3, valor: 23_700, anuncio: "MLB2000000001" }] })]);
    expect(r).toMatchObject({ unidades_ligadas: 2, faltaram: 1 });
    const painel = await valor<{ anuncios: { situacao: string; motivo: string }[] }>(dono, "select public.marketplace_contas_painel() as v");
    expect(painel.anuncios[0]).toMatchObject({ situacao: "conferir", motivo: "faltou_unidade_para_o_pedido" });
    // O bruto que não é a soma dos itens, a data fora do calendário e o efeito desconhecido são recusados.
    for (const ruim of [{ bruto: 1 }, { data: "2026-02-30" }, { efeito: "entregue" }]) {
      expect(await recusa(null, "select 1"), "sanidade").toBeNull();
      await db.exec("set role service_role");
      const codigo = await erroDe(() => db.query(GRAVAR, [conta, JSON.stringify({ id_externo: "2000010", data: "2026-12-03", bruto: 100, efeito: "nenhum", eventos: [],
        itens: [{ numero: 1, quantidade: 1, valor: 100 }], ...ruim })]));
      await db.exec("reset role");
      expect(codigo, JSON.stringify(ruim)).toBe("22023");
    }
    expect(await divergencias()).toEqual([]);
  });

  it("encerrar: o anúncio que nunca foi ao canal solta na hora; o publicado vai a zero no canal antes de soltar", async () => {
    const dono = await naLoja(ids.dono, ids.lojaA);
    const { conta } = await conectar(dono);
    const nunca = await valor<{ anuncio: string }>(dono, SALVAR, [conta, "ACE-0001", ids.lojaA, "MLB3000000001", null, 7_900, 3]);
    expect(await reservado(cat.capa)).toBe(3);
    expect(await valor(dono, "select public.marketplace_anuncio_encerrar($1) as v", [nunca.anuncio])).toMatchObject({ situacao: "encerrado" });
    expect(await reservado(cat.capa)).toBe(0);
    const publicado = await valor<{ anuncio: string }>(dono, SALVAR, [conta, "APA-0001", ids.lojaA, "MLB3000000002", null, 149_900, 1]);
    const [m] = await servico<{ versao: string }[]>("select public.marketplace_worker_anuncios('mercado_livre', 10) as v");
    await servico("select public.marketplace_worker_anuncio_resultado($1, $2::jsonb) as v",
      [publicado.anuncio, JSON.stringify({ tipo: "sincronizado", versao: m?.versao, quantidade: 1, preco_centavos: 149_900 })]);
    expect(await valor(dono, "select public.marketplace_anuncio_encerrar($1) as v", [publicado.anuncio])).toMatchObject({ situacao: "a_encerrar" });
    expect(await reservado(cat.aparelho)).toBe(1);
    const [zerar] = await servico<{ quantidade: number; versao: string }[]>("select public.marketplace_worker_anuncios('mercado_livre', 10) as v");
    expect(zerar?.quantidade).toBe(0);
    expect(await servico("select public.marketplace_worker_anuncio_resultado($1, $2::jsonb) as v",
      [publicado.anuncio, JSON.stringify({ tipo: "sincronizado", versao: zerar?.versao, quantidade: 0, preco_centavos: 149_900 })])).toBe("encerrado");
    expect(await reservado(cat.aparelho)).toBe(0);
    // Recusado pelo canal: as unidades seguem reservadas e o anúncio fica com o erro para o dono.
    const recusado = await valor<{ anuncio: string }>(dono, SALVAR, [conta, "ACE-0001", ids.lojaA, "MLB3000000003", null, 7_900, 1]);
    expect(await servico("select public.marketplace_worker_anuncio_resultado($1, $2::jsonb) as v",
      [recusado.anuncio, JSON.stringify({ tipo: "recusado", motivo: "mercado_livre_recusou" })])).toBe("erro");
    expect(await reservado(cat.capa)).toBe(1);
    expect(await divergencias()).toEqual([]);
  });

  it("a loja que não vende (DEFEITOS, depósito, assistência) não segura anúncio; o mesmo anúncio do canal não liga dois produtos", async () => {
    const dono = await naLoja(ids.dono, ids.lojaA);
    const { conta } = await conectar(dono);
    expect(await recusa(dono, SALVAR, [conta, "ACE-0001", ids.assistencia, "MLB4000000001", null, 7_900, 1])).toBe("22023");
    await valor(dono, SALVAR, [conta, "ACE-0001", ids.lojaA, "MLB4000000001", null, 7_900, 1]);
    expect(await recusa(dono, SALVAR, [conta, "APA-0001", ids.lojaA, "MLB4000000001", null, 149_900, 1])).toBe("22023");
    // Conta de outra rede e SKU de outro lugar: não encontrados.
    const outro = await naLoja(ids.donoOutraOrg, ids.lojaOutraOrg);
    expect(await recusa(outro, SALVAR, [conta, "ACE-0001", ids.lojaOutraOrg, "MLB4000000002", null, 7_900, 1])).toBe("P0002");
  });
});
