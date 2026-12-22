// Lote INTEG-MG (03/12/2026; ORA-META-005 e ORA-ONLINE-001 em parte; ADR-027; migration 20261203203303_medicao_e_feeds_da_loja):
// a medição dos anúncios (Meta e Google) e o feed dos produtos. Sem o consentimento registrado do visitante, nada entra e
// nada sai; os valores e os itens saem do banco, não do navegador; a compra nasce do pedido atendido ou pago; o que
// identifica o navegador some quando o envio termina; o feed só traz o que está no site com estoque. Dados FICTÍCIOS;
// cada teste numa transação desfeita.
import type { PGlite } from "@electric-sql/pglite";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { comoUsuario, criarBanco, migrations, reversao } from "./banco-de-teste";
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

let numero = 0;
const uuid = (prefixo: string) => `${prefixo}-0000-4000-8000-${String(++numero).padStart(12, "0")}`;
const visitante = () => uuid("5e000000");
const evento = () => uuid("5f000000");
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
const doVisitante = <T>(sql: string, params: unknown[]) => comoUsuario(db, null, async () => (await db.query<{ v: T }>(sql, params)).rows[0]?.v as T);
const recusaAoVisitante = (sql: string, params: unknown[]) => comoUsuario(db, null, () => erroDe(() => db.query(sql, params)));
const CONSENTIR = "select public.loja_medicao_consentir($1, $2, $3, $4) as v";
const consentir = (quem: string, sim = true, organizacao = ids.organizacao) => doVisitante<boolean>(CONSENTIR, [organizacao, quem, sim, "2026-12-03"]);
const REGISTRAR = "select public.loja_medicao_registrar($1, $2, $3::jsonb) as v";
const registrar = (quem: string, e: Record<string, unknown>) => doVisitante<boolean>(REGISTRAR, [ids.organizacao, quem, JSON.stringify(e)]);
const doWorker = async <T>(sql: string, params: unknown[] = []) => {
  await db.exec("set role service_role");
  try { return (await db.query<{ v: T }>(sql, params)).rows[0]?.v as T; } finally { await db.exec("reset role"); }
};
type Lote = { id: string; tipo: string; quando: string; url: string; visitante: string; pedido: string | null; valor_centavos: number;
  itens: Record<string, unknown>[]; ip: string | null; navegador: string | null; fbp: string | null; fbc: string | null; sessao: number | null; consentiu: boolean }[];
const aEnviar = (destino: string) => doWorker<Lote>("select public.medicao_a_enviar($1, 100) as v", [destino]);
const resultado = (destino: string, r: unknown[]) => doWorker<number>("select public.medicao_resultado($1, $2::jsonb) as v", [destino, JSON.stringify(r)]);
const publicar = () => db.query("update public.produtos set publicar_online = true where id = any($1)", [[cat.produtoAparelho, cat.produtoCapa]]);
const URL_DO_PRODUTO = `https://loja.exemplo.invalid/loja/${cat.produtoAparelho}`;
const visita = (id: string, extra: Record<string, unknown> = {}) => ({
  id, tipo: "visita_produto", url: URL_DO_PRODUTO, destinos: ["meta", "google"], produto: cat.produtoAparelho,
  ip: "203.0.113.7", navegador: "Mozilla/5.0 (teste)", fbp: "fb.1.1764800000000.123456789", sessao: "1764800000", ...extra,
});
const linhaDoEvento = async (id: string) => (await db.query<Record<string, unknown>>("select * from privado.loja_medicao_eventos where id = $1", [id])).rows[0];
const envios = async (id: string) =>
  (await db.query<{ destino: string; situacao: string; tentativas: number }>("select destino, situacao, tentativas from privado.loja_medicao_envios where evento_id = $1 order by destino", [id])).rows;
const quantosEventos = async () => Number((await db.query<{ n: number }>("select count(*)::int as n from privado.loja_medicao_eventos")).rows[0]?.n);

