import { describe, expect, it } from "vitest";
import { lerPrecosDaOra } from "./preco-da-ora";

type Variante = { id:string; sku:string; organizacao_id:string; ativa:boolean; produtos:{tipo:string;ativo:boolean} };
const variante=(i:number,org="rede"):Variante=>({id:`${org}-${i}`,sku:`ATV-${String(i).padStart(6,"0")}`,organizacao_id:org,ativa:true,produtos:{tipo:"ativacao",ativo:true}});
function falso(opcoes:{quantidade?:number;falhaPagina?:number;duplicada?:boolean;rpcRuim?:"duplicado"|"fora"|"falha"|"inseguro"}={}){
 const linhas=Array.from({length:opcoes.quantidade??601},(_,i)=>variante(i));
 linhas.push(variante(0,"outra"),{...variante(999999),ativa:false},{...variante(999998),produtos:{tipo:"recarga",ativo:true}},{...variante(999997),produtos:{tipo:"ativacao",ativo:false}});
 if(opcoes.duplicada)linhas.push({...variante(0),id:"sku-duplicado"});
 const paginas:{de:number;ate:number}[]=[], lotes:{p_variantes:string[];p_unidade:string}[]=[];
 const cliente={
 from:()=>{
  let atuais=linhas;
  const consulta={select:()=>consulta,eq:(campo:string,valor:unknown)=>{atuais=atuais.filter(v=>campo.startsWith("produtos.")?v.produtos[campo.slice(9) as keyof Variante["produtos"]]===valor:v[campo as keyof Variante]===valor);return consulta;},
   like:()=>consulta,order:()=>consulta,range:(de:number,ate:number)=>{
    paginas.push({de,ate});if(opcoes.falhaPagina===paginas.length)return Promise.resolve({data:null,error:{code:"57014"}});
    return Promise.resolve({data:atuais.slice(de,Math.min(ate+1,de+300)),error:null});}};
  return consulta;
 },rpc:async (_nome:string,arg:{p_variantes:string[];p_unidade:string})=>{
  lotes.push(arg);
  const data=arg.p_variantes.filter(id=>id!=="rede-600").map(id=>({variante_id:id,preco_centavos:5490 as number|string}));
  if(opcoes.rpcRuim==="duplicado")data.push(data[0]!);
  if(opcoes.rpcRuim==="fora")data.push({variante_id:"outra-0",preco_centavos:9900});
  if(opcoes.rpcRuim==="inseguro")data[0]!.preco_centavos="9007199254740993";
  return opcoes.rpcRuim==="falha"?{data:null,error:{code:"57014"}}:{data,error:null};
 }};
 return {cliente,paginas,lotes};
}
describe("preço ATV da rede e da unidade autorizada",()=>{
 it("601 variantes mesmo com cap300, 16 RPC de até40, outra rede e inativos fora, ausência legítima sem preço",async()=>{
  const {cliente,paginas,lotes}=falso();
  const r=await lerPrecosDaOra(cliente as never,"loja","rede");
  expect(r?.size).toBe(601);expect(r?.get("000000")).toEqual({variante:"rede-0",preco_centavos:5490});
  expect(r?.get("000600")).toEqual({variante:"rede-600",preco_centavos:null});
  expect(paginas.map(p=>p.de)).toEqual([0,300,600,601]);
  expect(lotes).toHaveLength(16);expect(lotes.every(l=>l.p_variantes.length<=40&&l.p_unidade==="loja"&&l.p_variantes.every(id=>id.startsWith("rede-")))).toBe(true);
 });
 it("sem lista parcial se a segunda página falha, há SKU duplicado ou excede teto",async()=>{
  for(const opcoes of [{falhaPagina:2},{duplicada:true},{quantidade:5001}]){
   const {cliente,lotes}=falso(opcoes);expect(await lerPrecosDaOra(cliente as never,"loja","rede")).toBeNull();expect(lotes).toEqual([]);
  }
 });
 it("RPC com resultado repetido, fora do lote, inválido ou falho não mostra preço enganoso",async()=>{
  for(const rpcRuim of ["duplicado","fora","falha","inseguro"] as const){
   const {cliente}=falso({rpcRuim});expect(await lerPrecosDaOra(cliente as never,"loja","rede")).toBeNull();
  }
 });
});
