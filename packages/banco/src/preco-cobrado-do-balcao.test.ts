import type { PGlite } from "@electric-sql/pglite";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { comoUsuario, criarBanco, reversao, type Sessao } from "./banco-de-teste";
import { ids, montarCenario } from "./cenario";
import { cat, itens, montarCatalogo } from "./cenario-catalogo";

const MIGRATION = "20261230031217_preco_cobrado_do_balcao.sql";
let db: PGlite;
beforeAll(async () => { db = await criarBanco(); await montarCenario(db); await montarCatalogo(db); });
beforeEach(async () => { await db.exec("begin"); });
afterEach(async () => { await db.exec("rollback"); });
afterAll(async () => { await db.close(); });
let n = 0;
const chave = (p: string) => p + ":" + (++n);
async function naLoja(usuario: string, unidade: string): Promise<Sessao> {
  const s = { usuario, sessao: "5a000000-0000-4000-8000-" + String(++n).padStart(12, "0") };
  await comoUsuario(db, s, () => db.query("select public.selecionar_unidade($1)", [unidade]));
  return s;
}
const valor = async <T>(s: Sessao, sql: string, params: unknown[] = []) =>
  comoUsuario(db, s, async () => (await db.query<{ v: T }>(sql, params)).rows[0]?.v as T);