describe("o consentimento do visitante (ORA-META-005)", () => {
  it("vale a última decisão; repetir não grava; o não de quem nunca disse sim também não", async () => {
    await publicar();
    const v = visitante();
    expect(await consentir(v, false)).toBe(false);
    expect(await consentir(v)).toBe(true);
    expect(await consentir(v)).toBe(false);
    expect(await consentir(v, false)).toBe(true);
    const linhas = (await db.query<{ concedido: boolean; versao: string }>("select concedido, versao from privado.loja_medicao_consentimentos where visitante = $1 order by id", [v])).rows;
    expect(linhas).toEqual([{ concedido: true, versao: "2026-12-03" }, { concedido: false, versao: "2026-12-03" }]);
    expect((await db.query<{ v: boolean }>("select privado.medicao_consentida($1, $2) as v", [ids.organizacao, v])).rows[0]?.v).toBe(false);
  });

  it("dar o consentimento tem limite por hora; retirar, não", async () => {
    await publicar();
    const v = visitante();
    for (let i = 0; i < 10; i += 1) {
      expect(await consentir(v)).toBe(true);
      expect(await consentir(v, false)).toBe(true);
    }
    expect(await consentir(v)).toBe(false);
    expect(await consentir(v, false)).toBe(false);
  });

  it("recusa a empresa sem loja online no ar e a decisão fora do formato", async () => {
    expect(await recusaAoVisitante(CONSENTIR, [ids.organizacao, visitante(), true, "2026-12-03"])).toBe("OR036");
    await publicar();
    expect(await recusaAoVisitante(CONSENTIR, [ids.outraOrganizacao, visitante(), true, "2026-12-03"])).toBe("OR036");
    expect(await recusaAoVisitante(CONSENTIR, [ids.organizacao, visitante(), true, "versão 1"])).toBe("22023");
    expect(await recusaAoVisitante(CONSENTIR, [ids.organizacao, null, true, "2026-12-03"])).toBe("22023");
  });

  it("o visitante não lê nem grava as tabelas da medição direto", async () => {
    for (const tabela of ["loja_medicao_consentimentos", "loja_medicao_eventos", "loja_medicao_envios"]) {
      expect(await recusaAoVisitante(`select * from privado.${tabela}`, [])).toBe("42501");
    }
    expect(await recusaAoVisitante("select public.medicao_a_enviar('meta', 10)", [])).toBe("42501");
    expect(await recusaAoVisitante("select public.medicao_resultado('meta', '[]'::jsonb)", [])).toBe("42501");
  });
});

