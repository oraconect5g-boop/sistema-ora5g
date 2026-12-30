// Adendo do ADR-004 (09/11): devolução parcial e troca com vale (ORA-POS-010 e ORA-POS-012).
// Banco em memória com todas as migrations; dados FICTÍCIOS. Cada teste numa transação desfeita.
import type { PGlite } from "@electric-sql/pglite";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { comoUsuario, criarBanco, reversao, type Sessao } from "./banco-de-teste";
import { prepararPagamentosLegados } from "./financeiras-legadas-de-teste";
import { criarDefeitos, DEFEITOS, ids, montarCenario } from "./cenario";
import { cat, itens, montarCatalogo } from "./cenario-catalogo";

let db: PGlite;
let cnpjA = "";
beforeAll(async () => {
  db = await criarBanco();
  await montarCenario(db);
  await montarCatalogo(db);
  // A rede tem o DEFEITOS (ADR-007), como a de verdade: o item devolvido avariado vai para ele (ORA-INV-010).
  await criarDefeitos(db);
  cnpjA = (await db.query<{ cnpj: string }>("select cnpj from public.unidades where id = $1", [ids.lojaA])).rows[0]?.cnpj ?? "";
});
beforeEach(async () => { await db.exec("begin"); });
afterEach(async () => { await db.exec("rollback"); });
afterAll(async () => { await db.close(); });

let sessoes = 0;
let chaves = 0;
const chave = (prefixo: string) => `${prefixo}:${++chaves}`;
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
  const s = { usuario, sessao: `49000000-0000-4000-8000-${String(++sessoes).padStart(12, "0")}` };
  await comoUsuario(db, s, () => db.query("select public.selecionar_unidade($1)", [unidade]));
  return s;
}
const valor = async <T>(s: Sessao, sql: string, params: unknown[] = []) =>
  comoUsuario(db, s, async () => (await db.query<{ v: T }>(sql, params)).rows[0]?.v as T);
const errou = (s: Sessao, sql: string, params: unknown[] = []) => comoUsuario(db, s, () => erroDe(() => db.query(sql, params)));

const abrirCaixa = (s: Sessao, fundo = 10_000) => valor<string>(s, "select public.abrir_caixa($1, $2) as v", [fundo, chave("caixa")]);
const novaVenda = (s: Sessao) => valor<string>(s, "select public.criar_venda($1) as v", [chave("venda")]);
const adicionar = (s: Sessao, venda: string, variante: string, item: string | null, quantidade = 1) =>
  valor<string>(s, "select public.adicionar_item($1, $2, $3, $4, $5) as v", [venda, variante, item, quantidade, chave("item")]);
const CONCLUIR = "select public.concluir_venda($1, $2::jsonb, '{}'::jsonb, $3) as v";
const concluir = (s: Sessao, venda: string, pagamentos: object[], cliente: object = {}) =>
  prepararPagamentosLegados(db, pagamentos, () => valor(s, "select public.concluir_venda($1, $2::jsonb, $3::jsonb, $4) as v", [venda, JSON.stringify(pagamentos), JSON.stringify(cliente), chave("concluir")]));
const DEVOLVER = "select public.devolver_itens($1, $2::jsonb, $3::jsonb, $4, $5) as v";
type Devolucao = { devolucao: string; numero: number; valor: number; vale: number | null; repetida: boolean };
const devolver = (s: Sessao, venda: string, itensDevolvidos: object[], reembolsos: object[], k = chave("dev"), motivo = "Cliente desistiu") =>
  valor<Devolucao>(s, DEVOLVER, [venda, JSON.stringify(itensDevolvidos), JSON.stringify(reembolsos), motivo, k]);
const errouDevolver = (s: Sessao, venda: string, itensDevolvidos: object[], reembolsos: object[], k = chave("dev")) =>
  errou(s, DEVOLVER, [venda, JSON.stringify(itensDevolvidos), JSON.stringify(reembolsos), "Cliente desistiu", k]);
const dinheiroNoCaixa = async (caixa: string) =>
  Number((await db.query<{ v: string }>("select coalesce(sum(valor_centavos), 0) as v from public.caixa_movimentos where caixa_id = $1 and meio = 'dinheiro'", [caixa])).rows[0]?.v);
const saldo = async (unidade: string, variante: string) =>
  (await db.query<{ quantidade: number }>("select quantidade from public.estoque_saldos where unidade_id = $1 and variante_id = $2", [unidade, variante])).rows[0]?.quantidade;
const divergencias = async () => (await db.query("select regra from privado.divergencias_estoque()")).rows;
const estoque = async (unidade: string, variante: string) =>
  (await db.query<{ quantidade: number; reservado: number }>("select quantidade, reservado from public.estoque_saldos where unidade_id = $1 and variante_id = $2", [unidade, variante])).rows[0]
  ?? { quantidade: 0, reservado: 0 };
// ORA-INV-010: a transferência que a devolução avariada abriu para o DEFEITOS (a chave é a da devolução e do item).
type ParaDefeitos = { origem_id: string; destino_id: string; quantidade: number; situacao: string; reserva: string | null; itens: string[] | null };
const paraDefeitos = async (devolucao: string) => (await db.query<ParaDefeitos>(`
  select t.origem_id, t.destino_id, t.quantidade, t.situacao, r.situacao as reserva,
         (select array_agg(i.item_serializado_id) from public.transferencia_itens i where i.transferencia_id = t.id) as itens
  from public.transferencias t left join public.estoque_reservas r on r.id = t.reserva_id
  where t.chave like $1 order by t.numero`, [`devolucao:${devolucao}:avariado:%`])).rows;
