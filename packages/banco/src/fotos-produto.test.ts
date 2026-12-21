// ORA-CAT-011 (#26): fotos dos produtos. O "envio" grava em storage.objects como o usuário logado
// (é o que a API do Storage faz); a política de RLS decide quem envia e quem vê. Dados fictícios;
// cada teste roda numa transação desfeita no fim.
import { randomUUID } from "node:crypto";

import type { PGlite } from "@electric-sql/pglite";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { comoUsuario, criarBanco, migrations, reversao, type Sessao } from "./banco-de-teste";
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
async function naLoja(usuario: string, unidade: string | null): Promise<Sessao> {
  const s = { usuario, sessao: `44000000-0000-4000-8000-${String(++sessoes).padStart(12, "0")}` };
  if (unidade) await comoUsuario(db, s, () => db.query("select public.selecionar_unidade($1)", [unidade]));
  return s;
}
const como = <T = Record<string, unknown>>(s: Sessao, sql: string, params: unknown[] = []) =>
  comoUsuario(db, s, async () => (await db.query<T>(sql, params)).rows);
const errou = (s: Sessao, sql: string, params: unknown[] = []) => comoUsuario(db, s, () => erroDe(() => db.query(sql, params)));

const caminho = (produto: string, variante: string | null = null, ext = "webp") => `${ids.organizacao}/${produto}/${variante ?? "produto"}/${randomUUID()}.${ext}`;
const ENVIAR = "insert into storage.objects (bucket_id, name, metadata) values ('produtos', $1, $2)";
const meta = (bytes = 120_000, tipo = "image/webp") => JSON.stringify({ size: bytes, mimetype: tipo });
const REGISTRAR = "select public.registrar_foto($1, $2, $3, 1200, 1200, $4) as id";

async function enviarERegistrar(s: Sessao, produto: string, variante: string | null = null, ilustracao = false) {
  const nome = caminho(produto, variante);
  await como(s, ENVIAR, [nome, meta()]);
  const [linha] = await como<{ id: string }>(s, REGISTRAR, [produto, variante, nome, ilustracao]);
  return { id: linha?.id ?? "", nome };
}