describe("o evento do site", () => {
  it("sem o consentimento em vigor, nada grava; com ele, o valor e os itens saem do banco", async () => {
    await publicar();
    const v = visitante();
    expect(await registrar(v, visita(evento()))).toBe(false);
    expect(await quantosEventos()).toBe(0);

    await consentir(v);
    const id = evento();
    // O navegador manda um valor e itens de mentira: o banco não os usa.
    expect(await registrar(v, visita(id, { valor_centavos: 1, itens: [{ id: "x" }] }))).toBe(true);
    const linha = await linhaDoEvento(id);
    // O menor preço com estoque: 1.399,00 na loja B (a loja A cobra 1.499,00).
    expect(linha).toMatchObject({
      tipo: "visita_produto", valor_centavos: 139_900, url: URL_DO_PRODUTO, pedido_id: null, ip: "203.0.113.7",
      navegador: "Mozilla/5.0 (teste)", fbp: "fb.1.1764800000000.123456789", fbc: null, sessao: 1_764_800_000,
    });
    expect(linha?.itens).toEqual([{ id: cat.produtoAparelho, nome: "Galaxy A15", marca: "Samsung", categoria: "Celulares", preco_centavos: 139_900, quantidade: 1 }]);
    expect(await envios(id)).toEqual([{ destino: "google", situacao: "pendente", tentativas: 0 }, { destino: "meta", situacao: "pendente", tentativas: 0 }]);
    // O mesmo identificador não entra de novo.
    expect(await registrar(v, visita(id))).toBe(false);

    // Retirado o consentimento, nada mais entra.
    await consentir(v, false);
    expect(await registrar(v, visita(evento()))).toBe(false);
  });

  it("o carrinho leva a oferta da variação na loja; só os destinos conhecidos; o lixo do navegador fica de fora", async () => {
    await publicar();
    const v = visitante();
    await consentir(v);
    const id = evento();
    expect(await registrar(v, {
      id, tipo: "carrinho", url: URL_DO_PRODUTO, destinos: ["meta", "tiktok", "meta"], produto: cat.produtoAparelho, variante: cat.aparelho, loja: ids.lojaA,
      ip: "2001:DB8::1", navegador: "Mozilla\u0007/5.0", fbp: "fb.1.123.lixo", fbc: "fb.1.1764800000000.IwAR-abc_123", sessao: "0",
    })).toBe(true);
    const linha = await linhaDoEvento(id);
    expect(linha).toMatchObject({ valor_centavos: 149_900, ip: "2001:db8::1", navegador: "Mozilla /5.0", fbp: null, fbc: "fb.1.1764800000000.IwAR-abc_123", sessao: null });
    expect(linha?.itens).toEqual([{
      id: cat.aparelho, grupo: cat.produtoAparelho, nome: "Galaxy A15", variacao: "Galaxy A15 128 GB Azul", marca: "Samsung", categoria: "Celulares",
      preco_centavos: 149_900, quantidade: 1,
    }]);
    expect(await envios(id)).toEqual([{ destino: "meta", situacao: "pendente", tentativas: 0 }]);
    // O endereço de internet que não é endereço fica de fora, sem recusar o evento.
    const outro = evento();
    expect(await registrar(v, { ...visita(outro), ip: "não-é-ip" })).toBe(true);
    expect((await linhaDoEvento(outro))?.ip).toBeNull();
  });

  it("recusa o produto fora do site, a oferta que não existe e o evento fora do formato", async () => {
    await publicar();
    const v = visitante();
    await consentir(v);
    expect(await recusaAoVisitante(REGISTRAR, [ids.organizacao, v, JSON.stringify(visita(evento(), { produto: cat.produtoChip }))])).toBe("OR036");
    expect(await recusaAoVisitante(REGISTRAR, [ids.organizacao, v, JSON.stringify({ ...visita(evento()), tipo: "carrinho", variante: cat.aparelho, loja: ids.online })])).toBe("OR036");
    for (const ruim of [
      { ...visita(evento()), tipo: "compra" }, { ...visita(evento()), url: "http://loja.exemplo.invalid/loja" }, { ...visita(evento()), destinos: [] },
      { ...visita(evento()), destinos: ["tiktok"] }, { ...visita("nao-e-uuid") }, { ...visita(evento()), produto: "x" },
    ]) {
      expect(await recusaAoVisitante(REGISTRAR, [ids.organizacao, v, JSON.stringify(ruim)])).toBe("22023");
    }
    expect(await quantosEventos()).toBe(0);
  });

  it("até 60 eventos por visitante por hora", async () => {
    await publicar();
    const v = visitante();
    await consentir(v);
    for (let i = 0; i < 60; i += 1) expect(await registrar(v, visita(evento()))).toBe(true);
    expect(await registrar(v, visita(evento()))).toBe(false);
  });
});