const errou = (s: Sessao, sql: string, params: unknown[] = []) => comoUsuario(db, s, async () => {
  await db.exec("savepoint tentativa");
  try { await db.query(sql, params); await db.exec("release savepoint tentativa"); return null; }
  catch (e) { await db.exec("rollback to savepoint tentativa"); await db.exec("release savepoint tentativa"); return (e as { code?: string }).code; }
});
const PRECO = "select public.definir_preco_do_item($1,$2) as v";
const DESCONTO = "select public.aplicar_desconto($1,$2) as v";
const CONCLUIR = "select public.concluir_venda($1,$2::jsonb,'{}'::jsonb,$3) as v";
const dinheiro = (v: number) => JSON.stringify([{ meio: "dinheiro", valor: v }]);
const linha = async (item: string) => (await db.query("select preco_unitario_centavos as preco,preco_tabela_centavos as tabela,desconto_centavos as desconto from public.venda_itens where id=$1",[item])).rows[0];
async function comCapa(quantidade = 1, tabela?: number) {
  if (tabela !== undefined) await db.query("insert into public.precos(organizacao_id,variante_id,unidade_id,valor_centavos,inicio,origem) values($1,$2,$3,$4,now(),'manual')", [ids.organizacao,cat.capa,ids.lojaA,tabela]);
  const ana=await naLoja(ids.vendedorA,ids.lojaA);
  await valor(ana,"select public.abrir_caixa(10000,$1) as v",[chave("caixa")]);
  const venda=await valor<string>(ana,"select public.criar_venda($1) as v",[chave("venda")]);
  const item=await valor<string>(ana,"select public.adicionar_item($1,$2,null,$3,$4) as v",[venda,cat.capa,quantidade,chave("item")]);
  return {ana,venda,item};
}
const aprovar = async (ana: Sessao, item: string) => {
  const pedido = await valor<string>(ana, "select public.pedir_aprovacao($1,'Desconto fictício') as v",[item]);
  expect(await valor(await naLoja(ids.dono,ids.lojaA),"select public.decidir_aprovacao($1,true,null) as v",[pedido])).toBe(true);
  return pedido;
};
describe("preço cobrado no balcão e piso cadastrado", () => {
  it("35−5=30 respeita piso; 35−5,01 exige aprovação; digitar 29,99 é recusado",async()=>{
    await db.query("update public.categorias set desconto_teto_pb=2000,margem_minima_pb=1000 where id=$1",[cat.acessorios]);
    const {ana,item,venda}=await comCapa(1,3000);
    expect(await errou(ana,PRECO,[item,2999])).toBe("OR095");
    expect(await valor(ana,DESCONTO,[item,1])).toBe("precisa_aprovacao");
    expect(await valor(ana,PRECO,[item,3500])).toBe(3500);
    expect(await valor(ana,DESCONTO,[item,500])).toBe("dentro_do_limite");
    expect(await valor(ana,DESCONTO,[item,501])).toBe("precisa_aprovacao");
    expect(await errou(ana,CONCLUIR,[venda,dinheiro(2999),chave("recusa")])).toBe("OR010");
    await aprovar(ana,item);
    expect(await valor(ana,CONCLUIR,[venda,dinheiro(2999),chave("ok")])).toMatchObject({total:2999});
  });
  it("preço 79→100, 2 itens: CMV 36, venda 200, caixa, estoque, replay e DRE exatos",async()=>{
    const {ana,item,venda}=await comCapa(2);
    const k=chave("concluir");
    expect(await valor(ana,PRECO,[item,10000])).toBe(10000);
    expect(await linha(item)).toEqual({preco:10000,tabela:7900,desconto:0});
    expect(await valor(ana,CONCLUIR,[venda,dinheiro(20000),k])).toMatchObject({total:20000,repetida:false});
    expect(await valor(ana,CONCLUIR,[venda,dinheiro(20000),k])).toMatchObject({total:20000,repetida:true});
    expect((await db.query("select sum(valor_centavos)::int v from public.caixa_movimentos where venda_id=$1",[venda])).rows).toEqual([{v:20000}]);
    expect((await db.query("select quantidade,reservado from public.estoque_saldos where unidade_id=$1 and variante_id=$2",[ids.lojaA,cat.capa])).rows).toEqual([{quantidade:8,reservado:0}]);
    expect((await db.query("select custo_unitario_centavos from public.venda_itens_custos where item_id=$1",[item])).rows).toEqual([{custo_unitario_centavos:1800}]);
    const dono=await naLoja(ids.dono,ids.lojaA);
    const mes=(await db.query<{mes:string}>("select date_trunc('month',now() at time zone 'America/Sao_Paulo')::date::text mes")).rows[0]!.mes;
    const resultado=await valor<{linhas:Record<string,unknown>}>(dono,"select public.resultado_do_mes($1::date,$2,1) as v",[mes,ids.lojaA]);
    expect(resultado.linhas).toMatchObject({receita_liquida:20000,cmv:3600,margem_bruta:16400});
    expect((await db.query("select count(*)::int n from public.auditoria where acao='venda.preco_item_alterado' and alvo_id=$1",[item])).rows).toEqual([{n:1}]);
  });
  it("misto a preço cobrado: devolução usa quantia efetiva, não tabela", async () => {
    const {ana,item,venda}=await comCapa();
    await valor(ana,PRECO,[item,10000]);
    expect(await valor(ana,CONCLUIR,[venda,JSON.stringify([{meio:"dinheiro",valor:3000},{meio:"cartao_picpay",valor:7000,comprovante:"NSU-FICTICIO"}]),chave("misto")])).toMatchObject({total:10000});
    const dono=await naLoja(ids.dono,ids.lojaA);
    await valor(dono,"select public.abrir_caixa(10000,$1) as v",[chave("caixa")]);
    const devolver = "select public.devolver_itens($1,$2::jsonb,$3::jsonb,'Retorno fictício',$4) as v";
    const i=JSON.stringify([{item,quantidade:1,condicao:"novo"}]);
    const pagos=JSON.stringify([{meio:"dinheiro",valor:3000},{meio:"cartao_picpay",valor:7000}]);
    const k=chave("devolver");
    expect(await valor(dono,devolver,[venda,i,pagos,k])).toMatchObject({valor:10000,repetida:false});
    expect(await valor(dono,devolver,[venda,i,pagos,k])).toMatchObject({valor:10000,repetida:true});
    expect((await db.query("select quantidade,reservado from public.estoque_saldos where unidade_id=$1 and variante_id=$2",[ids.lojaA,cat.capa])).rows).toEqual([{quantidade:10,reservado:0}]);
    const mes=(await db.query<{mes:string}>("select date_trunc('month',now() at time zone 'America/Sao_Paulo')::date::text mes")).rows[0]!.mes;
    const resultado=await valor<{linhas:Record<string,unknown>}>(dono,"select public.resultado_do_mes($1::date,$2,1) as v",[mes,ids.lojaA]);
    expect(resultado.linhas).toMatchObject({receita_liquida:0,cmv:0,margem_bruta:0});
  });
  it("outra linha com aumento nunca compensa desconto abaixo do piso; mudança invalida aprovação",async()=>{
    const {ana,item,venda}=await comCapa();
    const outro=await valor<string>(ana,"select public.adicionar_item($1,$2,$3,1,$4) as v",[venda,cat.aparelho,itens.a1,chave("outro")]);
    await valor(ana,PRECO,[outro,160000]);
    expect(await valor(ana,DESCONTO,[item,1])).toBe("precisa_aprovacao");
    expect(await errou(ana,CONCLUIR,[venda,dinheiro(167899),chave("recusa")])).toBe("OR010");
    const pedido=await aprovar(ana,item);
    await valor(ana,PRECO,[item,9000]);
    expect((await db.query("select situacao from public.aprovacoes_desconto where id=$1",[pedido])).rows).toEqual([{situacao:"invalidada"}]);
    expect(await linha(item)).toEqual({preco:9000,tabela:7900,desconto:0});
  });
  it("teto técnico agregado, dinheiro/juros e preço inválido falham sem concluir",async()=>{
    const {ana,item,venda}=await comCapa();
    const outro=await valor<string>(ana,"select public.adicionar_item($1,$2,$3,1,$4) as v",[venda,cat.aparelho,itens.a1,chave("outro")]);
    await valor(ana,PRECO,[item,500000000000000]);
    expect(await errou(ana,PRECO,[outro,500000000000000])).toBe("OR096");
    expect(await errou(ana,CONCLUIR,[venda,JSON.stringify([{meio:"dinheiro",valor:500000000000000},{meio:"dinheiro",valor:500000000000000}]),chave("limite")])).toBe("OR096");
    expect(await errou(ana,PRECO,[item,"1000000000000000"])).toBe("OR096");
    expect((await db.query("select count(*)::int n from public.caixa_movimentos where venda_id=$1",[venda])).rows).toEqual([{n:0}]);
  });
  it("bruto de dois cartões com juros: limite exato, sem inflar venda", async () => {
    const {ana,item,venda}=await comCapa();
    await valor(ana,PRECO,[item,999999999999998]);
    const linha = {meio:"cartao_picpay",valor:499999999999999,comprovante:"NSU-FICTICIO",parcelas:13,modalidade_cartao:"credito",bandeira_cartao:"visa",acrescimo_cliente_centavos:1};
    const k=chave("bruto");
    expect(await errou(ana,CONCLUIR,[venda,JSON.stringify([linha,linha]),k])).toBe("OR096");
    expect((await db.query("select count(*)::int n from public.caixa_movimentos where venda_id=$1",[venda])).rows).toEqual([{n:0}]);
    expect((await db.query("select quantidade from public.estoque_saldos where unidade_id=$1 and variante_id=$2",[ids.lojaA,cat.capa])).rows).toEqual([{quantidade:10}]);
    await valor(ana,PRECO,[item,999999999999997]);
    expect(await valor(ana,CONCLUIR,[venda,JSON.stringify([linha,{...linha,valor:499999999999998}]),k])).toMatchObject({total:999999999999997,repetida:false});
    expect((await db.query("select sum(valor_centavos)::text v from public.venda_pagamentos where venda_id=$1",[venda])).rows).toEqual([{v:"999999999999997"}]);
  });
  it("preço vigente mudado, mesmo preço reapresentado, escopo e reversão",async()=>{
    const {ana,item,venda}=await comCapa();
    await valor(ana,PRECO,[item,9000]);
    expect(await errou(await naLoja(ids.dono,ids.lojaA),PRECO,[item,9500])).toBe("P0002");
    await db.query("insert into public.precos(organizacao_id,variante_id,unidade_id,valor_centavos,inicio,origem) values($1,$2,$3,8500,now(),'manual')",[ids.organizacao,cat.capa,ids.lojaA]);
    expect(await errou(ana,CONCLUIR,[venda,dinheiro(9000),chave("mudou")])).toBe("OR007");
    await valor(ana,PRECO,[item,9000]);
    expect(await linha(item)).toEqual({preco:9000,tabela:8500,desconto:0});
    await db.exec("savepoint historico");
    await expect(db.exec(reversao(MIGRATION))).rejects.toMatchObject({code:"55000"});
    await db.exec("rollback to savepoint historico");
    await valor(ana,CONCLUIR,[venda,dinheiro(9000),chave("c")]);
    expect(await errou(ana,PRECO,[item,9500])).toBe("22023");
  });
});
