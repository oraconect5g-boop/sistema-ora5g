"use server";
import { redirect } from "next/navigation";
import { obterSessao } from "../../lib/acesso/sessao";
import { permite } from "../../lib/acesso/molde";
import { lerAtivoMdm,lerCadastroMdm } from "./regras";

export async function cadastrarMdm(_estado:{erro:string},f:FormData):Promise<{erro:string}>{
  const sessao=await obterSessao({exigirLoja:true});
  if(!permite(sessao,"mdm.cadastrar"))return {erro:"Cadastro não autorizado."};
  const dados=lerCadastroMdm(f);
  if(!dados)return {erro:"Confira o código patrimonial interno (não use CPF ou IMEI), a plataforma e a declaração corporativa."};
  if(dados.p_unidade_esperada!==sessao.situacao.unidade_id)return {erro:"A loja do turno mudou. Reabra o cadastro na loja correta."};
  const r=await sessao.supabase.rpc("mdm_registrar_ativo",dados);
  if(r.error){
    if(r.error.code==="42501")return {erro:"A loja do turno ou a autorização mudou. Reabra o cadastro na loja correta."};
    if(r.error.code==="23505")return {erro:"Patrimônio já registrado. Consulte a lista."};
    if(r.error.code==="OR004")return {erro:"Cadastro já utilizado com outros dados. Consulte a lista antes de reenviar."};
    return {erro:"Não foi possível confirmar o cadastro. Consulte a lista antes de reenviar."};
  }
  const ativo=lerAtivoMdm(r.data);
  if(!ativo||ativo.patrimonio!==dados.p_patrimonio||ativo.plataforma!==dados.p_plataforma)return {erro:"Resposta não confirmada. Consulte a lista antes de reenviar."};
  redirect("/mdm");
}