describe("fotos dos produtos (ORA-CAT-011)", () => {
  it("gerente envia a foto pelo Storage e registra; tamanho e tipo vêm do Storage; fica na auditoria", async () => {
    const gerente = await naLoja(ids.gerenteB, ids.lojaB);
    const { id, nome } = await enviarERegistrar(gerente, cat.produtoAparelho);
    const { rows } = await db.query("select caminho, bytes, tipo, ilustracao, criado_por from public.fotos_produto where id = $1", [id]);
    expect(rows).toEqual([{ caminho: nome, bytes: 120_000, tipo: "image/webp", ilustracao: false, criado_por: ids.gerenteB }]);
    expect((await db.query("select 1 from public.auditoria where acao = 'fotos_produto.criado' and alvo_id = $1", [id])).rows).toHaveLength(1);
  });

  it("vendedor vê a foto e não envia; outra rede não vê nem envia; sem loja na sessão o gerente não envia", async () => {
    const gerente = await naLoja(ids.gerenteB, ids.lojaB);
    const { nome } = await enviarERegistrar(gerente, cat.produtoAparelho);
    const vendedor = await naLoja(ids.vendedorA, ids.lojaA);
    expect(await como(vendedor, "select name from storage.objects where bucket_id = 'produtos'")).toEqual([{ name: nome }]);
    expect(await como(vendedor, "select caminho from public.fotos_produto")).toEqual([{ caminho: nome }]);
    expect(await errou(vendedor, ENVIAR, [caminho(cat.produtoCapa), meta()])).toBe("42501");

    const outraRede = await naLoja(ids.donoOutraOrg, null);
    expect(await como(outraRede, "select name from storage.objects")).toEqual([]);
    expect(await como(outraRede, "select id from public.fotos_produto")).toEqual([]);
    expect(await errou(outraRede, ENVIAR, [caminho(cat.produtoCapa), meta()])).toBe("42501");

    expect(await errou(await naLoja(ids.gerenteB, null), ENVIAR, [caminho(cat.produtoCapa), meta()])).toBe("42501");
  });

  it("trocar a foto guarda a anterior como substituída; só uma fica em uso", async () => {
    const dono = await naLoja(ids.dono, null);
    const primeira = await enviarERegistrar(dono, cat.produtoCapa);
    const segunda = await enviarERegistrar(dono, cat.produtoCapa);
    const { rows } = await db.query<{ id: string; em_uso: boolean }>(
      "select id, substituida_em is null as em_uso from public.fotos_produto where produto_id = $1 order by criado_em, em_uso", [cat.produtoCapa]);
    expect(rows.find((r) => r.id === primeira.id)?.em_uso).toBe(false);
    expect(rows.find((r) => r.id === segunda.id)?.em_uso).toBe(true);
  });

  it("recusa caminho fora do padrão ou de outro produto, arquivo que não chegou e ilustração em produto físico", async () => {
    const dono = await naLoja(ids.dono, null);
    const deOutro = caminho(cat.produtoCapa);
    await como(dono, ENVIAR, [deOutro, meta()]);
    expect(await errou(dono, REGISTRAR, [cat.produtoAparelho, null, deOutro, false])).toBe("22023");
    expect(await errou(dono, REGISTRAR, [cat.produtoAparelho, null, "../../etc/passwd", false])).toBe("22023");
    expect(await errou(dono, REGISTRAR, [cat.produtoAparelho, null, caminho(cat.produtoAparelho), false])).toBe("P0002");
    const fisico = caminho(cat.produtoAparelho);
    await como(dono, ENVIAR, [fisico, meta()]);
    expect(await errou(dono, REGISTRAR, [cat.produtoAparelho, null, fisico, true])).toBe("22023");
    expect(await errou(dono, REGISTRAR, [cat.produtoAparelho, cat.capa, caminho(cat.produtoAparelho, cat.capa), false])).toBe("22023");
  });

  it("a troca vale só para a cor escolhida nos leitores, inclusive após reverter e reaplicar", async () => {
    const dono = await naLoja(ids.dono, ids.lojaA);
    await db.query("select privado.lancar_movimento($1, $2, 7, 'entrada_importacao', null, null, null, null, 'foto:capa')", [ids.lojaA, cat.capa]);
    await db.query("update public.variantes set cor = 'Preta' where id = $1", [cat.capa]);
    const azul = randomUUID();
    await db.query("insert into public.variantes (id, organizacao_id, produto_id, sku, nome, cor) values ($1, $2, $3, 'ACE-0102', 'Capa azul', 'Azul')",
      [azul, ids.organizacao, cat.produtoCapa]);
    const geral = await enviarERegistrar(dono, cat.produtoCapa);
    const vizinha = await enviarERegistrar(dono, cat.produtoCapa, azul);
    type Tela = { fotos: { caminho: string }[]; pendencias_foto?: { variante_id: string }[] };
    const estoque = async () => (await como<{ tela: Tela }>(dono, "select public.estoque_lista(1, 100) as tela"))[0]!.tela;
    expect((await estoque()).pendencias_foto).toEqual([{ variante_id: cat.capa }]);
    await enviarERegistrar(dono, cat.produtoCapa, cat.capa);
    const nova = await enviarERegistrar(dono, cat.produtoCapa, cat.capa);
    const conferir = async () => {
      const lista = await estoque();
      const [catalogo] = await como<{ tela: Tela }>(dono, "select public.catalogo_tela(null, false, 100) as tela");
      for (const tela of [lista, catalogo!.tela]) {
        expect(tela.fotos.map((f) => f.caminho).sort()).toEqual([geral.nome, vizinha.nome, nova.nome].sort());
      }
      return lista.pendencias_foto;
    };
    expect(await conferir()).toEqual([]);
    const nome = "20261219090000_pendencias_foto_estoque.sql";
    await db.exec(reversao(nome));
    expect(await conferir()).toBeUndefined();
    await db.exec(migrations().find((m) => m.nome === nome)!.sql);
    expect(await conferir()).toEqual([]);
  });

  it("conserva a geral para variações só de memória e separa acabamento e inativa com saldo apenas no turno autorizado", async () => {
    const dona = await naLoja(ids.dono, ids.lojaA);
    const vendedor = await naLoja(ids.vendedorA, ids.lojaA);
    const outraLoja = await naLoja(ids.gerenteB, ids.lojaB);
    const outraRede = await naLoja(ids.donoOutraOrg, ids.lojaOutraOrg);
    const inserir = async (sku: string, nome: string, cor: string | null, ativa = true) =>
      (await db.query<{ id: string }>(`insert into public.variantes (organizacao_id, produto_id, sku, nome, cor, ativa)
        values ($1, $2, $3, $4, $5, $6) returning id`, [ids.organizacao, cat.produtoCapa, sku, nome, cor, ativa])).rows[0]!.id;
    const pendencias = async (sessao: Sessao) =>
      (await como<{ variante_id: string }>(sessao, "select variante_id from public.pendencias_de_foto() where produto_id = $1 and variante_id is not null", [cat.produtoCapa])).map((v) => v.variante_id).sort();

    await db.query("update public.variantes set nome = 'Capa preta fosca 128 GB', cor = 'Preta' where id = $1", [cat.capa]);
    await enviarERegistrar(dona, cat.produtoCapa);
    const mesma = await inserir("SC-M", "CAPA PRETA FOSCA - 256GB", null);
    expect(await pendencias(vendedor)).toEqual([]);
    const brilhante = await inserir("SC-B", "Capa preta brilhante", "Preta");
    await enviarERegistrar(dona, cat.produtoCapa, cat.capa);
    expect(await pendencias(vendedor)).toEqual([mesma, brilhante].sort());
    // Mesmo se o único acabamento divergente estiver sem cor declarada, a busca por uma só variação não herda a geral.
    await db.query("update public.variantes set cor = null where id = $1", [brilhante]);
    expect(await pendencias(vendedor)).toEqual([mesma, brilhante].sort());
    const azul = await inserir("SC-I", "Capa azul", "Azul", false);
    expect(await pendencias(vendedor)).not.toContain(azul);
    await db.query("select privado.lancar_movimento($1, $2, 3, 'entrada_importacao', null, null, null, null, 'saldo:sc-i')", [ids.lojaA, azul]);
    expect(await pendencias(vendedor)).toContain(azul);
    expect(await pendencias(outraLoja)).not.toContain(azul);
    expect(await pendencias(outraRede)).toEqual([]);
    type Tela = { variantes: { id: string; ativa: boolean }[]; pendencias_foto: { variante_id: string }[] };
    const catalogo = (await como<{ tela: Tela }>(vendedor, "select public.catalogo_tela(null, true, 100) as tela"))[0]!.tela;
    expect(catalogo.variantes).toContainEqual(expect.objectContaining({ id: azul, ativa: false }));
    const estoque = (await como<{ tela: Tela }>(vendedor, "select public.estoque_lista(1, 100) as tela"))[0]!.tela;
    expect(estoque.pendencias_foto).toContainEqual({ variante_id: azul });
    const migracao = "20261221193000_fotos_variantes_visuais.sql";
    await db.exec(reversao(migracao));
    expect(await pendencias(vendedor)).not.toContain(azul);
    expect(await pendencias(vendedor)).not.toContain(brilhante);
    await db.exec(migrations().find((m) => m.nome === migracao)!.sql);
    expect(await pendencias(vendedor)).toContain(azul);
    expect(await pendencias(vendedor)).toContain(brilhante);
    await enviarERegistrar(dona, cat.produtoCapa, azul);
    expect(await pendencias(vendedor)).not.toContain(azul);
  });

  it("pendências: produto sem foto aparece; recarga aceita ilustração; produto com duas cores pede foto de cada cor", async () => {
    const dono = await naLoja(ids.dono, null);
    const pendentes = async () => (await como<{ sku: string; motivo: string }>(dono, "select sku, motivo from public.pendencias_de_foto()")).map((p) => `${p.sku}:${p.motivo}`);
    expect(await pendentes()).toEqual(expect.arrayContaining(["APA-0001:produto sem foto", "REC-99999:produto sem foto"]));

    await enviarERegistrar(dono, cat.produtoAparelho);
    await enviarERegistrar(dono, cat.produtoRecarga, null, true);
    expect(await pendentes()).not.toContain("APA-0001:produto sem foto");
    expect(await pendentes()).not.toContain("REC-99999:produto sem foto");

    await db.query(`insert into public.variantes (organizacao_id, produto_id, sku, nome, cor) values
      ($1, $2, 'ACE-0101', 'Capa preta', 'Preta'), ($1, $2, 'ACE-0102', 'Capa azul', 'Azul')`, [ids.organizacao, cat.produtoCapa]);
    expect(await pendentes()).toEqual(expect.arrayContaining(["ACE-0101:cor sem foto própria", "ACE-0102:cor sem foto própria"]));
    const azul = (await db.query<{ id: string }>("select id from public.variantes where sku = 'ACE-0102'")).rows[0]?.id ?? "";
    await enviarERegistrar(dono, cat.produtoCapa, azul);
    expect(await pendentes()).not.toContain("ACE-0102:cor sem foto própria");
    expect(await pendentes()).toContain("ACE-0101:cor sem foto própria");
  });
});
