// Leitura fictícia por rede/tipo com teto PostgREST menor que a página solicitada.
import { describe, expect, it } from "vitest";
import { lerReferenciasDaNogle, type ReferenciaDaNogle } from "./referencias";

const CIDADES: ReferenciaDaNogle[] = Array.from({length:2500},(_,i)=>({tipo:"cidade",codigo:String(10_000+i),nome:`Cidade ${String(i).padStart(4,"0")}`,uf:"PR",valor_centavos:null}));
const PLANOS: ReferenciaDaNogle[] = [{tipo:"plano",codigo:"1718",nome:"10 GB",uf:null,valor_centavos:5490}];
const DDDS: ReferenciaDaNogle[] = [{tipo:"ddd",codigo:"41",nome:"41",uf:"PR",valor_centavos:null}];
type Linha=ReferenciaDaNogle&{organizacao_id:string;ativo:boolean};

function supabaseFalso(opcoes:{falharNa?:number; cidades?:number; duplicada?:boolean}={}){
 const pedidos:{tipo:unknown;org:unknown;de:number;ate:number}[]=[];
 const cidades=opcoes.cidades===undefined?CIDADES:Array.from({length:opcoes.cidades},(_,i)=>({...CIDADES[0]!,codigo:String(i)}));
 const todas:Linha[]=[...cidades,...PLANOS,...DDDS].map(l=>({...l,organizacao_id:"rede",ativo:true}));
 todas.push({...PLANOS[0]!,organizacao_id:"outra",ativo:true,nome:"OUTRA REDE",valor_centavos:9900});
 if(opcoes.duplicada)todas.push({...PLANOS[0]!,organizacao_id:"rede",ativo:true});
 const cliente={from:()=>{
  let linhas=todas;let tipo:unknown;let org:unknown;
  const q={select:()=>q,eq:(campo:keyof Linha,valor:unknown)=>{if(campo==="tipo")tipo=valor;if(campo==="organizacao_id")org=valor;linhas=linhas.filter(l=>l[campo]===valor);return q;},order:()=>q,
   range:(de:number,ate:number)=>{pedidos.push({tipo,org,de,ate});if(opcoes.falharNa===pedidos.length)return Promise.resolve({data:null,error:{code:"57014"}});
    return Promise.resolve({data:linhas.slice(de,Math.min(ate+1,de+400)),error:null});}};
  return q;
 }};
 return {cliente,pedidos};
}
describe("referências completas por tipo e rede",()=>{
 it("cap 400: 2500 cidades não escondem nenhuma lista nem misturam o plano de outra rede",async()=>{
  const {cliente,pedidos}=supabaseFalso();
  const listas=await lerReferenciasDaNogle(cliente as never,"rede",["plano","cidade","ddd"]);
  expect(listas?.cidade).toEqual(CIDADES);expect(listas?.plano).toEqual(PLANOS);expect(listas?.ddd).toEqual(DDDS);
  expect(pedidos.every(p=>p.org==="rede")).toBe(true);
  expect(pedidos.filter(p=>p.tipo==="cidade").map(p=>p.de)).toEqual([0,400,800,1200,1600,2000,2400,2500]);
  expect(pedidos.filter(p=>p.tipo==="plano").map(p=>p.de)).toEqual([0,1]);
 });
 it("falha intermediária, duplicata ou teto excedido não viram lista parcial",async()=>{
  for(const opcoes of [{falharNa:3},{duplicada:true},{cidades:20001}]){
   const {cliente}=supabaseFalso(opcoes);
   expect(await lerReferenciasDaNogle(cliente as never,"rede",["cidade","plano"])).toBeNull();
  }
 });
});
