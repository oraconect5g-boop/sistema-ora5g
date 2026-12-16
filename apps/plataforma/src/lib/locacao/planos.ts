import type { obterSessao } from "../acesso/sessao";
import { ehUuid } from "../acesso/regras";
import { ehObjeto,booleano,inteiro,inteiroOuNulo,texto,textoOuNulo,type Leitura } from "../leitura-do-banco";
import { RespostaInesperada } from "../financeiro/painel";
type Cliente=Awaited<ReturnType<typeof obterSessao>>["supabase"];
export function lerPlanos(dado:unknown){
  if(!Array.isArray(dado)||!dado.every(ehObjeto))throw new RespostaInesperada("locacao_planos");
  const r=dado.map(p=>{
    const id=texto(p,"id"),variante=texto(p,"variante_id"),modalidade=textoOuNulo(p,"compra_modalidade"),compra=inteiroOuNulo(p,"compra_centavos");
    const mensalidade=inteiro(p,"valor_mensal_centavos"),prazo=inteiro(p,"prazo_meses"),caucao=inteiro(p,"caucao_centavos"),multa=inteiro(p,"multa_bp"),juros=inteiro(p,"juros_mes_bp");
    if(!ehUuid(id)||!ehUuid(variante)||mensalidade<1000||mensalidade>2000000||prazo<3||prazo>36||caucao<0||caucao>2000000||multa<0||multa>200||juros<0||juros>100||
      (modalidade===null)!==(compra===null)||modalidade!==null&&!["incluido_na_ultima","residual_separado"].includes(modalidade)||compra!==null&&(compra<0||compra>2000000||modalidade==="residual_separado"&&compra===0||modalidade==="incluido_na_ultima"&&compra>mensalidade))throw new RespostaInesperada("plano");
    return {id,variante,nome:texto(p,"nome"),aparelho:texto(p,"variante_nome"),mensalidade,prazo,caucao,multa,juros,versao:texto(p,"versao_contrato"),ativo:booleano(p,"ativo"),modalidade,compra};
  });
  if(new Set(r.map(p=>p.id)).size!==r.length)throw new RespostaInesperada("plano_duplicado");
  return r;
}
export type PlanoLocacao=ReturnType<typeof lerPlanos>[number];
export async function consultarPlanos(supabase:Cliente,ativos:boolean):Promise<Leitura<PlanoLocacao[]>>{
  const r=await supabase.rpc("locacao_planos",{p_somente_ativos:ativos});
  if(r.error)return {estado:["PGRST202","42883"].includes(r.error.code)?"indisponivel":"falha"};
  try{const dados=lerPlanos(r.data);if(ativos&&dados.some(p=>!p.ativo))throw new RespostaInesperada("plano_inativo");return {estado:"ok",dados};}catch{return {estado:"falha"};}
}
