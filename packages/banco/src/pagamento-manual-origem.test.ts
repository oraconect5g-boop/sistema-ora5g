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

const NEUTRO={meio:"cartao_indeterminado",valor:7900,modalidade_cartao:"credito",parcelas:1};
const CONHECIDO={...NEUTRO,meio:"cartao_pagseguro"};
async function outraVenda(ana:Sessao,pagamento:Record<string,unknown>) {
  const venda=await valor<string>(ana,"select public.criar_venda($1) as v",[chave("venda")]);
  const item=await valor<string>(ana,"select public.adicionar_item($1,$2,null,1,$3) as v",[venda,cat.capa,chave("item")]);
  await valor(ana,CONCLUIR,[venda,JSON.stringify([pagamento]),chave("concluir")]);
  const pg=(await db.query<{id:string}>("select id from public.venda_pagamentos where venda_id=$1",[venda])).rows[0]!.id;
  return {venda,item,pg};
}
async function primeira(pagamento:Record<string,unknown>) {
  const {ana,venda,item}=await comCapa();
  await valor(ana,CONCLUIR,[venda,JSON.stringify([pagamento]),chave("concluir")]);
  const pg=(await db.query<{id:string}>("select id from public.venda_pagamentos where venda_id=$1",[venda])).rows[0]!.id;
  return {ana,venda,item,pg};
}
const IMP="select public.extrato_importar($1,'maquininha','Extrato fictício',$2::text[],'extrato.csv',$3,$4::jsonb,'{}'::jsonb) as v";
async function extrato(dono:Sessao,meio:string,quantia:number) {
  const dia=(await db.query<{d:string}>("select (now() at time zone 'America/Sao_Paulo')::date::text as d")).rows[0]!.d;
  const {extrato}=await valor<{extrato:string}>(dono,IMP,[ids.lojaA,[meio],(++n).toString(16).padStart(64,"0"),JSON.stringify([{numero:1,data:dia,valor:quantia,referencia:"DOC-EXTRATO-"+n}])]);
  const linha=(await db.query<{id:string}>("select id from public.extrato_linhas where extrato_id=$1",[extrato])).rows[0]!.id;
  return {extrato,linha};
}
const sugestoes=(s:Sessao,extrato:string)=>valor<Record<string,unknown>[]>(s,"select coalesce(jsonb_agg(x),'[]'::jsonb) as v from public.extrato_sugestoes($1) x",[extrato]);
const sugestoesEstorno=(s:Sessao,extrato:string)=>valor<Record<string,unknown>[]>(s,"select coalesce(jsonb_agg(x),'[]'::jsonb) as v from public.extrato_sugestoes_de_estorno($1) x",[extrato]);
describe("evidência manual por provedor, modalidade, data e loja",()=>{
  it("conhecido primeiro: conflito de NSU normalizado bloqueia associação neutra; outro provedor legítimo permitido",async()=>{
    const {ana,pg}=await primeira({...CONHECIDO,comprovante:"NSU-X"});
    const neutro=await outraVenda(ana,NEUTRO);
    const dono=await naLoja(ids.dono,ids.lojaA);
    expect(await errou(dono,ASSOC,[neutro.pg,"pagbank"," nsu-x "])).toBe("22023");
    expect(await valor(dono,ASSOC,[neutro.pg,"picpay","NSU-X"])).toBe(true);
    expect(await valor(dono,CONCILIAR,[pg,"EXTRATO-REF",7800])).toBe(true);
    expect(await valor(dono,CONCILIAR,[neutro.pg,"EXTRATO-REF",7800])).toBe(true);
  });
  it("associação primeiro: conhecido posterior mantém fato, neutralização não liquida por outra referência",async()=>{
    const {ana,pg}=await primeira(NEUTRO);
    const dono=await naLoja(ids.dono,ids.lojaA);
    expect(await valor(dono,ASSOC,[pg,"pagbank","NSU-Y"])).toBe(true);
    const conhecido=await outraVenda(ana,{...CONHECIDO,comprovante:"nsu-y"});
    expect(await errou(dono,CONCILIAR,[pg,"EXTRATO-NEUTRO",7800])).toBe("22023");
    expect(await valor(dono,CONCILIAR,[conhecido.pg,"EXTRATO-CONHECIDO",7800])).toBe(true);
    expect((await db.query("select conciliado_em from public.venda_pagamentos where id=$1",[pg])).rows).toEqual([{conciliado_em:null}]);
  });
  it("neutralizado primeiro: conhecido posterior não liquida a mesma evidência outra vez",async()=>{
    const {ana,pg}=await primeira(NEUTRO);
    const dono=await naLoja(ids.dono,ids.lojaA);
    await valor(dono,ASSOC,[pg,"pagbank","NSU-Z"]);
    await valor(dono,CONCILIAR,[pg,"EXTRATO-NEUTRO",7800]);
    const conhecido=await outraVenda(ana,{...CONHECIDO,comprovante:"NSU-Z"});
    expect(await errou(dono,CONCILIAR,[conhecido.pg,"EXTRATO-CONHECIDO",7800])).toBe("22023");
  });
  it("referência repetida não é NSU global: datas reais diferentes no mesmo provedor",async()=>{
    const {ana,venda,pg}=await primeira(NEUTRO);
    // Fixture histórica sintética: o primeiro lançamento ocorreu ontem, antes da associação.
    await db.query("update public.vendas set concluida_em=concluida_em-interval '1 day' where id=$1",[venda]);
    const hoje=await outraVenda(ana,NEUTRO);
    const dono=await naLoja(ids.dono,ids.lojaA);
    expect(await valor(dono,ASSOC,[pg,"pagbank","NSU-MESMO"])).toBe(true);
    expect(await valor(dono,ASSOC,[hoje.pg,"pagbank","NSU-MESMO"])).toBe(true);
    expect(await valor(dono,"select public.pagamento_conciliar($1,'REF-MESMA',7800,(now() at time zone 'America/Sao_Paulo')::date-1) as v",[pg])).toBe(true);
    expect(await valor(dono,CONCILIAR,[hoje.pg,"REF-MESMA",7800])).toBe(true);
  });
  it("extrato do PagBank: neutro só aparece com vínculo exato; errado, sem associação ou automático nunca",async()=>{
    const {pg}=await primeira(NEUTRO);
    const dono=await naLoja(ids.dono,ids.lojaA);
    const correto=await extrato(dono,"cartao_pagseguro",7900);
    const errado=await extrato(dono,"cartao_picpay",7900);
    expect(await sugestoes(dono,correto.extrato)).toEqual([]);
    expect(await errou(dono,"select public.extrato_conciliar($1,$2)",[correto.linha,pg])).toBe("22023");
    await valor(dono,ASSOC,[pg,"pagbank","ORIGEM-PROVADA"]);
    expect(await sugestoes(dono,correto.extrato)).toMatchObject([{pagamento_id:pg,meio:"cartao_indeterminado"}]);
    expect(await sugestoes(dono,errado.extrato)).toEqual([]);
    expect(await errou(dono,"select public.extrato_conciliar($1,$2)",[errado.linha,pg])).toBe("22023");
    expect(await valor(dono,"select public.extrato_conciliar_certas($1) as v",[correto.extrato])).toEqual({conciliadas:0});
    expect(await valor(dono,"select public.extrato_conciliar($1,$2) as v",[correto.linha,pg])).toMatchObject({conciliada:true,repetida:false});
    expect(await valor(dono,"select public.extrato_conciliar($1,$2) as v",[correto.linha,pg])).toMatchObject({conciliada:true,repetida:true});
    const dia=(await db.query<{d:string}>("select (now() at time zone 'America/Sao_Paulo')::date::text d")).rows[0]!.d;
    expect(await errou(dono,IMP,[ids.lojaA,["cartao_indeterminado"],(++n).toString(16).padStart(64,"0"),JSON.stringify([{numero:1,data:dia,valor:7900}])])).toBe("22023");
  });
  it("Pix associado não vira cartão; Pix PagBank sem forma e MP/PicPay com forma histórica",async()=>{
    const {ana,pg}=await primeira({meio:"pix_maquininha_indeterminado",valor:7900});
    const mp=await outraVenda(ana,{meio:"pix_maquininha_indeterminado",valor:7900});
    const pp=await outraVenda(ana,{meio:"pix_maquininha_indeterminado",valor:7900});
    const dono=await naLoja(ids.dono,ids.lojaA);
    await valor(dono,ASSOC,[pg,"pagbank","PIX-PB"]);
    await valor(dono,ASSOC,[mp.pg,"mercado_pago","PIX-MP"]);
    await valor(dono,ASSOC,[pp.pg,"picpay","PIX-PP"]);
    const pbExt=await extrato(dono,"cartao_pagseguro",7900);
    expect(await sugestoes(dono,pbExt.extrato)).toEqual([]);
    const mpExt=await extrato(dono,"pix_mercado_pago",7900);
    expect(await sugestoes(dono,mpExt.extrato)).toMatchObject([{pagamento_id:mp.pg}]);
    const ppExt=await extrato(dono,"pix_picpay",7900);
    expect(await sugestoes(dono,ppExt.extrato)).toMatchObject([{pagamento_id:pp.pg}]);
    expect(await valor(dono,"select public.extrato_conciliar_certas($1) as v",[ppExt.extrato])).toEqual({conciliadas:0});
  });
  it("cancelamento: origem pode ser associada ao pagamento do estorno pendente; débito manual uma vez",async()=>{
    const {venda,pg}=await primeira(NEUTRO);
    const dono=await naLoja(ids.dono,ids.lojaA);
    await valor(dono,"select public.abrir_caixa(10000,$1) as v",[chave("caixa-dono")]);
    expect(await errou(dono,"select public.cancelar_venda($1,'Cancelamento fictício') as v",[venda])).toBeNull();
    const e=(await db.query<{id:string}>("select id from public.estornos_externos where pagamento_id=$1",[pg])).rows[0]!.id;
    const correto=await extrato(dono,"cartao_pagseguro",-7900);
    expect(await sugestoesEstorno(dono,correto.extrato)).toEqual([]);
    expect(await errou(dono,"select public.extrato_casar_estorno($1,$2,false)",[correto.linha,e])).toBe("22023");
    expect(await errou(dono,ASSOC,[pg,"pagbank","ORIGEM-CANCELAMENTO"])).toBeNull();
    expect(await sugestoesEstorno(dono,correto.extrato)).toMatchObject([{estorno_id:e,meio:"cartao_indeterminado"}]);
    expect(await errou(dono,"select public.extrato_casar_estorno($1,$2,false) as v",[correto.linha,e])).toBeNull();
    expect((await db.query("select situacao from public.estornos_externos where id=$1",[e])).rows).toEqual([{situacao:"confirmado"}]);
    expect(await valor(dono,"select public.extrato_casar_estorno($1,$2,false) as v",[correto.linha,e])).toMatchObject({ligada:true,repetida:true});
  });
  it("devolução sem vínculo exato: nem a origem associada de venda autoriza inferir pelo valor",async()=>{
    const {venda,pg,item}=await primeira(NEUTRO);
    const dono=await naLoja(ids.dono,ids.lojaA);
    await valor(dono,ASSOC,[pg,"pagbank","ORIGEM-DEVOLUCAO"]);
    await valor(dono,"select public.abrir_caixa(10000,$1) as v",[chave("caixa")]);
    const {devolucao}=await valor<{devolucao:string}>(dono,"select public.devolver_itens($1,$2::jsonb,$3::jsonb,'Retorno fictício',$4) as v",[venda,JSON.stringify([{item,quantidade:1,condicao:"novo"}]),JSON.stringify([{meio:NEUTRO.meio,valor:7900}]),chave("devolver")]);
    const e=(await db.query<{id:string;pagamento_id:string|null}>("select id,pagamento_id from public.estornos_externos where devolucao_id=$1",[devolucao])).rows[0]!;
    expect(e.pagamento_id).toBeNull();
    const ext=await extrato(dono,"cartao_pagseguro",-7900);
    expect(await sugestoesEstorno(dono,ext.extrato)).toEqual([]);
    expect(await errou(dono,"select public.extrato_casar_estorno($1,$2,false)",[ext.linha,e.id])).toBe("22023");
  });
});
