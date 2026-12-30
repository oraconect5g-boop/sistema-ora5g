import { expect, it, vi } from "vitest";
import { lerEscopoConnect, lerHabilitacoesDaNogle } from "./escopo";
const loja={id:"loja",organizacao_id:"rede",status:"ativa"};
function sessao(linhas:unknown[],situacao:Record<string,unknown>={},erro:null|{code:string}=null){
 const filtros:unknown[][]=[];
 const q={select:()=>q,eq:(c:string,v:unknown)=>{filtros.push([c,v]);return q;},limit:async(n:number)=>{filtros.push(["limit",n]);return {data:linhas,error:erro};}};
 const from=vi.fn(()=>q);
 return {s:{situacao:{unidade_id:"loja",usuario_ativo:true,sessao_no_turno:true,...situacao},supabase:{from}},filtros,from};
}
it("escopo somente da unidade ativa do turno; recusa resposta ambígua, stale e outro escopo",async()=>{
 const valida=sessao([loja]);expect(await lerEscopoConnect(valida.s as never)).toEqual({unidade:"loja",organizacao:"rede"});
 expect(valida.filtros).toEqual([["id","loja"],["status","ativa"],["limit",2]]);
 for(const linhas of [[],[loja,loja],[{...loja,id:"outra"}],[{...loja,status:"inativa"}],[{...loja,organizacao_id:null}]]){
  expect(await lerEscopoConnect(sessao(linhas).s as never)).toBeNull();
 }
 expect(await lerEscopoConnect(sessao([loja],{},{code:"42501"}).s as never)).toBeNull();
 for(const dados of [{usuario_ativo:false},{sessao_no_turno:false},{unidade_id:null}]){
  const x=sessao([loja],dados);expect(await lerEscopoConnect(x.s as never)).toBeNull();expect(x.from).not.toHaveBeenCalled();
 }
});
it("habilitação da outra rede ou duplicata nunca entra no mapa",async()=>{
 const h={organizacao_id:"rede",tipo:"ativacao",habilitada:false};
 const ler=async(data:unknown[])=>lerHabilitacoesDaNogle({from:()=>({select:()=>({eq:async()=>({data,error:null})})})} as never,"rede");
 expect(await ler([h])).toEqual([h]);
 expect(await ler([h,{...h,organizacao_id:"outra",habilitada:true}])).toBeNull();
 expect(await ler([h,{...h,habilitada:true}])).toBeNull();
});
