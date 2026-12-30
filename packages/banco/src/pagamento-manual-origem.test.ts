import type { PGlite } from "@electric-sql/pglite";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { comoUsuario, criarBanco, reversao, type Sessao } from "./banco-de-teste";
import { ids, montarCenario } from "./cenario";
import { cat, montarCatalogo } from "./cenario-catalogo";

const MIGRATION = "20261230041343_pagamento_manual_origem.sql";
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
const CONCLUIR = "select public.concluir_venda($1,$2::jsonb,'{}'::jsonb,$3) as v";
async function comCapa(quantidade = 1, tabela?: number) {
  if (tabela !== undefined) await db.query("insert into public.precos(organizacao_id,variante_id,unidade_id,valor_centavos,inicio,origem) values($1,$2,$3,$4,now(),'manual')", [ids.organizacao,cat.capa,ids.lojaA,tabela]);
  const ana=await naLoja(ids.vendedorA,ids.lojaA);
  await valor(ana,"select public.abrir_caixa(10000,$1) as v",[chave("caixa")]);
  const venda=await valor<string>(ana,"select public.criar_venda($1) as v",[chave("venda")]);
  const item=await valor<string>(ana,"select public.adicionar_item($1,$2,null,$3,$4) as v",[venda,cat.capa,quantidade,chave("item")]);
  return {ana,venda,item};
}

