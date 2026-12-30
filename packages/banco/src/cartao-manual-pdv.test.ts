import type { PGlite } from "@electric-sql/pglite";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { comoUsuario, criarBanco, reversao, type Sessao } from "./banco-de-teste";
import { ids, montarCenario } from "./cenario";
import { cat, montarCatalogo } from "./cenario-catalogo";
import { prepararPixPicPayLegado } from "./financeiras-legadas-de-teste";

let db: PGlite;
beforeAll(async () => {
  db = await criarBanco();
  await montarCenario(db);
  await montarCatalogo(db);
});
beforeEach(async () => { await db.exec("begin"); });
afterEach(async () => { await db.exec("rollback"); });
afterAll(async () => { await db.close(); });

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
let sessoes = 0;
let chaves = 0;
const chave = (prefixo: string) => `${prefixo}:${++chaves}`;
async function naLoja(usuario: string, unidade: string): Promise<Sessao> {
  const s = { usuario, sessao: `4f000000-0000-4000-8000-${String(++sessoes).padStart(12, "0")}` };
  await comoUsuario(db, s, () => db.query("select public.selecionar_unidade($1)", [unidade]));
  return s;
}
const valor = async <T>(s: Sessao, sql: string, params: unknown[] = []) =>
  comoUsuario(db, s, async () => (await db.query<{ v: T }>(sql, params)).rows[0]?.v as T);

const SALVAR = "select public.terminal_salvar($1, $2, $3, $4, $5, $6, $7) as v";
async function vender(s: Sessao, pagamentos: object[], erroEsperado = false) {
  const aberto = await db.query("select 1 from public.caixas where operador_id = $1 and situacao = 'aberto'", [s.usuario]);
  if (aberto.rows.length === 0) await valor(s, "select public.abrir_caixa(10000, $1) as v", [chave("caixa")]);
  const venda = await valor<string>(s, "select public.criar_venda($1) as v", [chave("venda")]);
  await valor(s, "select public.adicionar_item($1, $2, null, 1, $3) as v", [venda, cat.capa, chave("item")]);
  const concluir = () => db.query("select public.concluir_venda($1, $2::jsonb, '{}'::jsonb, $3)", [venda, JSON.stringify(pagamentos), chave("concluir")]);
  if (erroEsperado) return comoUsuario(db, s, () => erroDe(concluir));
  await comoUsuario(db, s, concluir);
  return venda;
}