const saldoDoVale = async (numero: number) =>
  Number((await db.query<{ v: string }>("select saldo_centavos as v from public.vales_troca where numero = $1", [numero])).rows[0]?.v);
function chaveDeAcesso(cnpj: string, numero: number) {
  const base = `432611${cnpj}55001${String(numero).padStart(9, "0")}112345678`;
  let soma = 0;
  let peso = 2;
  for (let i = base.length - 1; i >= 0; i--) {
    soma += Number(base[i]) * peso;
    peso = peso === 9 ? 2 : peso + 1;
  }
  const resto = soma % 11;
  return base + String(resto < 2 ? 0 : 11 - resto);
}

describe("devolução parcial (ORA-POS-010)", () => {
  it("acessório em partes: volta ao estoque, o dinheiro sai do caixa da gerência e o desconto se reparte sem sobra de centavo", async () => {
    await db.query("update public.categorias set desconto_teto_pb = 1000, margem_minima_pb = 3000 where id = $1", [cat.acessorios]);
    const ana = await naLoja(ids.vendedorA, ids.lojaA);
    await abrirCaixa(ana);
    const venda = await novaVenda(ana);
    const capa = await adicionar(ana, venda, cat.capa, null, 3);
    expect(await valor<string>(ana, "select public.aplicar_desconto($1, 100) as v", [capa])).toBe("precisa_aprovacao");
    const pedidoDesconto = await valor<string>(ana, "select public.pedir_aprovacao($1, 'Desconto sintético') as v", [capa]);
    expect(await valor(await naLoja(ids.dono, ids.lojaA), "select public.decidir_aprovacao($1, true, null) as v", [pedidoDesconto])).toBe(true);
    await concluir(ana, venda, [{ meio: "dinheiro", valor: 23_600 }]);
    const antes = await saldo(ids.lojaA, cat.capa);

    const dono = await naLoja(ids.dono, ids.lojaA);
    const caixaDono = await abrirCaixa(dono, 50_000);
    expect(await errouDevolver(dono, venda, [{ item: capa, quantidade: 1, condicao: "novo" }], [{ meio: "dinheiro", valor: 7_900 }])).toBe("OR009");
    expect(await devolver(dono, venda, [{ item: capa, quantidade: 1, condicao: "novo" }], [{ meio: "dinheiro", valor: 7_867 }])).toMatchObject({ valor: 7_867, vale: null });
    expect(await errouDevolver(dono, venda, [{ item: capa, quantidade: 3, condicao: "novo" }], [{ meio: "dinheiro", valor: 23_600 }])).toBe("22023");
    expect(await devolver(dono, venda, [{ item: capa, quantidade: 2, condicao: "novo" }], [{ meio: "dinheiro", valor: 15_733 }])).toMatchObject({ valor: 15_733 });
    expect(await errouDevolver(dono, venda, [{ item: capa, quantidade: 1, condicao: "novo" }], [{ meio: "dinheiro", valor: 1 }])).toBe("22023");

    expect(await saldo(ids.lojaA, cat.capa)).toBe((antes ?? 0) + 3);
    expect(await dinheiroNoCaixa(caixaDono)).toBe(50_000 - 23_600);
    expect((await db.query("select devolvido_centavos, situacao from public.vendas where id = $1", [venda])).rows).toEqual([{ devolvido_centavos: 23_600, situacao: "concluida" }]);
    expect(await errou(dono, "select public.cancelar_venda($1, 'Arrependimento')", [venda])).toBe("OR017");
    expect(await divergencias()).toEqual([]);
  });

  it("aparelho volta com a condição informada; reembolso só nos meios pagos e até o que cada um pagou", async () => {
    const ana = await naLoja(ids.vendedorA, ids.lojaA);
    await abrirCaixa(ana);
    const venda = await novaVenda(ana);
    const aparelho = await adicionar(ana, venda, cat.aparelho, itens.a1);
    await concluir(ana, venda, [{ meio: "cartao_picpay", valor: 100_000, comprovante: "123456" }, { meio: "dinheiro", valor: 49_900 }]);

    const dono = await naLoja(ids.dono, ids.lojaA);
    const caixaDono = await abrirCaixa(dono, 60_000);
    const imei = (await db.query<{ imei: string }>("select imei from public.itens_serializados where id = $1", [itens.a1])).rows[0]?.imei ?? "";
    // Identidade conferida no balcão (#51): sem o IMEI, ou com outro IMEI, a devolução é recusada.
    const reembolsoCerto = [{ meio: "cartao_picpay", valor: 100_000 }, { meio: "dinheiro", valor: 49_900 }];
    expect(await errouDevolver(dono, venda, [{ item: aparelho, condicao: "seminovo" }], reembolsoCerto)).toBe("22023");
    expect(await errouDevolver(dono, venda, [{ item: aparelho, condicao: "seminovo", identificador: "356938035643809" }], reembolsoCerto)).toBe("22023");
    const item = [{ item: aparelho, condicao: "seminovo", identificador: imei }];
    expect(await errouDevolver(dono, venda, item, [{ meio: "cartao_picpay", valor: 120_000 }, { meio: "dinheiro", valor: 29_900 }])).toBe("OR009");
    expect(await errouDevolver(dono, venda, item, [{ meio: "pix_direto", valor: 149_900 }])).toBe("OR009");
    expect(await errouDevolver(dono, venda, [{ item: aparelho, condicao: "usado", identificador: imei }], [{ meio: "dinheiro", valor: 49_900 }, { meio: "cartao_picpay", valor: 100_000 }])).toBe("22023");
    const feita = await devolver(dono, venda, item, reembolsoCerto);

    expect((await db.query("select situacao, em_estoque, condicao from public.itens_serializados where id = $1", [itens.a1])).rows)
      .toEqual([{ situacao: "disponivel", em_estoque: true, condicao: "seminovo" }]);
    // Só o dinheiro sai do caixa agora; o cartão fica como estorno a confirmar com o comprovante (#50).
    expect((await db.query("select meio, valor_centavos from public.caixa_movimentos where caixa_id = $1 and tipo = 'estorno' order by meio", [caixaDono])).rows)
      .toEqual([{ meio: "dinheiro", valor_centavos: -49_900 }]);
    const estornos = await db.query<{ id: string; meio: string; valor_centavos: number; situacao: string }>(
      "select id, meio, valor_centavos, situacao from public.estornos_externos where devolucao_id = $1", [feita.devolucao]);
    expect(estornos.rows.map(({ meio, valor_centavos, situacao }) => ({ meio, valor_centavos, situacao })))
      .toEqual([{ meio: "cartao_picpay", valor_centavos: 100_000, situacao: "pendente" }]);
    expect(await errou(dono, "select public.confirmar_estorno_externo($1, '12', null)", [estornos.rows[0]?.id])).toBe("22023");
    expect(await valor(dono, "select public.confirmar_estorno_externo($1, 'EST-778899', 'Estorno na maquininha') as v", [estornos.rows[0]?.id])).toBe("confirmado");
    expect((await db.query("select situacao, comprovante, confirmado_por from public.estornos_externos where id = $1", [estornos.rows[0]?.id])).rows)
      .toEqual([{ situacao: "confirmado", comprovante: "EST-778899", confirmado_por: ids.dono }]);
    expect(await divergencias()).toEqual([]);
  });
});

