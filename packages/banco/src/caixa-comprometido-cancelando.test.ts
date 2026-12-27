// P0 (27/12): o QR do Pix e o link do cartão em "cancelando" seguem comprometidos até o terminal. Venda de uma capa
// (R$ 79,00 = 7.900 centavos), QR e link FICTÍCIOS; nada vai à Asaas; cada teste numa transação desfeita.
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

const VALOR = 7_900;
const COPIA = "00020126580014br.gov.bcb.pix0136ficticio-0000-4000-8000-0000000000005204000053039865802BR5925ORA5G6009CURITIBA6304ABCD";
const IMAGEM = "iVBORw0KGgo".padEnd(400, "A");
let n = 0;
const chave = (p: string) => `${p}:cc:${String(++n).padStart(5, "0")}`;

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
const comoLoja = <T>(s: Sessao, sql: string, params: unknown[] = []) =>
  comoUsuario(db, s, async () => (await db.query<{ v: T }>(sql, params)).rows[0]?.v as T, { criarSessao: false });
const recusa = (s: Sessao, sql: string, params: unknown[]) => comoUsuario(db, s, () => erroDe(() => db.query(sql, params)), { criarSessao: false });
async function servico<T>(sql: string, params: unknown[] = []): Promise<T> {
  await db.exec("set role service_role");
  try { return (await db.query<{ v: T }>(sql, params)).rows[0]?.v as T; } finally { await db.exec("reset role"); }
}

type Pedido = { id: string; situacao: string; repetido?: boolean };
const PEDIR = { pix: "select public.caixa_pix_pedir($1, $2, $3) as v", cartao: "select public.caixa_cartao_pedir($1, $2, $3) as v" };
const pedir = (s: Sessao, meio: "pix" | "cartao", venda: string, k = chave(meio)) => comoLoja<Pedido>(s, PEDIR[meio], [venda, VALOR, k]);
const recusaAoPedir = (s: Sessao, meio: "pix" | "cartao", venda: string) => recusa(s, PEDIR[meio], [venda, VALOR, chave(meio)]);
const situacao = async (tabela: "caixa_pix" | "caixa_cartao", id: string) =>
  (await db.query<{ situacao: string }>(`select situacao from public.${tabela} where id = $1`, [id])).rows[0]?.situacao;
const linhas = async (tabela: "caixa_pix" | "caixa_cartao", venda: string) =>
  (await db.query(`select 1 from public.${tabela} where venda_id = $1`, [venda])).rows.length;

let sessoes = 0;
async function vendaDeUmaCapa() {
  const ana = { usuario: ids.vendedorA, sessao: `4e720000-0000-4000-8000-${String(++sessoes).padStart(12, "0")}` };
  await comoUsuario(db, ana, () => db.query("select public.selecionar_unidade($1)", [ids.lojaA]));
  await comoLoja(ana, "select public.abrir_caixa(10000, $1) as v", [chave("caixa")]);
  await servico("select public.caixa_pix_situacao(true, null) as v");
  await servico("select public.caixa_cartao_situacao(true, null) as v");
  const venda = await comoLoja<string>(ana, "select public.criar_venda($1) as v", [chave("venda")]);
  await comoLoja(ana, "select public.adicionar_item($1, $2, null, 1, $3) as v", [venda, cat.capa, chave("item")]);
  return { ana, venda };
}

/** QR de 7.900 criado pelo worker e cancelado pela vendedora: fica "cancelando" até o worker confirmar a exclusão. */
async function pixCancelando(ana: Sessao, venda: string) {
  const k = chave("pix");
  const { id } = await pedir(ana, "pix", venda, k);
  await servico("select public.caixa_pix_a_criar(10) as v");
  expect(await servico(`select public.caixa_pix_qr_registrar($1, 'qr_cc', $2, $3, now() + interval '30 minutes') as v`, [id, COPIA, IMAGEM])).toBe("registrado");
  expect(await comoLoja(ana, "select public.caixa_pix_cancelar($1) as v", [id])).toBe("cancelando");
  return { id, k };
}
/** Link de 7.900 criado pelo worker e cancelado: fica "cancelando" até o worker confirmar a desativação. */
async function cartaoCancelando(ana: Sessao, venda: string) {
  const k = chave("cartao");
  const { id } = await pedir(ana, "cartao", venda, k);
  await servico("select public.caixa_cartao_a_criar(10) as v");
  expect(await servico(`select public.caixa_cartao_link_registrar($1, 'lnk_cc', 'https://sandbox.asaas.invalid/c/lnk_cc', now() + interval '30 minutes') as v`, [id])).toBe("registrado");
  expect(await comoLoja(ana, "select public.caixa_cartao_cancelar($1) as v", [id])).toBe("cancelando");
  return { id, k };
}
const aplicarPix = (id: string, consulta: object) => servico<string>("select public.caixa_pix_consulta_aplicar($1, $2::jsonb) as v", [id, JSON.stringify(consulta)]);
const aplicarCartao = (id: string, consulta: object) => servico<string>("select public.caixa_cartao_consulta_aplicar($1, $2::jsonb) as v", [id, JSON.stringify(consulta)]);

