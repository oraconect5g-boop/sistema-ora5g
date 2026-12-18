import type { obterSessao } from "../acesso/sessao";
import { ehUuid } from "../acesso/regras";
import { ehObjeto,contagem,inteiro,texto,type Leitura } from "../leitura-do-banco";
import { RespostaInesperada } from "../financeiro/painel";
type Cliente=Awaited<ReturnType<typeof obterSessao>>["supabase"];
export const GRUPOS={
  recebido_no_mes:"Parcelas pagas registradas neste mês",
  a_vencer_30_dias:"A vencer em até 30 dias",
  a_vencer_depois:"A vencer depois de 30 dias",
  vencido_ate_5_dias:"Vencido de 1 a 5 dias",
  vencido_6_a_15_dias:"Vencido de 6 a 15 dias",
  vencido_16_a_30_dias:"Vencido de 16 a 30 dias",
  vencido_mais_de_30_dias:"Vencido há mais de 30 dias",
} as const;
type Grupo=keyof typeof GRUPOS;
export function lerCarteira(dado:unknown,unidade?:string){
  if(!Array.isArray(dado)||!dado.every(ehObjeto))throw new RespostaInesperada("locacao_carteira");
  const linhas=dado.map(l=>{
    const id=texto(l,"unidade_id"),nome=texto(l,"unidade_nome"),grupo=texto(l,"grupo"),quantidade=contagem(l,"quantidade"),valor=inteiro(l,"valor_centavos");
    if(!ehUuid(id)||unidade&&id!==unidade||!Object.hasOwn(GRUPOS,grupo)||quantidade<1||valor<=0)throw new RespostaInesperada("carteira");
    return {id,nome,grupo:grupo as Grupo,quantidade,valor};
  });
  if(new Set(linhas.map(l=>l.id+":"+l.grupo)).size!==linhas.length)throw new RespostaInesperada("carteira_duplicada");
  const nomes=new Map<string,string>();
  for(const l of linhas){if(nomes.has(l.id)&&nomes.get(l.id)!==l.nome)throw new RespostaInesperada("carteira_loja");nomes.set(l.id,l.nome);}
  const resumo=(Object.keys(GRUPOS) as Grupo[]).map(grupo=>{
    const ls=linhas.filter(l=>l.grupo===grupo);
    const quantidade=ls.reduce((s,l)=>s+l.quantidade,0),valor=ls.reduce((s,l)=>s+l.valor,0);
    if(!Number.isSafeInteger(quantidade)||!Number.isSafeInteger(valor))throw new RespostaInesperada("carteira_total");
    return {grupo,quantidade,valor};
  });
  const vencidas=resumo.filter(l=>l.grupo.startsWith("vencido_"));
  const atraso={quantidade:vencidas.reduce((s,l)=>s+l.quantidade,0),valor:vencidas.reduce((s,l)=>s+l.valor,0)};
  if(!Number.isSafeInteger(atraso.quantidade)||!Number.isSafeInteger(atraso.valor))throw new RespostaInesperada("carteira_atraso");
  return {linhas,resumo,atraso};
}
export type Carteira=ReturnType<typeof lerCarteira>;
export async function consultarCarteira(supabase:Cliente,unidade?:string):Promise<Leitura<Carteira>>{
  const r=await supabase.rpc("locacao_carteira",unidade?{p_unidade:unidade}:{});
  if(r.error)return {estado:["PGRST202","42883"].includes(r.error.code)?"indisponivel":"falha"};
  try{return {estado:"ok",dados:lerCarteira(r.data,unidade)};}catch{return {estado:"falha"};}
}
