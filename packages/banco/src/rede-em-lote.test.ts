// T3a (15/12/2026; ORA-INV-001, e o T5d, ORA-INV-007; migration 20261215110000_disponibilidade_na_rede_em_lote): o livre de
// cada loja da rede, de várias variações numa ida (public.disponibilidade_na_rede_em_lote), para a busca do Vender e a lista
// do Estoque. É o mesmo de public.disponibilidade_na_rede, uma por uma: a função em lote chama a outra. Dados FICTÍCIOS;
// cada teste numa transação desfeita.
import type { PGlite } from "@electric-sql/pglite";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { cnpj, comoUsuario, criarBanco, type Sessao } from "./banco-de-teste";
import { ids, montarCenario, RAIZ } from "./cenario";
import { cat, montarCatalogo } from "./cenario-catalogo";

const id = (n: number) => `4f100000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const DEFEITOS = id(1);
const DEPOSITO = id(2);
const FECHADA = id(3);

let db: PGlite;
beforeAll(async () => {
  db = await criarBanco();
  await montarCenario(db);
  await montarCatalogo(db);
  // Além das lojas A, B e C do cenário: o DEFEITOS (não vende), o depósito e uma loja inativa, cada um com capas.
  await db.query(`insert into public.unidades (id, organizacao_id, empresa_id, codigo, nome, tipo) values
    ($1, $3, $4, 'defeitos', 'DEFEITOS', 'excecao'), ($2, $3, $4, 'deposito', 'Depósito', 'deposito')`, [DEFEITOS, DEPOSITO, ids.organizacao, ids.empresa]);
  await db.query("insert into public.unidades (id, organizacao_id, empresa_id, codigo, nome, tipo, cnpj) values ($1, $2, $3, 'loja-fechada', 'Loja Fechada', 'loja_fisica', $4)",
    [FECHADA, ids.organizacao, ids.empresa, cnpj(RAIZ, "0009")]);
  for (const [unidade, quantidade] of [[DEFEITOS, 4], [DEPOSITO, 7], [FECHADA, 5]] as const) {
    await db.query("select privado.lancar_movimento($1, $2, $3, 'entrada_importacao', null, null, null, null, $4)", [unidade, cat.capa, quantidade, `rede-em-lote:${unidade}`]);
  }
  // A loja fecha com as capas na prateleira (a inativa não recebe movimento: a entrada foi antes).
  await db.query("update public.unidades set status = 'inativa' where id = $1", [FECHADA]);
});
beforeEach(async () => { await db.exec("begin"); });
afterEach(async () => { await db.exec("rollback"); });
afterAll(async () => { await db.close(); });

let sessoes = 0;
async function naLoja(usuario: string, unidade: string): Promise<Sessao> {
  const s = { usuario, sessao: `4f100000-0000-4000-9000-${String(++sessoes).padStart(12, "0")}` };
  await comoUsuario(db, s, () => db.query("select public.selecionar_unidade($1)", [unidade]));
  return s;
}
type Linha = { variante_id: string; unidade_id: string; unidade: string; disponivel: number };
const emLote = (s: Sessao | null, variantes: unknown) =>
  comoUsuario(db, s, async () =>
    (await db.query<Linha>("select variante_id, unidade_id, unidade, disponivel from public.disponibilidade_na_rede_em_lote($1::uuid[])", [variantes])).rows,
    { criarSessao: false });
const umaPorUma = (s: Sessao, variantes: string[]) =>
  comoUsuario(db, s, async () => {
    const linhas: Linha[] = [];
    for (const v of [...new Set(variantes)].sort()) {
      const r = await db.query<Omit<Linha, "variante_id">>("select unidade_id, unidade, disponivel from public.disponibilidade_na_rede($1) order by unidade, unidade_id", [v]);
      linhas.push(...r.rows.map((l) => ({ variante_id: v, ...l })));
    }
    return linhas;
  }, { criarSessao: false });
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
const daVariante = (linhas: Linha[], variante: string) => Object.fromEntries(linhas.filter((l) => l.variante_id === variante).map((l) => [l.unidade, l.disponivel]));

describe("disponibilidade_na_rede_em_lote: o livre de cada loja da rede, de várias variações numa ida (T3a)", () => {
  it("é o mesmo de disponibilidade_na_rede, uma por uma, para a vendedora e para o gerente de outra loja", async () => {
    const todas = [cat.aparelho, cat.capa, cat.chip, cat.recarga];
    const ana = await naLoja(ids.vendedorA, ids.lojaA);
    const daAna = await emLote(ana, todas);
    expect(daAna).toEqual(await umaPorUma(ana, todas));
    const gerente = await naLoja(ids.gerenteB, ids.lojaB);
    expect(await emLote(gerente, todas)).toEqual(await umaPorUma(gerente, todas));
    // O aparelho: 2 na loja A e 1 na B; sem saldo, a loja vem com 0. As capas: 10 na A, 3 na B e 7 no depósito.
    expect(daVariante(daAna, cat.aparelho)).toEqual({ "Loja A": 2, "Loja B": 1, "Loja C": 0, "Depósito": 0 });
    expect(daVariante(daAna, cat.capa)).toEqual({ "Loja A": 10, "Loja B": 3, "Loja C": 0, "Depósito": 7 });
    expect(Object.keys(daAna[0] ?? {})).toEqual(["variante_id", "unidade_id", "unidade", "disponivel"]);
  });

  it("o DEFEITOS, a loja inativa, a loja online e a assistência ficam de fora; o reservado sai do livre", async () => {
    const ana = await naLoja(ids.vendedorA, ids.lojaA);
    await comoUsuario(db, ana, () => db.query("select public.reservar_estoque($1, 4, null, 'rede-em-lote:reserva', 'pdv', 15)", [cat.capa]), { criarSessao: false });
    const linhas = await emLote(ana, [cat.capa]);
    const unidades = linhas.map((l) => l.unidade_id);
    for (const fora of [DEFEITOS, FECHADA, ids.online, ids.assistencia, ids.lojaOutraOrg]) expect(unidades).not.toContain(fora);
    expect(daVariante(linhas, cat.capa)).toEqual({ "Loja A": 6, "Loja B": 3, "Loja C": 0, "Depósito": 7 });
  });

  it("a variação repetida volta uma vez; lista vazia ou nula não quebra; mais de 40 é recusado (22023)", async () => {
    const ana = await naLoja(ids.vendedorA, ids.lojaA);
    const uma = await emLote(ana, [cat.capa]);
    expect(await emLote(ana, [cat.capa, cat.capa, null, cat.capa])).toEqual(uma);
    expect(await emLote(ana, [])).toEqual([]);
    expect(await emLote(ana, null)).toEqual([]);
    const muitas = Array.from({ length: 41 }, (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`);
    expect(await comoUsuario(db, ana, () => erroDe(() => db.query("select * from public.disponibilidade_na_rede_em_lote($1::uuid[])", [muitas])), { criarSessao: false })).toBe("22023");
    // 40 passa (como na função de uma, cada loja vem com 0 quando não há saldo).
    expect(new Set((await emLote(ana, muitas.slice(0, 40))).map((l) => l.variante_id)).size).toBe(40);
  });

  it("quem é de outra rede não recebe nada da Ora; quem não consulta estoque, nada; o visitante não executa", async () => {
    const outra = await naLoja(ids.donoOutraOrg, ids.lojaOutraOrg);
    expect((await emLote(outra, [cat.aparelho, cat.capa])).filter((l) => l.unidade_id !== ids.lojaOutraOrg)).toEqual([]);
    // O técnico da assistência não tem estoque.consultar.
    const tecnico = await naLoja(ids.tecnico, ids.assistencia);
    expect(await emLote(tecnico, [cat.aparelho, cat.capa])).toEqual([]);
    expect(await comoUsuario(db, null, () => erroDe(() => db.query("select * from public.disponibilidade_na_rede_em_lote($1::uuid[])", [[cat.capa]])))).toBe("42501");
  });
});