describe("o início da compra e a compra", () => {
  const PEDIR = "select public.loja_pedir($1, $2, $3::jsonb, $4, $5, $6) as v";
  async function pedir(chave: string) {
    return doVisitante<{ codigo: string; total_centavos: number }>(PEDIR, [ids.organizacao, ids.lojaA, JSON.stringify([{ variante: cat.aparelho }, { variante: cat.capa }]), "Cliente do Site", "41987650001", chave]);
  }
  const pedidoDoCodigo = async (codigo: string) => (await db.query<{ id: string }>("select id from public.loja_pedidos where codigo = $1", [codigo])).rows[0]?.id as string;
  const pagar = (pedido: string, minutos = 1) => db.query(`insert into public.loja_pagamentos (organizacao_id, unidade_id, pedido_id, valor_centavos, situacao, link_id, link_url, id_no_provedor, pago_em)
    values ($1, $2, $3, 157800, 'pago', 'lnk_teste', 'https://pagamento.exemplo.invalid/lnk_teste', 'pay_teste', now() - make_interval(mins => $4))`, [ids.organizacao, ids.lojaA, pedido, minutos]);

  it("o início da compra leva o total e os itens do pedido; a compra nasce do pagamento, uma vez, com os mesmos destinos", async () => {
    await publicar();
    const v = visitante();
    await consentir(v);
    const chave = `pedido:${evento()}`;
    const pedido = await pedir(chave);
    const id = evento();
    expect(await registrar(v, { id, tipo: "inicio_compra", url: "https://loja.exemplo.invalid/loja/carrinho", destinos: ["meta", "google"], pedido_chave: chave, ip: "203.0.113.9", navegador: "Mozilla/5.0 (teste)" })).toBe(true);
    const inicio = await linhaDoEvento(id);
    const pedidoId = await pedidoDoCodigo(pedido.codigo);
    expect(inicio).toMatchObject({ tipo: "inicio_compra", pedido_id: pedidoId, valor_centavos: pedido.total_centavos });
    expect((inicio?.itens as { id: string; preco_centavos: number }[]).map((i) => [i.id, i.preco_centavos])).toEqual([[cat.aparelho, 149_900], [cat.capa, 7_900]]);
    // Um início por pedido; a chave de outro pedido (ou de pedido nenhum) não grava.
    expect(await registrar(v, { id: evento(), tipo: "inicio_compra", url: "https://loja.exemplo.invalid/loja/carrinho", destinos: ["meta"], pedido_chave: chave })).toBe(false);
    expect(await registrar(v, { id: evento(), tipo: "inicio_compra", url: "https://loja.exemplo.invalid/loja/carrinho", destinos: ["meta"], pedido_chave: "pedido:nenhum" })).toBe(false);

    // Sem pagamento nem atendimento, só o início sai; o envio fica tentado e não volta antes de 10 minutos.
    expect((await aEnviar("meta")).map((e) => e.tipo)).toEqual(["inicio_compra"]);
    expect(await aEnviar("meta")).toEqual([]);

    await pagar(pedidoId);
    const lote = await aEnviar("google");
    const compra = lote.find((e) => e.tipo === "compra");
    expect(compra).toMatchObject({ id: pedidoId, pedido: pedidoId, valor_centavos: pedido.total_centavos, url: "https://loja.exemplo.invalid/loja/pedido", visitante: v, ip: "203.0.113.9", consentiu: true });
    expect(compra?.itens).toEqual(inicio?.itens);
    expect(await envios(pedidoId)).toMatchObject([{ destino: "google" }, { destino: "meta", situacao: "pendente" }]);
    // A compra não nasce de novo.
    await aEnviar("meta");
    expect(Number((await db.query<{ n: number }>("select count(*)::int as n from privado.loja_medicao_eventos where tipo = 'compra'")).rows[0]?.n)).toBe(1);
  });

  it("sem o consentimento em vigor no pagamento, a compra não nasce e o que estava pendente não sai", async () => {
    await publicar();
    const v = visitante();
    await consentir(v);
    const chave = `pedido:${evento()}`;
    const pedido = await pedir(chave);
    const id = evento();
    await registrar(v, { id, tipo: "inicio_compra", url: "https://loja.exemplo.invalid/loja/carrinho", destinos: ["meta", "google"], pedido_chave: chave, ip: "203.0.113.9" });
    await consentir(v, false);
    await pagar(await pedidoDoCodigo(pedido.codigo));
    expect(await aEnviar("meta")).toEqual([]);
    // Os dois destinos ficam de fora, mesmo o que não tem worker ligado; o que identifica o navegador some.
    expect(await envios(id)).toEqual([{ destino: "google", situacao: "sem_consentimento", tentativas: 0 }, { destino: "meta", situacao: "sem_consentimento", tentativas: 0 }]);
    expect(Number((await db.query<{ n: number }>("select count(*)::int as n from privado.loja_medicao_eventos where tipo = 'compra'")).rows[0]?.n)).toBe(0);
    expect(await linhaDoEvento(id)).toMatchObject({ ip: null, navegador: null, fbp: null, fbc: null, sessao: null });
  });
});