describe("troca com vale (ORA-POS-012)", () => {
  it("o valor vira vale; o vale paga outra venda até o saldo, com a diferença em dinheiro; cancelar a venda devolve o saldo", async () => {
    const ana = await naLoja(ids.vendedorA, ids.lojaA);
    await abrirCaixa(ana);
    const primeira = await novaVenda(ana);
    const capa = await adicionar(ana, primeira, cat.capa, null, 1);
    await concluir(ana, primeira, [{ meio: "dinheiro", valor: 7_900 }], { nome: "Cliente Fictício" });

    const dono = await naLoja(ids.dono, ids.lojaA);
    const troca = await devolver(dono, primeira, [{ item: capa, condicao: "novo" }], [{ meio: "vale_troca", valor: 7_900 }], chave("dev"), "Troca por aparelho");
    expect(troca.vale).toEqual(expect.any(Number));
    expect(await saldoDoVale(Number(troca.vale))).toBe(7_900);
    expect((await db.query("select cliente_nome from public.vales_troca where numero = $1", [troca.vale])).rows).toEqual([{ cliente_nome: "Cliente Fictício" }]);

    const segunda = await novaVenda(ana);
    await adicionar(ana, segunda, cat.aparelho, itens.a2);
    expect(await errou(ana, CONCLUIR, [segunda, JSON.stringify([{ meio: "vale_troca", valor: 7_900, comprovante: "VT-999999" }, { meio: "dinheiro", valor: 142_000 }]), chave("c")])).toBe("OR018");
    expect(await errou(ana, CONCLUIR, [segunda, JSON.stringify([{ meio: "vale_troca", valor: 8_000, comprovante: `VT-${troca.vale}` }, { meio: "dinheiro", valor: 141_900 }]), chave("c")])).toBe("OR018");
    expect(await errou(ana, CONCLUIR, [segunda, JSON.stringify([{ meio: "payjoy", valor: 149_900, entrada: 7_900, meio_entrada: "vale_troca", parcelas: 12 }]), chave("c")])).not.toBeNull();
    await concluir(ana, segunda, [{ meio: "vale_troca", valor: 7_900, comprovante: `VT-${troca.vale}` }, { meio: "dinheiro", valor: 142_000 }]);
    expect(await saldoDoVale(Number(troca.vale))).toBe(0);

    const terceira = await novaVenda(ana);
    await adicionar(ana, terceira, cat.capa, null, 1);
    expect(await errou(ana, CONCLUIR, [terceira, JSON.stringify([{ meio: "vale_troca", valor: 7_900, comprovante: `VT-${troca.vale}` }]), chave("c")])).toBe("OR018");

    await abrirCaixa(dono, 200_000);
    expect(await valor<boolean>(dono, "select public.cancelar_venda($1, 'Cliente desistiu da troca') as v", [segunda])).toBe(true);
    expect(await saldoDoVale(Number(troca.vale))).toBe(7_900);
    expect(await divergencias()).toEqual([]);
  });
});