const ASSOC = "select public.pagamento_origem_associar($1,$2,$3) as v";
const CONCILIAR = "select public.pagamento_conciliar($1,$2,$3,(now() at time zone 'America/Sao_Paulo')::date) as v";
const cartao={meio:"cartao_indeterminado",valor:9000,modalidade_cartao:"credito",parcelas:1};
const periodo = "select public.pagamentos_do_periodo((now() at time zone 'America/Sao_Paulo')::date,(now() at time zone 'America/Sao_Paulo')::date) as v";
async function vendaMista() {
  const {ana,item,venda}=await comCapa();
  await valor(ana,PRECO,[item,12000]);
  const pagamentos=JSON.stringify([{meio:"dinheiro",valor:3000},cartao]);
  const k=chave("misto");
  expect(await valor(ana,CONCLUIR,[venda,pagamentos,k])).toMatchObject({total:12000,repetida:false});
  expect(await valor(ana,CONCLUIR,[venda,pagamentos,k])).toMatchObject({total:12000,repetida:true});
  const pg=(await db.query<{id:string}>("select id from public.venda_pagamentos where venda_id=$1 and meio='cartao_indeterminado'",[venda])).rows[0]!.id;
  return {ana,item,venda,pg};
}
describe("pagamento manual de origem não identificada",()=>{
  it("120 = 30 dinheiro + 90 cartão, estoque/caixa/pedência/associação/liquidação/estorno sem duplicar",async()=>{
    const {ana,item,venda,pg}=await vendaMista();
    expect((await db.query("select meio,valor_centavos,comprovante,terminal_id,modalidade_cartao,bandeira_cartao from public.venda_pagamentos where venda_id=$1 order by ordem",[venda])).rows).toEqual([
      {meio:"dinheiro",valor_centavos:3000,comprovante:null,terminal_id:null,modalidade_cartao:null,bandeira_cartao:null},
      {meio:"cartao_indeterminado",valor_centavos:9000,comprovante:null,terminal_id:null,modalidade_cartao:"credito",bandeira_cartao:null},
    ]);
    expect((await db.query("select quantidade,reservado from public.estoque_saldos where unidade_id=$1 and variante_id=$2",[ids.lojaA,cat.capa])).rows).toEqual([{quantidade:9,reservado:0}]);
    expect((await db.query("select sum(valor_centavos)::int v from public.caixa_movimentos where venda_id=$1 and meio='dinheiro'",[venda])).rows).toEqual([{v:3000}]);
    await comoUsuario(db,ana,async()=>{
      const r=await db.query("select * from public.fechar_caixa(13000,null)");
      expect(r.rows[0]).toMatchObject({esperado:13000,contado:13000,diferenca:0});
    });
    const dono=await naLoja(ids.dono,ids.lojaA);
    expect(await valor(dono,periodo)).toMatchObject({totais:{a_liquidar:{valor:9000,quantidade:1}},pagamentos:[{id:pg,meio:"cartao_indeterminado",valor:9000,dinheiro:"a_liquidar",origem_associada:null}]});
    expect(await valor(dono,"select public.previsao_de_caixa(8,$1) as v",[ids.lojaA])).toMatchObject({a_conciliar:{valor:9000,quantidade:1}});
    expect(await valor(dono,"select public.recebiveis_painel($1,30) as v",[ids.lojaA])).toMatchObject({total_a_receber:{valor:9000,quantidade:1},linhas:[{adquirente:"indeterminada",valor_a_receber:9000}]});
    expect(await errou(dono,CONCILIAR,[pg,"EXTRATO-90",8800])).toBe("22023");
    expect(await errou(ana,ASSOC,[pg,"pagbank","REF-9000"])).toBe("P0002");
    expect(await errou(await naLoja(ids.gerenteB,ids.lojaB),ASSOC,[pg,"pagbank","REF-9000"])).toBe("P0002");
    expect(await errou(await naLoja(ids.donoOutraOrg,ids.lojaOutraOrg),ASSOC,[pg,"pagbank","REF-9000"])).toBe("P0002");
    expect(await valor(dono,ASSOC,[pg,"pagbank","REF-9000"])).toBe(true);
    expect(await valor(dono,ASSOC,[pg,"pagbank","REF-9000"])).toBe(false);
    expect(await errou(dono,ASSOC,[pg,"picpay","REF-9000"])).toBe("22023");
    expect((await db.query("select meio,valor_centavos,valor_liquido_centavos,terminal_id,conciliado_em from public.venda_pagamentos where id=$1",[pg])).rows).toEqual([{meio:"cartao_indeterminado",valor_centavos:9000,valor_liquido_centavos:null,terminal_id:null,conciliado_em:null}]);
    expect(await valor(dono,periodo)).toMatchObject({pagamentos:[{id:pg,dinheiro:"a_liquidar",origem_associada:{provedor:"pagbank",referencia:"REF-9000"}}]});
    expect(await valor(dono,CONCILIAR,[pg,"EXTRATO-90",8800])).toBe(true);
    expect(await valor(dono,CONCILIAR,[pg,"EXTRATO-90",8800])).toBe(false);
    expect(await valor(dono,periodo)).toMatchObject({pagamentos:[{id:pg,dinheiro:"conciliado",valor_liquido:8800,meio:"cartao_indeterminado"}]});
    const mes=(await db.query<{mes:string}>("select date_trunc('month',now() at time zone 'America/Sao_Paulo')::date::text mes")).rows[0]!.mes;
    expect(await valor(dono,"select public.resultado_do_mes($1::date,$2,1) as v",[mes,ids.lojaA])).toMatchObject({linhas:{receita_liquida:12000,cmv:1800}});
    await valor(dono,"select public.abrir_caixa(10000,$1) as v",[chave("caixa")]);
    const d="select public.devolver_itens($1,$2::jsonb,$3::jsonb,'Retorno fictício',$4) as v";
    const i=JSON.stringify([{item,quantidade:1,condicao:"novo"}]);
    const devolvida=await valor<{devolucao:string;valor:number}>(dono,d,[venda,i,JSON.stringify([{meio:"dinheiro",valor:3000},{meio:"cartao_indeterminado",valor:9000}]),chave("devolver")]);
    expect(devolvida).toMatchObject({valor:12000});
    const est=(await db.query<{id:string;meio:string;valor_centavos:number;situacao:string}>("select id,meio,valor_centavos,situacao from public.estornos_externos where devolucao_id=$1",[devolvida.devolucao])).rows;
    expect(est).toMatchObject([{meio:"cartao_indeterminado",valor_centavos:9000,situacao:"pendente"}]);
    expect(await errou(dono,"select public.confirmar_estorno_externo($1,'12',null)",[est[0]!.id])).toBe("22023");
    expect(await valor(dono,"select public.confirmar_estorno_externo($1,'EST-FICTICIO','Comprovante conferido') as v",[est[0]!.id])).toBe("confirmado");
    expect((await db.query("select quantidade,reservado from public.estoque_saldos where unidade_id=$1 and variante_id=$2",[ids.lojaA,cat.capa])).rows).toEqual([{quantidade:10,reservado:0}]);
    expect((await db.query("select count(*)::int n from privado.pagamento_origem where pagamento_id=$1",[pg])).rows).toEqual([{n:1}]);
    expect(await errou(dono,"select * from privado.pagamento_origem")).toBe("42501");
    const outro=await vendaMista();
    expect(await errou(dono,ASSOC,[outro.pg,"pagbank","REF-9000"])).toBe("23505");
    expect(await valor(dono,ASSOC,[outro.pg,"pagbank","REF-9001"])).toBe(true);
    expect(await errou(dono,CONCILIAR,[outro.pg,"EXTRATO-90",8800])).toBe("22023");
    await db.exec("savepoint historico");
    await expect(db.exec(reversao(MIGRATION))).rejects.toMatchObject({code:"55000"});
    await db.exec("rollback to savepoint historico");
  });
  it("indeterminado exige modalidade e parcelas; não aceita terminal, Simp desconhecido ou juros inventados",async()=>{
    const {ana,item,venda}=await comCapa();
    await valor(ana,PRECO,[item,9000]);
    for(const incompleto of [{meio:cartao.meio,valor:9000},{...cartao,parcelas:undefined},{...cartao,terminal:ids.lojaA},{...cartao,bandeira_cartao:"simp"},{...cartao,parcelas:13},{...cartao,modalidade_cartao:"debito",parcelas:2}]) {
      const erro=await errou(ana,CONCLUIR,[venda,JSON.stringify([incompleto]),chave("recusa")]);
      expect(erro,JSON.stringify(incompleto)).toBe("OR009");
    }
    expect(await valor(ana,CONCLUIR,[venda,JSON.stringify([{...cartao,modalidade_cartao:"debito"}]),chave("ok")])).toMatchObject({total:9000});
  });
  it("cartão conhecido sem NSU/bandeira e terminal continua atribuído só ao provedor informado",async()=>{
    const {ana,venda}=await comCapa();
    const p={meio:"cartao_pagseguro",valor:7900,modalidade_cartao:"debito",parcelas:1};
    expect(await valor(ana,CONCLUIR,[venda,JSON.stringify([p]),chave("conhecido")])).toMatchObject({total:7900});
    const linha=(await db.query<{id:string}>("select id,meio,comprovante,terminal_id,bandeira_cartao,modalidade_cartao from public.venda_pagamentos where venda_id=$1",[venda])).rows[0]!;
    expect(linha).toMatchObject({meio:"cartao_pagseguro",comprovante:null,terminal_id:null,bandeira_cartao:null,modalidade_cartao:"debito"});
    expect(await errou(await naLoja(ids.dono,ids.lojaA),ASSOC,[linha.id,"picpay","RECUSA-ORIGEM"])).toBe("22023");
  });
  it("Pix neutro permite origem comprovada histórica, Pix direto/PicPay não são confundidos",async()=>{
    const {ana,venda}=await comCapa();
    expect(await errou(ana,CONCLUIR,[venda,JSON.stringify([{meio:"pix_picpay",valor:7900}]),chave("legado")])).toBe("OR009");
    expect(await errou(ana,CONCLUIR,[venda,JSON.stringify([{meio:"pix_direto",valor:7900}]),chave("direto")])).toBe("OR009");
    expect(await valor(ana,CONCLUIR,[venda,JSON.stringify([{meio:"pix_maquininha_indeterminado",valor:7900}]),chave("pix")])).toMatchObject({total:7900});
    const pg=(await db.query<{id:string}>("select id from public.venda_pagamentos where venda_id=$1",[venda])).rows[0]!.id;
    expect(await valor(await naLoja(ids.dono,ids.lojaA),ASSOC,[pg,"picpay","REF-PIX-PROVADA"])).toBe(true);
    expect((await db.query("select meio,conciliado_em from public.venda_pagamentos where id=$1",[pg])).rows).toEqual([{meio:"pix_maquininha_indeterminado",conciliado_em:null}]);
  });
});