describe("o envio pelo worker", () => {
  it("o prazo de cada destino: o Google vence em 71 horas, a Meta em 167", async () => {
    await publicar();
    const v = visitante();
    await consentir(v);
    const id = evento();
    await registrar(v, visita(id));
    await db.query("update privado.loja_medicao_eventos set quando = now() - interval '80 hours' where id = $1", [id]);
    expect(await aEnviar("google")).toEqual([]);
    expect(await envios(id)).toMatchObject([{ destino: "google", situacao: "vencido" }, { destino: "meta", situacao: "pendente" }]);
    expect((await aEnviar("meta")).map((e) => e.id)).toEqual([id]);
    await db.query("update privado.loja_medicao_eventos set quando = now() - interval '170 hours' where id = $1", [id]);
    await db.query("update privado.loja_medicao_envios set tentado_em = null where evento_id = $1", [id]);
    expect(await aEnviar("meta")).toEqual([]);
    expect(await envios(id)).toMatchObject([{ situacao: "vencido" }, { situacao: "vencido" }]);
  });

  it("o resultado: enviado e recusado encerram; a falha volta até 5 tentativas; terminado o envio, os identificadores somem", async () => {
    await publicar();
    const v = visitante();
    await consentir(v);
    const [a, b] = [evento(), evento()];
    await registrar(v, visita(a));
    await registrar(v, visita(b));
    expect((await aEnviar("meta")).map((e) => e.id).sort()).toEqual([a, b].sort());
    expect(await resultado("meta", [{ id: a, situacao: "enviado" }, { id: b, situacao: "falha", motivo: "HTTP 500\nsem corpo" }])).toBe(2);
    expect(await envios(b)).toMatchObject([{ destino: "google", situacao: "pendente" }, { destino: "meta", situacao: "pendente", tentativas: 1 }]);
    expect((await db.query<{ motivo: string }>("select motivo from privado.loja_medicao_envios where evento_id = $1 and destino = 'meta'", [b])).rows[0]?.motivo).toBe("HTTP 500 sem corpo");
    for (let i = 0; i < 4; i += 1) await resultado("meta", [{ id: b, situacao: "falha" }]);
    expect(await envios(b)).toMatchObject([{ destino: "google" }, { destino: "meta", situacao: "falhou", tentativas: 5 }]);
    // O que já terminou não muda; o outro destino segue pendente, e o evento guarda os identificadores até ele terminar.
    expect(await resultado("meta", [{ id: a, situacao: "falha" }])).toBe(0);
    expect((await linhaDoEvento(a))?.ip).toBe("203.0.113.7");
    expect(await resultado("google", [{ id: a, situacao: "recusado", motivo: "parâmetro inválido" }])).toBe(1);
    expect(await linhaDoEvento(a)).toMatchObject({ ip: null, navegador: null, fbp: null, sessao: null });
    expect(await envios(a)).toMatchObject([{ situacao: "recusado" }, { situacao: "enviado" }]);
  });

  it("recusa o destino desconhecido e o resultado fora do formato", async () => {
    await db.exec("savepoint s");
    await db.exec("set role service_role");
    await expect(db.query("select public.medicao_a_enviar('tiktok', 10)")).rejects.toMatchObject({ code: "22023" });
    await db.exec("rollback to savepoint s");
    await expect(db.query("select public.medicao_resultado('meta', '[{\"id\": \"x\", \"situacao\": \"enviado\"}]'::jsonb)")).rejects.toMatchObject({ code: "22023" });
    await db.exec("rollback to savepoint s");
    await db.exec("reset role");
  });
});