describe("proteções", () => {
  it("item físico devolvido sem condição é recusado: nada volta ao estoque como novo por omissão (ORA-INV-010)", async () => {
    const ana = await naLoja(ids.vendedorA, ids.lojaA);
    await abrirCaixa(ana);
    const venda = await novaVenda(ana);
    const capa = await adicionar(ana, venda, cat.capa, null, 1);
    await concluir(ana, venda, [{ meio: "dinheiro", valor: 7_900 }]);
    const dono = await naLoja(ids.dono, ids.lojaA);
    await abrirCaixa(dono, 50_000);
    expect(await errouDevolver(dono, venda, [{ item: capa, quantidade: 1 }], [{ meio: "dinheiro", valor: 7_900 }])).toBe("22023");
    expect(await errouDevolver(dono, venda, [{ item: capa, quantidade: 1, condicao: "" }], [{ meio: "dinheiro", valor: 7_900 }])).toBe("22023");
    const antes = await estoque(ids.lojaA, cat.capa);
    const feita = await devolver(dono, venda, [{ item: capa, quantidade: 1, condicao: "avariado" }], [{ meio: "dinheiro", valor: 7_900 }]);
    expect(feita).toMatchObject({ valor: 7_900 });
    // Desde 15/12 o avariado não volta para a venda: o físico sobe, mas reservado na transferência para o DEFEITOS.
    expect(await estoque(ids.lojaA, cat.capa)).toEqual({ quantidade: antes.quantidade + 1, reservado: antes.reservado + 1 });
    expect(await paraDefeitos(feita.devolucao)).toEqual([{ origem_id: ids.lojaA, destino_id: DEFEITOS, quantidade: 1, situacao: "solicitada", reserva: "ativa", itens: null }]);
    expect(await divergencias()).toEqual([]);
  });


  it("só a gerência da loja devolve; financiada não; a mesma chave devolve o mesmo e outro conteúdo é OR004", async () => {
    const ana = await naLoja(ids.vendedorA, ids.lojaA);
    await abrirCaixa(ana);
    const venda = await novaVenda(ana);
    const capa = await adicionar(ana, venda, cat.capa, null, 2);
    await concluir(ana, venda, [{ meio: "dinheiro", valor: 15_800 }]);
    expect(await errouDevolver(ana, venda, [{ item: capa, condicao: "novo" }], [{ meio: "dinheiro", valor: 7_900 }])).toBe("P0002");
    expect(await errouDevolver(await naLoja(ids.gerenteB, ids.lojaB), venda, [{ item: capa, condicao: "novo" }], [{ meio: "dinheiro", valor: 7_900 }])).toBe("P0002");

    const dono = await naLoja(ids.dono, ids.lojaA);
    await abrirCaixa(dono, 50_000);
    const k = chave("dev");
    const r = await devolver(dono, venda, [{ item: capa, condicao: "novo" }], [{ meio: "dinheiro", valor: 7_900 }], k);
    expect(await devolver(dono, venda, [{ item: capa, condicao: "novo" }], [{ meio: "dinheiro", valor: 7_900 }], k)).toEqual({ ...r, repetida: true });
    expect(await errouDevolver(dono, venda, [{ item: capa, quantidade: 1, condicao: "novo" }], [{ meio: "vale_troca", valor: 7_900 }], k)).toBe("OR004");
    expect(await errouDevolver(dono, venda, [{ item: capa, condicao: "novo" }, { item: capa, condicao: "novo" }], [{ meio: "dinheiro", valor: 15_800 }])).toBe("22023");

    const financiada = await novaVenda(ana);
    const aparelho = await adicionar(ana, financiada, cat.aparelho, itens.a1);
    await concluir(ana, financiada, [{ meio: "payjoy", valor: 149_900, entrada: 20_000, parcelas: 12 }], { email: "cliente@exemplo.com" });
    expect(await errouDevolver(dono, financiada, [{ item: aparelho }], [{ meio: "dinheiro", valor: 20_000 }])).toBe("OR016");
    expect(await errou(dono, "select * from public.venda_devolucoes")).toBeNull();
    expect(await errou(dono, "update public.venda_devolucoes set motivo = 'outro'")).toBe("42501");
  });

  it("nota emitida abre pedido de nota de devolução; nota ainda não emitida recebe o aviso", async () => {
    const ana = await naLoja(ids.vendedorA, ids.lojaA);
    await abrirCaixa(ana);
    const dono = await naLoja(ids.dono, ids.lojaA);
    await abrirCaixa(dono, 50_000);

    const emitida = await novaVenda(ana);
    const capa1 = await adicionar(ana, emitida, cat.capa, null, 1);
    await concluir(ana, emitida, [{ meio: "dinheiro", valor: 7_900 }]);
    const pedido1 = await valor<string>(ana, "select public.notas_solicitar($1, '{}'::jsonb, $2) as v", [emitida, chave("nota")]);
    await valor(dono, "select public.notas_registrar_emissao($1, $2, null) as v", [pedido1, chaveDeAcesso(cnpjA, 10)]);
    const r1 = await devolver(dono, emitida, [{ item: capa1, condicao: "novo" }], [{ meio: "dinheiro", valor: 7_900 }]);
    const [devolucaoFiscal] = (await db.query<{ id: string; situacao: string; tipo: string }>(
      "select id, situacao, tipo from public.notas_pedidos where devolucao_id = $1", [r1.devolucao])).rows;
    expect(devolucaoFiscal).toMatchObject({ situacao: "aguardando_aprovacao", tipo: "devolucao" });
    expect(await valor<string>(dono, "select public.notas_registrar_emissao($1, $2, 'Nota de devolução') as v", [devolucaoFiscal?.id, chaveDeAcesso(cnpjA, 11)])).toBe("emitida");

    const pendente = await novaVenda(ana);
    const capa2 = await adicionar(ana, pendente, cat.capa, null, 2);
    await concluir(ana, pendente, [{ meio: "dinheiro", valor: 15_800 }]);
    const pedido2 = await valor<string>(ana, "select public.notas_solicitar($1, '{}'::jsonb, $2) as v", [pendente, chave("nota")]);
    await devolver(dono, pendente, [{ item: capa2, quantidade: 1, condicao: "novo" }], [{ meio: "dinheiro", valor: 7_900 }]);
    const [aviso] = (await db.query<{ observacao: string }>("select observacao from public.notas_pedidos where id = $1", [pedido2])).rows;
    expect(aviso?.observacao).toContain("antes da emissão");
    expect((await db.query<{ tipo: string }>("select tipo from public.notas_eventos where pedido_id = $1 order by id", [pedido2])).rows.map((e) => e.tipo))
      .toEqual(["pedida", "ajustada_por_devolucao"]);
  });

  it("serviço com operação Ora Connect viva não é devolvido", async () => {
    const admin = await naLoja(ids.administrador, ids.lojaA);
    await valor(admin, "select public.connect_habilitar('recarga', true, 'Homologado com linha de teste (fictício)') as v");
    await db.query("select public.connect_worker_atualizar_referencias($1, 'plano', '[{\"codigo\":\"99999\",\"nome\":\"7 GB\",\"valor_centavos\":4490}]'::jsonb)", [ids.organizacao]);
    await db.query("insert into public.precos (organizacao_id, variante_id, unidade_id, valor_centavos, inicio, origem) values ($1, $2, null, 4990, now() - interval '1 day', 'manual')", [ids.organizacao, cat.recarga]);
    const ana = await naLoja(ids.vendedorA, ids.lojaA);
    await abrirCaixa(ana);
    const venda = await novaVenda(ana);
    const recarga = await adicionar(ana, venda, cat.recarga, null, 1);
    await concluir(ana, venda, [{ meio: "dinheiro", valor: 4_990 }]);
    await valor(ana, "select public.connect_registrar('recarga', $1::jsonb, $2) as v",
      [JSON.stringify({ linha: "51988887777", plano: 99999, metodo: "SALDO", venda_item: recarga }), chave("op")]);
    const dono = await naLoja(ids.dono, ids.lojaA);
    await abrirCaixa(dono, 50_000);
    expect(await errouDevolver(dono, venda, [{ item: recarga }], [{ meio: "dinheiro", valor: 4_990 }])).toBe("OR013");
  });
});

