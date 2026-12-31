import type { PGlite } from "@electric-sql/pglite";
import { afterAll,afterEach,beforeAll,beforeEach,expect,it } from "vitest";
import { comoUsuario,criarBanco } from "./banco-de-teste";
import { ids,montarCenario } from "./cenario";
let db:PGlite;
const conta="11111111-0000-4000-8000-000000000001", a="33333333-0000-4000-8000-000000000001", b="33333333-0000-4000-8000-000000000002";
const refA="APPLE-PRIVADO-A",refB="APPLE-PRIVADO-B";
const preparar="select public.mdm_apple_worker_preparar($1,$2,$3) v";
const concluir="select public.mdm_apple_worker_concluir($1,$2,$3,$4,$5::jsonb) v";
async function servico<T>(sql:string,p:unknown[]){await db.exec("set local role service_role");try{return (await db.query<{v:T}>(sql,p)).rows[0]?.v;}finally{await db.exec("reset role");}}
async function pre(unidade=ids.lojaA){return servico<{rodada:string;vinculos:unknown[]} | null>(preparar,[ids.organizacao,conta,unidade]);}
const resultado=(id:string)=>JSON.stringify([{ativoId:id,inscricaoReportada:true,supervisionado:true}]);
const fechar=(rodada:string,p=resultado(a),unidade=ids.lojaA)=>servico<boolean>(concluir,[ids.organizacao,conta,unidade,rodada,p]);
let n=0;
async function ler(usuario:string,unidade:string,ativos:string[]){
 const s={usuario,sessao:`aa790000-0000-4000-8000-${String(++n).padStart(12,"0")}`};
 await comoUsuario(db,s,()=>db.query("select public.selecionar_unidade($1)",[unidade]));
 return comoUsuario(db,s,async()=>{await db.exec("savepoint tentativa");try{return (await db.query<{v:unknown}>("select public.mdm_apple_leituras($1,$2::uuid[]) v",[unidade,ativos])).rows[0]?.v;}
 catch(e){await db.exec("rollback to savepoint tentativa");return (e as {code:string}).code;}finally{await db.exec("release savepoint tentativa");}},{criarSessao:false});
}
async function configurar(){
 await db.query(`insert into privado.mdm_apple_contas(id,organizacao_id,autoridade_id,ativa,corporativa_confirmada,consulta_confirmada,autorizada_em,autorizacao_expira_em)
 select $1,organizacao_id,id,true,true,true,now()-interval '1 minute',now()+interval '1 day' from public.vinculos
 where usuario_id=$2 and organizacao_id=$3 and papel='dono' and escopo='organizacao' limit 1`,[conta,ids.dono,ids.organizacao]);
 for(const [id,unidade,ref] of [[a,ids.lojaA,refA],[b,ids.lojaB,refB]])
  await db.query("insert into privado.mdm_apple_vinculos(ativo_id,conta_id,organizacao_id,unidade_id,referencia,confirmado_em) values($1,$2,$3,$4,$5,now())",[id,conta,ids.organizacao,unidade,ref]);
}
beforeAll(async()=>{db=await criarBanco();await montarCenario(db);},120000);
beforeEach(async()=>{
 await db.exec("begin");
 for(const [id,unidade,codigo] of [[a,ids.lojaA,"APPLE-A"],[b,ids.lojaB,"APPLE-B"]])
  await db.query("insert into public.mdm_ativos(id,organizacao_id,unidade_id,patrimonio,plataforma,termo_referencia,declaracao_corporativa,chave,registrado_por) values($1,$2,$3,$4,'apple','TERMO-TESTE',true,$1::uuid::text,$5)",[id,ids.organizacao,unidade,codigo,ids.dono]);
});
afterEach(async()=>{await db.exec("rollback");});
afterAll(async()=>{await db?.close();});
it("sem configuração não cria rodada e tela não afirma inscrição",async()=>{
 expect(await pre()).toBeNull();
 expect(await ler(ids.dono,ids.lojaA,[a])).toEqual([]);
 expect((await db.query("select count(*)::int n from privado.mdm_apple_rodadas")).rows).toEqual([{n:0}]);
});
it("prévia serviço contém vínculo exato da rede; grava somente a projeção da unidade e lê por operador autorizado",async()=>{
 await configurar();const p=await pre();expect(p?.vinculos).toHaveLength(2);expect(JSON.stringify(p)).toContain(refA);
 expect(await fechar(p!.rodada,resultado(b))).toBe(false);
 expect(await fechar(p!.rodada)).toBe(true);expect(await fechar(p!.rodada)).toBe(false);
 const l=await ler(ids.dono,ids.lojaA,[a]);expect(l).toEqual([{ativoId:a,inscricaoReportada:true,supervisionado:true,lidaEm:expect.any(String)}]);
 expect(JSON.stringify(l)).not.toContain(refA);expect(JSON.stringify(l)).not.toContain(b);
 expect(await ler(ids.gerenteB,ids.lojaB,[b])).toEqual([]);
 expect(await ler(ids.dono,ids.lojaA,[b])).toBe("22023");
 expect(await ler(ids.vendedorA,ids.lojaA,[a])).toBe("42501");
 const q=await pre(ids.lojaB);expect(await fechar(q!.rodada,resultado(b),ids.lojaB)).toBe(true);
 expect(await ler(ids.gerenteB,ids.lojaB,[b])).toEqual([{ativoId:b,inscricaoReportada:true,supervisionado:true,lidaEm:expect.any(String)}]);
});
it("alteração de vínculo ABA ou revogação não reexpõe uma leitura anterior nem conclui tentativa obsoleta",async()=>{
 await configurar();const p=await pre();expect(await fechar(p!.rodada)).toBe(true);const q=await pre();
 await db.query("update privado.mdm_apple_vinculos set referencia='OUTRA-PRIVADA' where ativo_id=$1",[a]);
 await db.query("update privado.mdm_apple_vinculos set referencia=$2 where ativo_id=$1",[a,refA]);
 expect(await fechar(q!.rodada)).toBe(false);expect(await ler(ids.dono,ids.lojaA,[a])).toEqual([]);
 const r=await pre();await db.query("update privado.mdm_apple_contas set ativa=false where id=$1",[conta]);
 expect(await fechar(r!.rodada)).toBe(false);expect(await pre()).toBeNull();
 await db.query("update privado.mdm_apple_contas set ativa=true where id=$1",[conta]);
 expect(await fechar(r!.rodada)).toBe(false);expect(await ler(ids.dono,ids.lojaA,[a])).toEqual([]);
});
it("prazo expirado, campos extras e rodada de outra org não gravam",async()=>{
 await configurar();const p=await pre();
 expect(await fechar(p!.rodada,JSON.stringify([{ativoId:a,inscricaoReportada:true,supervisionado:true,referencia:refA}]))).toBe(false);
 expect(await servico(concluir,[ids.outraOrganizacao,conta,ids.lojaA,p!.rodada,resultado(a)])).toBe(false);
 await db.query("update privado.mdm_apple_rodadas set expira_em=clock_timestamp()-interval '1 second' where id=$1",[p!.rodada]);
 expect(await fechar(p!.rodada)).toBe(false);expect(await ler(ids.dono,ids.lojaA,[a])).toEqual([]);
});
it("privacidade e ACL: serviço não lê tabelas privadas e authenticated não prepara",async()=>{
 await configurar();
 for(const [role,sql] of [["service_role","select * from privado.mdm_apple_vinculos"],["authenticated",preparar],["anon",preparar]] as const){
  await db.exec("savepoint acl");try{await db.exec("set local role "+role);await expect(db.query(sql,sql===preparar?[ids.organizacao,conta,ids.lojaA]:[])).rejects.toMatchObject({code:"42501"});}
  finally{await db.exec("rollback to savepoint acl; release savepoint acl");}
 }
});


it("perda e retorno da permissão Dono não revivem rodada nem leitura anterior",async()=>{
 await configurar();const p=await pre();expect(await fechar(p!.rodada)).toBe(true);const q=await pre();
 await db.exec("delete from public.papel_permissoes where papel='dono' and permissao='mdm.cadastrar'");
 expect(await pre()).toBeNull();expect(await fechar(q!.rodada)).toBe(false);
 await db.exec("insert into public.papel_permissoes(papel,permissao) values('dono','mdm.cadastrar')");
 expect(await fechar(q!.rodada)).toBe(false);expect(await ler(ids.dono,ids.lojaA,[a])).toEqual([]);
});