describe("P0: o valor em cancelamento segue comprometido até o terminal", () => {
  it("Pix cancelando: novo Pix e novo cartão de 7.900 recusados (OR009); a mesma chave devolve o mesmo; desconhecida e nenhum retêm; excluído libera", async () => {
    const { ana, venda } = await vendaDeUmaCapa();
    const p = await pixCancelando(ana, venda);
    expect(await recusaAoPedir(ana, "pix", venda)).toBe("OR009");
    expect(await recusaAoPedir(ana, "cartao", venda)).toBe("OR009");
    expect(await pedir(ana, "pix", venda, p.k)).toMatchObject({ id: p.id, situacao: "cancelando", repetido: true });
    expect(await linhas("caixa_pix", venda)).toBe(1);
    expect(await aplicarPix(p.id, { qr_id: "qr_cc", situacao: "desconhecida" })).toBe("situacao_desconhecida");
    expect(await recusaAoPedir(ana, "cartao", venda)).toBe("OR009");
    expect(await aplicarPix(p.id, { qr_id: "qr_cc", situacao: "nenhum" })).toBe("pode_excluir");
    expect(await situacao("caixa_pix", p.id)).toBe("cancelando");
    expect(await recusaAoPedir(ana, "pix", venda)).toBe("OR009");
    expect(await servico("select public.caixa_pix_qr_excluido($1) as v", [p.id])).toBe("cancelado");
    expect(await pedir(ana, "cartao", venda)).toMatchObject({ situacao: "criando" });
  });

  it("Pix cancelando pago tardio: vira pago e segue retido", async () => {
    const { ana, venda } = await vendaDeUmaCapa();
    const p = await pixCancelando(ana, venda);
    expect(await aplicarPix(p.id, { qr_id: "qr_cc", situacao: "pago", id_no_provedor: "pay_cc", valor_centavos: VALOR })).toBe("confirmado");
    expect(await situacao("caixa_pix", p.id)).toBe("pago");
    expect(await recusaAoPedir(ana, "pix", venda)).toBe("OR009");
    expect(await recusaAoPedir(ana, "cartao", venda)).toBe("OR009");
  });

  it("cartão cancelando: novo cartão e novo Pix de 7.900 recusados (OR009); a mesma chave devolve o mesmo; desconhecida e nenhum retêm; desativado libera", async () => {
    const { ana, venda } = await vendaDeUmaCapa();
    const c = await cartaoCancelando(ana, venda);
    expect(await recusaAoPedir(ana, "cartao", venda)).toBe("OR009");
    expect(await recusaAoPedir(ana, "pix", venda)).toBe("OR009");
    expect(await pedir(ana, "cartao", venda, c.k)).toMatchObject({ id: c.id, situacao: "cancelando", repetido: true });
    expect(await linhas("caixa_cartao", venda)).toBe(1);
    expect(await aplicarCartao(c.id, { link_id: "lnk_cc", situacao: "desconhecida" })).toBe("situacao_desconhecida");
    expect(await recusaAoPedir(ana, "pix", venda)).toBe("OR009");
    expect(await aplicarCartao(c.id, { link_id: "lnk_cc", situacao: "nenhum" })).toBe("pode_desativar");
    expect(await situacao("caixa_cartao", c.id)).toBe("cancelando");
    expect(await recusaAoPedir(ana, "cartao", venda)).toBe("OR009");
    expect(await servico("select public.caixa_cartao_link_desativado($1) as v", [c.id])).toBe("cancelado");
    expect(await pedir(ana, "pix", venda)).toMatchObject({ situacao: "criando" });
  });

  it("cartão cancelando pago tardio: vira pago e segue retido", async () => {
    const { ana, venda } = await vendaDeUmaCapa();
    const c = await cartaoCancelando(ana, venda);
    expect(await aplicarCartao(c.id, { link_id: "lnk_cc", situacao: "pago", id_no_provedor: "pay_cc", valor_centavos: VALOR, cartao_final: "8829", cartao_bandeira: "VISA" }))
      .toBe("confirmado");
    expect(await situacao("caixa_cartao", c.id)).toBe("pago");
    expect(await recusaAoPedir(ana, "cartao", venda)).toBe("OR009");
    expect(await recusaAoPedir(ana, "pix", venda)).toBe("OR009");
  });
});