describe("cartão manual por linha do PDV", () => {
  async function cenario() {
    const dono = await naLoja(ids.dono, ids.lojaA);
    const mp = await valor<string>(dono, SALVAR, [null, ids.lojaA, "mercado_pago", "MP-101", "Mercado Pago do caixa", null, "Cadastro"]);
    const pp = await valor<string>(dono, SALVAR, [null, ids.lojaA, "picpay", "PP-101", "PicPay do caixa", null, "Cadastro"]);
    const pb = await valor<string>(dono, SALVAR, [null, ids.lojaA, "pagbank", "PB-101", "PagBank do caixa", null, "Cadastro"]);
    const ana = await naLoja(ids.vendedorA, ids.lojaA);
    const linha = { meio: "cartao_mercado_pago", valor: 7_900, comprovante: "NSU-TESTE", terminal: mp, modalidade_cartao: "credito", bandeira_cartao: "visa" };
    return { ana, mp, pp, pb, linha };
  }

  it("guarda NSU, maquininha, bandeira e juros numa venda mista, sem alterar o principal, troco ou taxa da loja", async () => {
    const { ana, mp, linha } = await cenario();
    const venda = await vender(ana, [
      { meio: "dinheiro", valor: 3_000 },
      { ...linha, valor: 5_000, parcelas: 18, acrescimo_cliente_centavos: 700 },
    ]);
    expect((await db.query("select meio, valor_centavos, comprovante, terminal_id, parcelas, modalidade_cartao, bandeira_cartao, acrescimo_cliente_centavos, valor_liquido_centavos from public.venda_pagamentos where venda_id = $1 order by ordem", [venda])).rows).toEqual([
      { meio: "dinheiro", valor_centavos: 3000, comprovante: null, terminal_id: null, parcelas: null, modalidade_cartao: null, bandeira_cartao: null, acrescimo_cliente_centavos: null, valor_liquido_centavos: null },
      { meio: "cartao_mercado_pago", valor_centavos: 5000, comprovante: "NSU-TESTE", terminal_id: mp, parcelas: 18, modalidade_cartao: "credito", bandeira_cartao: "visa", acrescimo_cliente_centavos: 700, valor_liquido_centavos: null },
    ]);
    expect((await db.query("select total_centavos, troco_centavos, recebido_centavos from public.vendas where id = $1", [venda])).rows[0]).toEqual({
      total_centavos: 7900, troco_centavos: 100, recebido_centavos: 7900,
    });
  });

  it("aceita 12x sem juros e 13x/18x com valor do terminal; bloqueia 12x com juros, 13x sem e 19x ou 0x", async () => {
    const { ana, linha } = await cenario();
    for (const parcelas of [0, 13, 19]) expect(await vender(ana, [{ ...linha, parcelas }], true)).toBe("OR009");
    expect(await vender(ana, [{ ...linha, parcelas: 12, acrescimo_cliente_centavos: 1 }], true)).toBe("OR009");
    expect(await vender(ana, [{ ...linha, parcelas: 13, acrescimo_cliente_centavos: "1" }], true)).toBe("OR009");
    await vender(ana, [{ ...linha, parcelas: 12 }]);
    await vender(ana, [{ ...linha, parcelas: 13, acrescimo_cliente_centavos: 1 }]);
    await vender(ana, [{ ...linha, parcelas: 18, acrescimo_cliente_centavos: 1 }]);
  });

  it("Simp é somente no crédito Mercado Pago até 6x, sem inventar regra de juros", async () => {
    const { ana, linha, pp } = await cenario();
    const simp = { ...linha, bandeira_cartao: "simp", parcelas: 6 };
    await vender(ana, [simp]);
    await vender(ana, [{ ...simp, acrescimo_cliente_centavos: 123 }]);
    expect(await vender(ana, [{ ...simp, parcelas: 7 }], true)).toBe("OR009");
    expect(await vender(ana, [{ ...simp, meio: "cartao_picpay", terminal: pp }], true)).toBe("OR009");
    expect(await vender(ana, [{ ...simp, terminal: pp }], true)).toBe("OR009");
    await vender(ana, [{ ...simp, terminal: null }]);
  });

  it("venda mista R$79: 30 dinheiro + 49 PicPay sem terminal, replay, estoque/vendedor/caixa/recebível e taxa",async()=>{
    const {ana}=await cenario();
    await valor(ana,"select public.abrir_caixa(10000,$1) as v",[chave("caixa")]);
    const venda=await valor<string>(ana,"select public.criar_venda($1) as v",[chave("venda")]);
    await valor(ana,"select public.adicionar_item($1,$2,null,1,$3) as v",[venda,cat.capa,chave("item")]);
    const pagamentos=[{meio:"dinheiro",valor:3000},{meio:"cartao_picpay",valor:4900,comprovante:"NSU-MISTO",modalidade_cartao:"credito",bandeira_cartao:"visa",parcelas:1}];
    const sql="select public.concluir_venda($1,$2::jsonb,'{}'::jsonb,$3) as v";
    const args=[venda,JSON.stringify(pagamentos),chave("mista")];
    const primeira=await valor<{numero:number}>(ana,sql,args);
    expect(await valor(ana,sql,args)).toMatchObject({numero:primeira.numero,repetida:true});
    expect((await db.query("select vendedor_id,total_centavos,troco_centavos,recebido_centavos,a_receber_centavos from public.vendas where id=$1",[venda])).rows)
      .toEqual([{vendedor_id:ids.vendedorA,total_centavos:7900,troco_centavos:0,recebido_centavos:7900,a_receber_centavos:0}]);
    expect((await db.query("select tipo,quantidade from public.estoque_movimentos where referencia_id=$1",[venda])).rows).toEqual([{tipo:"venda",quantidade:-1}]);
    expect((await db.query("select quantidade,reservado from public.estoque_saldos where unidade_id=$1 and variante_id=$2",[ids.lojaA,cat.capa])).rows).toEqual([{quantidade:9,reservado:0}]);
    expect((await db.query("select meio,valor_centavos from public.caixa_movimentos where venda_id=$1 order by meio",[venda])).rows)
      .toEqual([{meio:"cartao_picpay",valor_centavos:4900},{meio:"dinheiro",valor_centavos:3000}]);
    const [cartao]=(await db.query<{id:string;meio:string;terminal_id:string|null;comprovante:string;valor_centavos:number;valor_liquido_centavos:number|null}>("select id,meio,terminal_id,comprovante,valor_centavos,valor_liquido_centavos from public.venda_pagamentos where venda_id=$1 and meio='cartao_picpay'",[venda])).rows;
    expect(cartao).toMatchObject({meio:"cartao_picpay",terminal_id:null,comprovante:"NSU-MISTO",valor_centavos:4900,valor_liquido_centavos:null});
    const dono=await naLoja(ids.dono,ids.lojaA);
    const receber="select public.recebiveis_painel($1,30) as v";
    expect(await valor(dono,receber,[ids.lojaA])).toMatchObject({total_a_receber:{quantidade:1,valor:4900}});
    expect(await valor(dono,"select public.pagamento_conciliar($1,'EXTRATO-TESTE',4700,(now() at time zone 'America/Sao_Paulo')::date) as v",[cartao?.id])).toBe(true);
    expect((await db.query("select valor_centavos-valor_liquido_centavos as taxa from public.venda_pagamentos where id=$1",[cartao?.id])).rows).toEqual([{taxa:200}]);
    expect(await valor(dono,receber,[ids.lojaA])).toMatchObject({total_a_receber:{quantidade:0,valor:0}});
    expect((await db.query("select regra from privado.divergencias_estoque()")).rows).toEqual([]);
  });

  it("sem terminal, cartão PicPay/PagBank/Mercado Pago, Pix MP e Pix PicPay passam", async () => {
    const ana = await naLoja(ids.vendedorA,ids.lojaA);
    const formas = [
      ...["cartao_picpay","cartao_pagseguro","cartao_mercado_pago"].map(meio=>({meio,valor:7900,comprovante:"NSU-TESTE",modalidade_cartao:"credito",bandeira_cartao:"visa"})),
      {meio:"pix_mercado_pago",valor:7900,comprovante:"PIX-MP-TESTE"},
      {meio:"pix_picpay",valor:7900,comprovante:"PIX-PP-TESTE"}
    ];
    for(const forma of formas){
      const venda=await vender(ana,[forma]);
      expect((await db.query("select meio,terminal_id from public.venda_pagamentos where venda_id=$1",[venda])).rows).toEqual([{meio:forma.meio,terminal_id:null}]);
    }
  });
  it("29/12: na maquininha PicPay a forma e o valor bastam; o caixa recebe na PicPay e a conciliação aceita sem associar origem", async () => {
    const ana = await naLoja(ids.vendedorA,ids.lojaA);
    const formas = [
      {meio:"pix_picpay",valor:7900},
      {meio:"cartao_picpay",valor:7900,modalidade_cartao:"credito",parcelas:3},
      {meio:"cartao_picpay",valor:7900,modalidade_cartao:"debito",parcelas:1},
    ];
    for(const forma of formas){
      const venda=await vender(ana,[forma]);
      const [pg]=(await db.query<{id:string}>("select id,meio,comprovante,bandeira_cartao,terminal_id,situacao from public.venda_pagamentos where venda_id=$1",[venda])).rows;
      expect(pg).toMatchObject({meio:forma.meio,comprovante:null,bandeira_cartao:null,terminal_id:null,situacao:"confirmado"});
      expect((await db.query("select meio,valor_centavos from public.caixa_movimentos where venda_id=$1",[venda])).rows).toEqual([{meio:forma.meio,valor_centavos:7900}]);
      const dono=await naLoja(ids.dono,ids.lojaA);
      expect(await valor(dono,"select public.pagamento_conciliar($1,$2,7800,(now() at time zone 'America/Sao_Paulo')::date) as v",[pg?.id,`EXTRATO-${String(venda).slice(0,8)}`])).toBe(true);
    }
    expect(await vender(ana,[{meio:"pix_picpay",valor:7900,comprovante:"123"}],true)).toBe("OR009");
    expect(await vender(ana,[{meio:"pix_direto",valor:7900}],true)).toBe("OR009");
  });
  it("a reversão recusa apagar a regra depois do primeiro Pix PicPay sem código e, sem ele, volta a recusar o meio", async () => {
    const ana = await naLoja(ids.vendedorA,ids.lojaA);
    const nome = "20261230170000_pix_picpay_no_balcao.sql";
    await db.exec("savepoint antes_da_reversao");
    await db.exec(reversao(nome));
    expect(await vender(ana,[{meio:"pix_picpay",valor:7900,comprovante:"PIX-PP-TESTE"}],true)).toBe("OR009");
    await db.exec("rollback to savepoint antes_da_reversao");
    await vender(ana,[{meio:"pix_picpay",valor:7900}]);
    await db.exec("savepoint com_historico");
    await expect(db.exec(reversao(nome))).rejects.toMatchObject({code:"55000"});
    await db.exec("rollback to savepoint com_historico");
  });
  it("Pix PicPay histórico: replay da mesma conclusão recupera a venda sem nova baixa ou recebimento", async () => {
    const ana = await naLoja(ids.vendedorA, ids.lojaA);
    await valor(ana, "select public.abrir_caixa(10000,$1) as v", [chave("caixa")]);
    const venda = await valor<string>(ana, "select public.criar_venda($1) as v", [chave("venda")]);
    await valor(ana, "select public.adicionar_item($1,$2,null,1,$3) as v", [venda, cat.capa, chave("item")]);
    const pagamentos = [{ meio: "pix_picpay", valor: 7900, comprovante: "PIX-LEGADO-TESTE" }];
    const sql = "select public.concluir_venda($1,$2::jsonb,'{}'::jsonb,$3) as v";
    const args = [venda, JSON.stringify(pagamentos), chave("legado")];
    const primeira = await prepararPixPicPayLegado(db, pagamentos, () => valor<{numero:number}>(ana, sql, args));
    expect(await valor(ana, sql, args)).toMatchObject({ numero: primeira.numero, repetida: true });
    expect((await db.query("select meio, valor_centavos from public.venda_pagamentos where venda_id=$1", [venda])).rows).toEqual([{ meio:"pix_picpay", valor_centavos:7900 }]);
    expect((await db.query("select meio, valor_centavos from public.caixa_movimentos where venda_id=$1", [venda])).rows).toEqual([{ meio:"pix_picpay", valor_centavos:7900 }]);
    expect((await db.query("select tipo, quantidade from public.estoque_movimentos where referencia_id=$1", [venda])).rows).toEqual([{ tipo:"venda", quantidade:-1 }]);
  });
  it("débito a 1x, Pix de terminal separado e dinheiro não recebem dados de cartão", async () => {
    const { ana, linha, mp, pb } = await cenario();
    await vender(ana, [{ ...linha, modalidade_cartao: "debito", parcelas: 1 }]);
    await vender(ana, [{ meio: "pix_mercado_pago", valor: 7900, terminal: mp, comprovante: "PIX-TESTE" }]);
    await vender(ana, [{ meio: "cartao_pagseguro", valor: 7900, terminal: pb, comprovante: "NSU-LEGADO" }]);
    expect(await vender(ana, [{ ...linha, modalidade_cartao: "debito", parcelas: 2 }], true)).toBe("OR009");
    expect(await vender(ana, [{ meio: "dinheiro", valor: 7900, acrescimo_cliente_centavos: 1 }], true)).toBe("OR009");
  });
});
