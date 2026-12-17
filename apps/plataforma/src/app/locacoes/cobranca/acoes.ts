"use server";
import {redirect} from "next/navigation";
import {obterSessao} from "../../../lib/acesso/sessao";
import {ehUuid} from "../../../lib/acesso/regras";
const rota="/locacoes/cobranca";
const resultados:Record<string,string>={contato:"Contato realizado",sem_resposta:"Sem resposta",promessa:"Promessa de pagamento",contestacao:"Dívida contestada"};

export async function registrar(form:FormData){

  const campo=(k:string)=>String(form.get(k)??"");
  const p_parcela=campo("parcela"),p_chave=campo("chave"),p_retorno=campo("retorno"),p_resultado=campo("resultado");
  const p_contatos=Number(campo("contatos"));
  if(!ehUuid(p_parcela)||!ehUuid(p_chave)||!Object.hasOwn(resultados,p_resultado)||!/^\d{4}-\d{2}-\d{2}$/.test(p_retorno)
    ||!campo("contatos")||!Number.isSafeInteger(p_contatos)||p_contatos<0) redirect(rota+"?aviso=erro");
  const {supabase,situacao}=await obterSessao({exigirLoja:true});
  if(campo("loja")!==situacao.unidade_id)redirect(rota+"?aviso=atualizar");
  const {error}=await supabase.rpc("cobranca_registrar",{p_origem:campo("origem"),p_parcela,p_chave,p_contatos,p_resultado,p_retorno});
  redirect(rota+"?aviso="+(!error?"ok":error.code==="55000"?"atualizar":"erro"));
}