// ORA-INV-010 (15/12; ADR-004 e ADR-007): o item devolvido avariado não volta para a venda. Fica reservado na loja numa
// transferência para o DEFEITOS da rede, que segue em Transferências; o novo e o seminovo voltam ao disponível.
describe("o avariado vai para o DEFEITOS (ORA-INV-010)", () => {
  const imeiDe = async (item: string) => (await db.query<{ imei: string }>("select imei from public.itens_serializados where id = $1", [item])).rows[0]?.imei ?? "";
  const posicao = async (item: string) =>
    (await db.query("select unidade_id, situacao, em_estoque, condicao from public.itens_serializados where id = $1", [item])).rows[0];

  it("aparelho avariado fica reservado pelo IMEI numa transferência já separada, e a venda dele dá OR002; o seminovo da mesma devolução volta à venda", async () => {
    const ana = await naLoja(ids.vendedorA, ids.lojaA);
    await abrirCaixa(ana);
    const venda = await novaVenda(ana);
    const avariado = await adicionar(ana, venda, cat.aparelho, itens.a1);
    const seminovo = await adicionar(ana, venda, cat.aparelho, itens.a2);
    await concluir(ana, venda, [{ meio: "dinheiro", valor: 299_800 }]);
    const antes = await estoque(ids.lojaA, cat.aparelho);

    const dono = await naLoja(ids.dono, ids.lojaA);
    await abrirCaixa(dono, 300_000);
    const feita = await devolver(dono, venda, [
      { item: avariado, condicao: "avariado", identificador: await imeiDe(itens.a1) },
      { item: seminovo, condicao: "seminovo", identificador: await imeiDe(itens.a2) },
    ], [{ meio: "dinheiro", valor: 299_800 }]);

    expect(await posicao(itens.a1)).toEqual({ unidade_id: ids.lojaA, situacao: "reservado", em_estoque: true, condicao: "avariado" });
    expect(await posicao(itens.a2)).toEqual({ unidade_id: ids.lojaA, situacao: "disponivel", em_estoque: true, condicao: "seminovo" });
    expect(await estoque(ids.lojaA, cat.aparelho)).toEqual({ quantidade: antes.quantidade + 2, reservado: antes.reservado + 1 });
    // A reserva pela quantidade virou a reserva do IMEI (transferencia_separar): o reservado sobe 1, não 2.
    expect(await paraDefeitos(feita.devolucao)).toEqual([{ origem_id: ids.lojaA, destino_id: DEFEITOS, quantidade: 1, situacao: "separada", reserva: null, itens: [itens.a1] }]);
    // A auditoria: a transferência leva o motivo da devolução; o resto da devolução (a venda) não herda o motivo dela.
    const motivos = async (alvo: string) =>
      (await db.query<{ acao: string; motivo: string | null }>("select acao, motivo from public.auditoria where alvo_id = $1 order by id", [alvo])).rows;
    const [transferencia] = (await db.query<{ id: string }>("select id from public.transferencias where chave like $1", [`devolucao:${feita.devolucao}:%`])).rows;
    expect((await motivos(transferencia?.id ?? ""))[0]).toEqual({ acao: "transferencias.criado", motivo: `Devolução nº ${feita.numero}, item avariado para o DEFEITOS: Cliente desistiu` });
    expect((await motivos(venda)).at(-1)).toEqual({ acao: "vendas.alterado", motivo: null });
    const outra = await novaVenda(ana);
    expect(await errou(ana, "select public.adicionar_item($1, $2, $3, 1, $4)", [outra, cat.aparelho, itens.a1, chave("item")])).toBe("OR002");
    expect(await adicionar(ana, outra, cat.aparelho, itens.a2)).toEqual(expect.any(String));
    expect(await divergencias()).toEqual([]);
  });

  it("acessório avariado: o disponível não volta, e a venda não leva a capa que vai para o DEFEITOS (OR001)", async () => {
    const ana = await naLoja(ids.vendedorA, ids.lojaA);
    await abrirCaixa(ana);
    const venda = await novaVenda(ana);
    const capa = await adicionar(ana, venda, cat.capa, null, 2);
    await concluir(ana, venda, [{ meio: "dinheiro", valor: 15_800 }]);
    const antes = await estoque(ids.lojaA, cat.capa);

    const dono = await naLoja(ids.dono, ids.lojaA);
    await abrirCaixa(dono, 50_000);
    const feita = await devolver(dono, venda, [{ item: capa, quantidade: 2, condicao: "avariado" }], [{ meio: "dinheiro", valor: 15_800 }]);
    expect(await estoque(ids.lojaA, cat.capa)).toEqual({ quantidade: antes.quantidade + 2, reservado: antes.reservado + 2 });
    expect(await paraDefeitos(feita.devolucao)).toEqual([{ origem_id: ids.lojaA, destino_id: DEFEITOS, quantidade: 2, situacao: "solicitada", reserva: "ativa", itens: null }]);
    const livre = antes.quantidade - antes.reservado;
    const outra = await novaVenda(ana);
    expect(await errou(ana, "select public.adicionar_item($1, $2, null, $3, $4)", [outra, cat.capa, livre + 1, chave("item")])).toBe("OR001");
    expect(await adicionar(ana, outra, cat.capa, null, livre)).toEqual(expect.any(String));
    expect(await divergencias()).toEqual([]);
  });

  it("o gerente da loja também devolve avariado: ele tem estoque.transferir na loja", async () => {
    const vendedor = await naLoja(ids.vendedorAB, ids.lojaB);
    await abrirCaixa(vendedor);
    const venda = await novaVenda(vendedor);
    const capa = await adicionar(vendedor, venda, cat.capa, null, 1);
    await concluir(vendedor, venda, [{ meio: "dinheiro", valor: 7_900 }]);
    const gerente = await naLoja(ids.gerenteB, ids.lojaB);
    await abrirCaixa(gerente, 50_000);
    const feita = await devolver(gerente, venda, [{ item: capa, condicao: "avariado" }], [{ meio: "dinheiro", valor: 7_900 }]);
    expect(await paraDefeitos(feita.devolucao)).toEqual([{ origem_id: ids.lojaB, destino_id: DEFEITOS, quantidade: 1, situacao: "solicitada", reserva: "ativa", itens: null }]);
    expect(await divergencias()).toEqual([]);
  });

  it("sem um só DEFEITOS ativo na rede, a devolução avariada é recusada (OR080) e nada fica gravado; a seminova passa", async () => {
    const ana = await naLoja(ids.vendedorA, ids.lojaA);
    await abrirCaixa(ana);
    const venda = await novaVenda(ana);
    const capa = await adicionar(ana, venda, cat.capa, null, 1);
    await concluir(ana, venda, [{ meio: "dinheiro", valor: 7_900 }]);
    const antes = await estoque(ids.lojaA, cat.capa);
    const dono = await naLoja(ids.dono, ids.lojaA);
    const caixa = await abrirCaixa(dono, 50_000);
    const avariada = [{ item: capa, condicao: "avariado" }];
    const reembolso = [{ meio: "dinheiro", valor: 7_900 }];

    // Nenhum DEFEITOS ativo.
    await db.query("update public.unidades set status = 'inativa' where id = $1", [DEFEITOS]);
    expect(await errouDevolver(dono, venda, avariada, reembolso)).toBe("OR080");
    // Dois DEFEITOS ativos: a devolução não escolhe para qual vai.
    await db.query("update public.unidades set status = 'ativa' where id = $1", [DEFEITOS]);
    await criarDefeitos(db, "00000000-0000-4000-8000-000000000031", "defeitos-2");
    expect(await errouDevolver(dono, venda, avariada, reembolso)).toBe("OR080");

    expect((await db.query("select count(*)::int as n from public.venda_devolucoes where venda_id = $1", [venda])).rows).toEqual([{ n: 0 }]);
    expect((await db.query("select count(*)::int as n from public.transferencias where origem_id = $1", [ids.lojaA])).rows).toEqual([{ n: 0 }]);
    expect(await estoque(ids.lojaA, cat.capa)).toEqual(antes);
    expect(await dinheiroNoCaixa(caixa)).toBe(50_000);
    expect(await devolver(dono, venda, [{ item: capa, condicao: "seminovo" }], reembolso)).toMatchObject({ valor: 7_900 });
    expect(await estoque(ids.lojaA, cat.capa)).toEqual({ quantidade: antes.quantidade + 1, reservado: antes.reservado });
  });

  // Achado 1 da auditoria Codex de c6393a16 (27/12): a transferência da devolução avariada, cancelada ou recusada, repõe a
  // quarentena na loja; a proveniência é a relação privada gravada pela devolução, não a chave.
  const transferenciaDe = async (devolucao: string) => (await db.query<{ id: string; reserva_id: string | null }>(
    "select id, reserva_id from public.transferencias where chave like $1", [`devolucao:${devolucao}:avariado:%`])).rows[0];
  const quarentenas = async (unidade: string, variante: string) => Number((await db.query<{ n: string }>(
    "select count(*) as n from public.estoque_reservas where unidade_id = $1 and variante_id = $2 and origem = 'avaria' and situacao = 'ativa'", [unidade, variante])).rows[0]?.n);
  const livroEReembolso = async (devolucao: string) => JSON.stringify([
    (await db.query("select count(*) as n, coalesce(sum(quantidade), 0) as q from public.estoque_movimentos")).rows,
    (await db.query("select meio, valor_centavos from public.venda_devolucao_reembolsos where devolucao_id = $1 order by meio", [devolucao])).rows,
  ]);

  it("capa avariada: a origem recusa a transferência e a capa volta à quarentena (uma vez); liberar a reserva direto é recusado; livro e reembolso iguais", async () => {
    const ana = await naLoja(ids.vendedorA, ids.lojaA);
    await abrirCaixa(ana);
    const venda = await novaVenda(ana);
    const capa = await adicionar(ana, venda, cat.capa, null, 2);
    await concluir(ana, venda, [{ meio: "dinheiro", valor: 15_800 }]);
    const antes = await estoque(ids.lojaA, cat.capa);
    const dono = await naLoja(ids.dono, ids.lojaA);
    await abrirCaixa(dono, 50_000);
    const feita = await devolver(dono, venda, [{ item: capa, quantidade: 2, condicao: "avariado" }], [{ meio: "dinheiro", valor: 15_800 }]);
    const t = await transferenciaDe(feita.devolucao);
    expect(Number((await db.query<{ n: string }>("select count(*) as n from privado.avarias_da_devolucao where transferencia_id = $1", [t?.id])).rows[0]?.n)).toBe(1);
    expect(await errou(dono, "select public.liberar_reserva($1)", [t?.reserva_id])).toBe("42501");
    const provas = await livroEReembolso(feita.devolucao);
    expect(await valor(dono, "select public.transferencia_encerrar($1, 'recusada', 'Avaria fica na loja por ora') as v", [t?.id])).toBe("recusada");
    expect(await valor(dono, "select public.transferencia_encerrar($1, 'recusada', 'Avaria fica na loja por ora') as v", [t?.id])).toBe("recusada");
    expect(await estoque(ids.lojaA, cat.capa)).toEqual({ quantidade: antes.quantidade + 2, reservado: antes.reservado + 2 });
    expect(await quarentenas(ids.lojaA, cat.capa)).toBe(1);
    expect(await livroEReembolso(feita.devolucao)).toBe(provas);
    const outra = await novaVenda(ana);
    expect(await errou(ana, "select public.adicionar_item($1, $2, null, $3, $4)", [outra, cat.capa, antes.quantidade - antes.reservado + 1, chave("item")])).toBe("OR001");
    expect(await divergencias()).toEqual([]);
  });

  it("aparelho avariado: cancelada a transferência já separada, o IMEI volta à quarentena e a venda dele dá OR002", async () => {
    const ana = await naLoja(ids.vendedorA, ids.lojaA);
    await abrirCaixa(ana);
    const venda = await novaVenda(ana);
    const aparelho = await adicionar(ana, venda, cat.aparelho, itens.a1);
    await concluir(ana, venda, [{ meio: "dinheiro", valor: 149_900 }]);
    const dono = await naLoja(ids.dono, ids.lojaA);
    await abrirCaixa(dono, 200_000);
    const imei = (await db.query<{ imei: string }>("select imei from public.itens_serializados where id = $1", [itens.a1])).rows[0]?.imei;
    const feita = await devolver(dono, venda, [{ item: aparelho, condicao: "avariado", identificador: imei }], [{ meio: "dinheiro", valor: 149_900 }]);
    const t = await transferenciaDe(feita.devolucao);
    const provas = await livroEReembolso(feita.devolucao);
    expect(await valor(dono, "select public.transferencia_encerrar($1, 'cancelada', 'Vai pela decisão da gerência') as v", [t?.id])).toBe("cancelada");
    expect((await db.query("select situacao, condicao from public.itens_serializados where id = $1", [itens.a1])).rows).toEqual([{ situacao: "reservado", condicao: "avariado" }]);
    expect(await quarentenas(ids.lojaA, cat.aparelho)).toBe(1);
    expect(await livroEReembolso(feita.devolucao)).toBe(provas);
    const outra = await novaVenda(ana);
    expect(await errou(ana, "select public.adicionar_item($1, $2, $3, 1, $4)", [outra, cat.aparelho, itens.a1, chave("item")])).toBe("OR002");
    expect(await divergencias()).toEqual([]);
  });

  it("chave forjada com IDs de uma devolução real (item seminovo) não cria quarentena; a relação privada é fechada", async () => {
    const ana = await naLoja(ids.vendedorA, ids.lojaA);
    await abrirCaixa(ana);
    const venda = await novaVenda(ana);
    const capa = await adicionar(ana, venda, cat.capa, null, 1);
    await concluir(ana, venda, [{ meio: "dinheiro", valor: 7_900 }]);
    const dono = await naLoja(ids.dono, ids.lojaA);
    await abrirCaixa(dono, 50_000);
    const feita = await devolver(dono, venda, [{ item: capa, condicao: "seminovo" }], [{ meio: "dinheiro", valor: 7_900 }]);
    const antes = await estoque(ids.lojaA, cat.capa);
    const forjada = await valor<string>(dono, "select public.transferencia_solicitar($1, $2, $3, 1, 'Forjada para teste', $4) as v",
      [ids.lojaA, DEFEITOS, cat.capa, `devolucao:${feita.devolucao}:avariado:${capa}`]);
    expect(await valor(dono, "select public.transferencia_encerrar($1, 'cancelada', 'Teste da chave forjada') as v", [forjada])).toBe("cancelada");
    expect(await estoque(ids.lojaA, cat.capa)).toEqual(antes);
    expect(await quarentenas(ids.lojaA, cat.capa)).toBe(0);
    expect(Number((await db.query<{ n: string }>("select count(*) as n from privado.avarias_da_devolucao where transferencia_id = $1", [forjada])).rows[0]?.n)).toBe(0);
    expect(await errou(dono, "select * from privado.avarias_da_devolucao")).toBe("42501");
    expect(await errou(dono, "insert into privado.avarias_da_devolucao (transferencia_id, devolucao_item_id) values ($1, 1)", [forjada])).toBe("42501");
  });

  it("reversão da proveniência: com vínculo gravado recusa (55000); vazia, volta os textos vigentes e tira a relação", async () => {
    const REV = "20261227011000_avaria_da_devolucao_rebloqueada.sql";
    const ana = await naLoja(ids.vendedorA, ids.lojaA);
    await abrirCaixa(ana);
    const venda = await novaVenda(ana);
    const capa = await adicionar(ana, venda, cat.capa, null, 1);
    await concluir(ana, venda, [{ meio: "dinheiro", valor: 7_900 }]);
    const dono = await naLoja(ids.dono, ids.lojaA);
    await abrirCaixa(dono, 50_000);
    await devolver(dono, venda, [{ item: capa, condicao: "avariado" }], [{ meio: "dinheiro", valor: 7_900 }]);
    expect(await erroDe(() => db.exec(reversao(REV)))).toBe("55000");
    expect((await db.query<{ t: string | null }>("select to_regclass('privado.avarias_da_devolucao')::text as t")).rows[0]?.t).toBe("privado.avarias_da_devolucao");
    // Só para provar o caminho vazio neste banco de teste (na vida real, a decisão vem antes).
    await db.exec("delete from privado.avarias_da_devolucao");
    expect(await erroDe(() => db.exec(reversao(REV)))).toBeNull();
    expect((await db.query<{ t: string | null }>("select to_regclass('privado.avarias_da_devolucao')::text as t")).rows[0]?.t).toBeNull();
    expect((await db.query<{ src: string }>("select prosrc as src from pg_proc where proname = 'liberar_reserva'")).rows[0]?.src).not.toContain("avarias_da_devolucao");
  });

  it("a reversão da migration volta ao de antes: o avariado volta ao disponível, sem transferência", async () => {
    await db.exec(reversao("20261218101628_avariado_vai_para_defeitos.sql"));
    const ana = await naLoja(ids.vendedorA, ids.lojaA);
    await abrirCaixa(ana);
    const venda = await novaVenda(ana);
    const capa = await adicionar(ana, venda, cat.capa, null, 1);
    await concluir(ana, venda, [{ meio: "dinheiro", valor: 7_900 }]);
    const antes = await estoque(ids.lojaA, cat.capa);
    const dono = await naLoja(ids.dono, ids.lojaA);
    await abrirCaixa(dono, 50_000);
    const feita = await devolver(dono, venda, [{ item: capa, condicao: "avariado" }], [{ meio: "dinheiro", valor: 7_900 }]);
    expect(await estoque(ids.lojaA, cat.capa)).toEqual({ quantidade: antes.quantidade + 1, reservado: antes.reservado });
    expect(await paraDefeitos(feita.devolucao)).toEqual([]);
  });
});
