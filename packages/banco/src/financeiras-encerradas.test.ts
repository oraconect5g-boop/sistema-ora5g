// Transição de escopo: dados legados sintéticos anteriores à migração, guardas atuais e reversão.
import type { PGlite } from "@electric-sql/pglite";
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from "vitest";
import { comoUsuario, criarBanco, migrations, reversao, type Sessao } from "./banco-de-teste";
import { ids, montarCenario } from "./cenario";
import { cat, itens, montarCatalogo } from "./cenario-catalogo";

const migracao = migrations().find(m => m.nome.endsWith("_financeiras_encerradas.sql"))!;
let db: PGlite;
let n=0;
const chave = () => "retirada-financeiras:"+ ++n;
beforeAll(async () => { db=await criarBanco({antesDe:migracao.nome}); await montarCenario(db); await montarCatalogo(db); });
beforeEach(async () => { await db.exec("begin"); });
afterEach(async () => { await db.exec("rollback"); });
afterAll(async () => { await db.close(); });
async function loja(usuario:string): Promise<Sessao> {
 const s={usuario,sessao:"79000000-0000-4000-8000-"+String(++n).padStart(12,"0")};
 await comoUsuario(db,s,()=>db.query("select public.selecionar_unidade($1)",[ids.lojaA])); return s;
}
const valor = <T>(s:Sessao,sql:string,params:unknown[]=[]) => comoUsuario(db,s,async()=> (await db.query<{v:T}>(sql,params)).rows[0]?.v as T);
const recusa = (s:Sessao,sql:string,params:unknown[]) => comoUsuario(db,s,async()=>{
 await db.exec("savepoint tentativa");
 try { await db.query(sql,params); await db.exec("release savepoint tentativa"); return null; }
 catch(e){ await db.exec("rollback to savepoint tentativa"); await db.exec("release savepoint tentativa"); return (e as {code?:string}).code; }
});
const CONCLUIR="select public.concluir_venda($1,$2::jsonb,$3::jsonb,$4) as v";
const cliente=JSON.stringify({nome:"Cliente Fictício",email:"teste@teste.invalid"});
const pagamento=(meio:string)=>JSON.stringify([{meio,valor:149900,entrada:20000,meio_entrada:"dinheiro",parcelas:12}]);
async function venda(s:Sessao,item:string){
 const v=await valor<string>(s,"select public.criar_venda($1) as v",[chave()]);
 await valor(s,"select public.adicionar_item($1,$2,$3,1,$4) as v",[v,cat.aparelho,item,chave()]);return v;
}
it("recusa novas PayJoy e Aiva sem lançar venda, recebível ou baixa; mantém venda comum",async()=>{
 await db.exec(migracao.sql);
 const ana=await loja(ids.vendedorA);
 await valor(ana,"select public.abrir_caixa(10000,$1) as v",[chave()]);
 const v=await venda(ana,itens.a1);
 for(const meio of ["payjoy","aiva"]) expect(await recusa(ana,CONCLUIR,[v,pagamento(meio),cliente,chave()])).toBe("OR093");
 expect((await db.query("select situacao from public.vendas where id=$1",[v])).rows).toEqual([{situacao:"rascunho"}]);
 expect((await db.query("select id from public.venda_pagamentos where venda_id=$1",[v])).rows).toEqual([]);
 expect((await db.query("select id from public.contas_a_receber where venda_id=$1",[v])).rows).toEqual([]);
 expect((await db.query("select em_estoque from public.itens_serializados where id=$1",[itens.a1])).rows).toEqual([{em_estoque:true}]);
 expect(await valor(ana,CONCLUIR,[v,JSON.stringify([{meio:"dinheiro",valor:149900}]),cliente,chave()])).toMatchObject({total:149900,repetida:false});
});
it.each(["payjoy","aiva"])("preserva reenvio, consulta e cancelamento da venda %s anterior à migração",async(meio)=>{
 const ana=await loja(ids.vendedorA), dono=await loja(ids.dono);
 await valor(ana,"select public.abrir_caixa(10000,$1) as v",[chave()]);
 const v=await venda(ana,itens.a1), k=chave(), args=[v,pagamento(meio),cliente,k];
 const antes=await valor<{venda:string;numero:number}>(ana,CONCLUIR,args);
 const repeticaoAnterior=await valor(ana,CONCLUIR,args);
 expect(repeticaoAnterior).toMatchObject({venda:antes.venda,numero:antes.numero,repetida:true});
 await db.exec(migracao.sql);
 expect(await valor(ana,CONCLUIR,args)).toEqual(repeticaoAnterior);
 const recebiveis=await db.query("select devedor,situacao from public.contas_a_receber where venda_id=$1",[v]);
 expect(recebiveis.rows).toEqual([{devedor:meio,situacao:"aberta"}]);
 await valor(dono,"select public.abrir_caixa(50000,$1) as v",[chave()]);
 expect(await valor(dono,"select public.cancelar_venda($1,'Cancelamento histórico sintético') as v",[v])).toBe(true);
 expect((await db.query("select situacao from public.contas_a_receber where venda_id=$1",[v])).rows).toEqual([{situacao:"cancelada"}]);
 expect((await db.query("select meio,situacao from public.estornos_externos where venda_id=$1",[v])).rows).toEqual([{meio,situacao:"pendente"}]);
});
it.each(["payjoy","aiva"])("concilia o repasse legado %s depois da migração sem duplicar",async(meio)=>{
 const ana=await loja(ids.vendedorA), dono=await loja(ids.dono);
 await valor(ana,"select public.abrir_caixa(10000,$1) as v",[chave()]);
 const v=await venda(ana,itens.a1);
 await valor(ana,CONCLUIR,[v,pagamento(meio),cliente,chave()]);
 await db.exec(migracao.sql);
 const [conta]=(await db.query<{id:string}>("select id from public.contas_a_receber where venda_id=$1",[v])).rows;
 const hoje=new Intl.DateTimeFormat("en-CA",{timeZone:"America/Sao_Paulo"}).format(new Date());
 const repasse="select public.financeira_registrar_repasse($1::uuid,$2::text,$3::bigint,$4::date,$5::bigint,$6::uuid) as v";
 const args=[conta!.id,"REPASSE-SINTETICO",125000,hoje,4900,"79000000-0000-4000-8000-000000000099"];
 expect(await recusa(ana,repasse,args)).toBe("P0002");
 expect(await valor(dono,repasse,args)).toBe(true);
 expect(await valor(dono,repasse,args)).toBe(false);
 expect((await db.query("select situacao,valor_recebido_centavos::int from public.contas_a_receber where id=$1",[conta!.id])).rows).toEqual([{situacao:"recebida",valor_recebido_centavos:125000}]);
});
it("a reversão restaura a função anterior e não altera dados",async()=>{
 await db.exec(migracao.sql);
 await db.exec(reversao(migracao.nome));
 const ana=await loja(ids.vendedorA);
 await valor(ana,"select public.abrir_caixa(10000,$1) as v",[chave()]);
 const v=await venda(ana,itens.a1);
 expect(await valor(ana,CONCLUIR,[v,pagamento("aiva"),cliente,chave()])).toMatchObject({total:149900});
});
