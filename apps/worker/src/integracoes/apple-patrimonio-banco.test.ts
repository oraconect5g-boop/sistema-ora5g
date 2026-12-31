import { expect,it,vi } from "vitest";
import { criarBanco,comoUsuario } from "../../../../packages/banco/src/banco-de-teste";
import { ids,montarCenario } from "../../../../packages/banco/src/cenario";
import { rodadaApplePatrimonial } from "./apple-patrimonio";
import { bancoApplePatrimonial } from "../supabase";
const conta="11111111-0000-4000-8000-000000000001",a="33333333-0000-4000-8000-000000000001",b="33333333-0000-4000-8000-000000000002";
const refA="APPLE-PRIVADO-A",refB="APPLE-PRIVADO-B";
it("ponte worker real → RPC efêmera → leitura autorizada, sem referências expostas",async()=>{
 const db=await criarBanco();try{
 await montarCenario(db);
 for(const [id,unidade,codigo] of [[a,ids.lojaA,"APPLE-A"],[b,ids.lojaB,"APPLE-B"]])
  await db.query("insert into public.mdm_ativos(id,organizacao_id,unidade_id,patrimonio,plataforma,termo_referencia,declaracao_corporativa,chave,registrado_por) values($1,$2,$3,$4,'apple','TERMO-TESTE',true,$1::uuid::text,$5)",[id,ids.organizacao,unidade,codigo,ids.dono]);
 await db.query(`insert into privado.mdm_apple_contas(id,organizacao_id,autoridade_id,ativa,corporativa_confirmada,consulta_confirmada,autorizada_em,autorizacao_expira_em)
 select $1,organizacao_id,id,true,true,true,now()-interval '1 minute',now()+interval '1 day' from public.vinculos where usuario_id=$2 and organizacao_id=$3 and papel='dono' and escopo='organizacao' limit 1`,[conta,ids.dono,ids.organizacao]);
 for(const [id,unidade,ref] of [[a,ids.lojaA,refA],[b,ids.lojaB,refB]])
  await db.query("insert into privado.mdm_apple_vinculos(ativo_id,conta_id,organizacao_id,unidade_id,referencia,confirmado_em) values($1,$2,$3,$4,$5,now())",[id,conta,ids.organizacao,unidade,ref]);
 const fatos=async()=> (await db.query("select (select count(*) from public.estoque_movimentos) estoque,(select count(*) from public.locacao_contratos) locacao,(select count(*) from public.vendas) vendas,(select count(*) from public.connect_operacoes) connect")).rows;
 const antes=await fatos();
 const rpc=vi.fn(async(nome:string,p:Record<string,unknown>)=>{
  const args=[p.p_organizacao,p.p_conta,p.p_unidade];
  await db.exec("set role service_role");
  try {
   const r=nome==="mdm_apple_worker_preparar"?await db.query<{v:unknown}>("select public.mdm_apple_worker_preparar($1,$2,$3) v",args)
    :await db.query<{v:unknown}>("select public.mdm_apple_worker_concluir($1,$2,$3,$4,$5::jsonb) v",[...args,p.p_rodada,JSON.stringify(p.p_resultado)]);
   return {error:null,data:r.rows[0]?.v};
  }finally{await db.exec("reset role");}
 });
 const base="https://api-business.apple.com/v1/mdmDevices";
 const f=vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json({
  data:[refA,refB].map(id=>({id,type:"mdmDevices",attributes:{productFamily:"PRODUCT_FAMILY_IPHONE"}})),
  links:{self:base},meta:{paging:{total:2}}}))
  .mockResolvedValueOnce(Response.json({data:{id:refA,type:"mdmDeviceDetails",attributes:{platform:"PLATFORM_IOS"}},links:{self:base+"/"+refA+"/details"}}))
  .mockResolvedValueOnce(Response.json({data:{id:refB,type:"mdmDeviceDetails",attributes:{platform:"PLATFORM_IOS"}},links:{self:base+"/"+refB+"/details"}}));
 expect(await rodadaApplePatrimonial(bancoApplePatrimonial({rpc} as never),{organizacao:ids.organizacao,conta,unidade:ids.lojaA},
  {habilitado:true,contaConfirmada:conta,tokenDeAcesso:"TOKEN-FICTICIO"},f)).toBe("registrado");
 expect(f.mock.calls.map(([,i])=>i?.method)).toEqual(["GET","GET","GET"]);
 expect(rpc.mock.calls.map(([nome])=>nome)).toEqual(["mdm_apple_worker_preparar","mdm_apple_worker_concluir"]);
 const sessao={usuario:ids.dono,sessao:"44444444-0000-4000-8000-000000000001"};
 await comoUsuario(db,sessao,()=>db.query("select public.selecionar_unidade($1)",[ids.lojaA]));
 const l=await comoUsuario(db,sessao,async()=> (await db.query<{v:unknown}>("select public.mdm_apple_leituras($1,$2::uuid[]) v",[ids.lojaA,[a]])).rows[0]?.v,{criarSessao:false});
 expect(l).toEqual([{ativoId:a,inscricaoReportada:true,supervisionado:null,lidaEm:expect.any(String)}]);
 expect(JSON.stringify(l)).not.toContain(refA);expect(JSON.stringify(l)).not.toContain(refB);
 expect(await fatos()).toEqual(antes);
 }finally{await db.close();}
},120000);