describe("o feed dos produtos (Merchant Center e catálogo da Meta)", () => {
  type Item = { id: string; produto: string; nome: string; variacao: string; marca: string | null; categoria: string; tipo: string; gtin: string | null;
    preco_centavos: number; fotos: { caminho: string; tipo: string; largura: number; altura: number }[] } & Record<string, unknown>;
  const feed = (organizacao = ids.organizacao) => doVisitante<Item[]>("select public.loja_feed_produtos($1) as v", [organizacao]);
  const foto = (produto: string, variante: string | null, nome: string, minutos: number) =>
    db.query(`insert into public.fotos_produto (organizacao_id, produto_id, variante_id, caminho, largura, altura, bytes, tipo, criado_em)
      values ($1, $2, $3, $4, 800, 800, 50000, 'image/webp', now() - make_interval(mins => $5))`,
    [ids.organizacao, produto, variante, `${ids.organizacao}/${produto}/${variante ?? "produto"}/${nome}.webp`, minutos]);

  it("uma linha por variação do site com estoque, pelo menor preço; nada de custo, SKU, quantidade ou IMEI", async () => {
    expect(await feed()).toEqual([]);
    await publicar();
    // Uma variação sem estoque em loja nenhuma fica de fora.
    await db.query("insert into public.variantes (id, organizacao_id, produto_id, sku, nome) values ('00000000-0000-4000-9000-000000000099', $1, $2, 'APA-0099', 'Galaxy A15 256 GB Preto')",
      [ids.organizacao, cat.produtoAparelho]);
    await db.query("insert into public.precos (organizacao_id, variante_id, unidade_id, valor_centavos, inicio, origem) values ($1, '00000000-0000-4000-9000-000000000099', null, 169900, now() - interval '1 day', 'importacao')",
      [ids.organizacao]);
    const lista = await feed();
    expect(lista.map((i) => [i.id, i.produto, i.preco_centavos, i.tipo])).toEqual([
      [cat.capa, cat.produtoCapa, 7_900, "acessorio"],
      [cat.aparelho, cat.produtoAparelho, 139_900, "aparelho"],
    ]);
    expect(lista[1]).toMatchObject({ nome: "Galaxy A15", variacao: "Galaxy A15 128 GB Azul", marca: "Samsung", categoria: "Celulares" });
    expect(Object.keys(lista[1] ?? {}).sort()).toEqual(["capacidade", "categoria", "cor", "descricao", "fotos", "gtin", "id", "loja", "marca", "modelo", "nome", "preco_centavos", "produto", "tipo", "variacao"]);
    // A outra empresa não tem nada no site.
    expect(await feed(ids.outraOrganizacao)).toEqual([]);
  });

  it("o feed diz novo: a loja com unidade seminova ou avariada disponível da variação não conta", async () => {
    await publicar();
    const precoDoAparelho = async () => (await feed()).find((i) => i.id === cat.aparelho)?.preco_centavos ?? null;
    expect(await precoDoAparelho()).toBe(139_900);
    const lojaDaOferta = async () => (await feed()).find(i => i.id === cat.aparelho)?.loja;
    const elegivel = async (loja: string) => doVisitante<boolean>(
      "select (l->>'elegivel_feed')::boolean as v from jsonb_array_elements(public.loja_produto($1,$2)->'variantes') v, jsonb_array_elements(v->'lojas') l where v->>'id'=$3 and l->>'id'=$4",
      [ids.organizacao, cat.produtoAparelho, cat.aparelho, loja]);
    expect(await lojaDaOferta()).toBe(ids.lojaB);
    expect(await elegivel(ids.lojaB)).toBe(true);
    // A loja B (a do menor preço) com a única unidade seminova: fica o preço da loja A, que só tem unidades novas.
    await db.query("update public.itens_serializados set condicao = 'seminovo' where id = $1", [itens.b1]);
    expect(await precoDoAparelho()).toBe(149_900);
    expect(await lojaDaOferta()).toBe(ids.lojaA);
    expect(await elegivel(ids.lojaB)).toBe(false);
    // A loja A com uma avariada entre as novas: a variação sai do feed; o acessório (sempre novo) segue.
    await db.query("update public.itens_serializados set condicao = 'avariado' where id = $1", [itens.a1]);
    expect((await feed()).map((i) => i.id)).toEqual([cat.capa]);
    // Só a unidade disponível pesa: a avariada reservada não tira a loja A (que segue com a nova disponível).
    await db.query("update public.itens_serializados set situacao = 'reservado' where id = $1", [itens.a1]);
    expect(await precoDoAparelho()).toBe(149_900);
  });

  it("o código de barras só vai quando é um GTIN que confere (o de circulação restrita, não)", async () => {
    await publicar();
    expect((await feed()).map((i) => i.gtin)).toEqual([null, null]);
    await db.query("update public.variantes set codigo_barras = '4006381333931' where id = $1", [cat.aparelho]);
    await db.query("update public.variantes set codigo_barras = '2000000000008' where id = $1", [cat.capa]);
    expect((await feed()).map((i) => [i.id, i.gtin])).toEqual([[cat.capa, null], [cat.aparelho, "4006381333931"]]);
    const valido = async (codigo: string | null) => (await db.query<{ v: boolean }>("select privado.gtin_valido($1) as v", [codigo])).rows[0]?.v;
    for (const bom of ["4006381333931", "036000291452", "96385074", "10614141000415"]) expect(await valido(bom), bom).toBe(true);
    for (const ruim of ["4006381333932", "2000000000008", "0000000000000", "12345", "7890000000011", null, "40063813339 1"]) expect(await valido(ruim), String(ruim)).toBe(false);
  });

  it("uma foto geral só acompanha ofertas compatíveis em aparência entre as variantes públicas", async () => {
    await publicar();
    const produto = cat.produtoAparelho;
    const variacao = uuid("9f000000");
    const geral = "11111111-1111-4111-8111-111111111111";
    const propria = "22222222-2222-4222-8222-222222222222";
    await foto(produto, null, geral, 30);
    await db.query("update public.variantes set cor='Azul' where id=$1", [cat.aparelho]);
    await db.query(`insert into public.variantes (id,organizacao_id,produto_id,sku,nome,cor)
      values ($1,$2,$3,'APA-0099','Galaxy A15 256 GB Azul','Preto')`, [variacao,ids.organizacao,produto]);
    type Ficha = {fotos: {variante: string | null}[]; variantes: {id: string; foto_geral_compativel: boolean; lojas: {id: string}[]}[]};
    const ficha = (org = ids.organizacao) => doVisitante<Ficha | null>("select public.loja_produto($1,$2) as v", [org,produto]);
    const oferta = async () => (await feed()).find(item => item.id === cat.aparelho);
    const caminhos = async () => (await oferta())?.fotos.map(f => f.caminho.split("/").at(-1));
    const flags = async () => (await ficha())?.variantes.map(v => v.foto_geral_compativel);
    // Uma variante ativa sem preço pode ser a da foto geral, mas nome, preço e fotos dela ficam fora da vitrine.
    await foto(produto,variacao,"44444444-4444-4444-8444-444444444444",8);
    expect(await flags()).toEqual([false]);
    expect((await ficha())?.variantes.map(v => v.id)).toEqual([cat.aparelho]);
    expect((await ficha())?.fotos.some(f => f.variante === variacao)).toBe(false);
    expect(await caminhos()).toEqual([]);
    await db.query("update public.variantes set cor='azul' where id=$1", [variacao]);
    await db.query(`insert into public.precos (organizacao_id,variante_id,unidade_id,valor_centavos,inicio,origem)
      values ($1,$2,$3,169900,now() - interval '1 day','importacao')`, [ids.organizacao,variacao,ids.lojaA]);
    expect(await flags()).toEqual([true,true]);
    expect(await caminhos()).toEqual([geral + ".webp"]);
    expect((await ficha())?.variantes.find(v => v.id === variacao)?.lojas.map(l => l.id)).toEqual([ids.lojaA]);
    expect((await oferta())?.loja).toBe(ids.lojaB);

    // Uma outra cor pública, mesmo sem saldo hoje, torna a foto genérica ambígua.
    await db.query("update public.variantes set cor='Preto' where id=$1", [variacao]);
    expect(await flags()).toEqual([false,false]);
    expect(await caminhos()).toEqual([]);
    await foto(produto,cat.aparelho,propria,10);
    expect(await caminhos()).toEqual([propria + ".webp"]);

    // A mesma cor com acabamento diferente também pede foto própria.
    await db.query("update public.variantes set cor='azul', nome='Galaxy A15 256 GB Azul Fosco' where id=$1", [variacao]);
    expect(await flags()).toEqual([false,false]);
    expect(await caminhos()).toEqual([propria + ".webp"]);
    await db.query("update public.variantes set ativa=false where id=$1", [variacao]);
    expect(await flags()).toEqual([true]);
    expect(await caminhos()).toEqual([propria + ".webp",geral + ".webp"]);
    expect(await ficha(ids.outraOrganizacao)).toBeNull();
    expect(await feed(ids.outraOrganizacao)).toEqual([]);
  });

  it("a reversão restaura o contrato anterior e a reaplicação devolve o sinal de compatibilidade", async () => {
    await publicar();
    const arquivo = "20261222160000_oferta_da_variante_no_feed.sql";
    const detalhe = () => doVisitante<{variantes: Record<string,unknown>[]}>("select public.loja_produto($1,$2) as v",[ids.organizacao,cat.produtoAparelho]);
    await db.exec(reversao(arquivo));
    expect((await detalhe()).variantes[0]).not.toHaveProperty("foto_geral_compativel");
    expect((await feed())[0]).not.toHaveProperty("loja");
    expect((await db.query<{fn:string | null}>("select to_regprocedure('privado.compatibilidade_das_fotos_gerais(uuid,uuid[])')::text as fn")).rows[0]?.fn).toBeNull();
    await db.exec(migrations().find(m => m.nome === arquivo)!.sql);
    expect((await detalhe()).variantes[0]?.foto_geral_compativel).toBe(true);
    expect((await feed()).find(i => i.id === cat.aparelho)?.loja).toBe(ids.lojaB);
  });

  it("as fotos vigentes, a da variação primeiro; a substituída e a de outra variação ficam de fora", async () => {
    await publicar();
    await foto(cat.produtoAparelho, null, "11111111-1111-4111-8111-111111111111", 30);
    await foto(cat.produtoAparelho, cat.aparelho, "22222222-2222-4222-8222-222222222222", 10);
    await db.query("update public.fotos_produto set substituida_em = now() where caminho like '%11111111-1111%'");
    await foto(cat.produtoAparelho, null, "33333333-3333-4333-8333-333333333333", 5);
    const aparelho = (await feed()).find((i) => i.id === cat.aparelho);
    expect(aparelho?.fotos.map((f) => f.caminho.split("/").at(-1))).toEqual(["22222222-2222-4222-8222-222222222222.webp", "33333333-3333-4333-8333-333333333333.webp"]);
    expect(aparelho?.fotos[0]).toMatchObject({ tipo: "image/webp", largura: 800, altura: 800 });
    expect((await feed()).find((i) => i.id === cat.capa)?.fotos).toEqual([]);
  });
});
