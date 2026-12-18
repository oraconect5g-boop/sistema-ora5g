"use server";
import { redirect } from "next/navigation";
import { lerReais } from "@ora5g/dominio";
import { obterSessao } from "../../../lib/acesso/sessao";
import { ehUuid } from "../../../lib/acesso/regras";
export async function registrarCredito(form:FormData){
  const cliente=form.get("cliente"),loja=form.get("loja");
  if(!ehUuid(cliente)||!ehUuid(loja)) redirect("/clientes");

  const sessao=await obterSessao({exigirLoja:true});
  const destino="/clientes/"+cliente+"?credito=";
  if(sessao.situacao.unidade_id!==loja||form.get("confirmar")!=="sim")redirect(destino+"erro#credito");
  const campo=(k:string)=>String(form.get(k)??"").trim();
  const parcela=campo("parcela");
  if(parcela){
    if(!ehUuid(parcela))redirect(destino+"erro#credito");
    const r=await sessao.supabase.rpc("credito_confirmar_quitacao",{p_cliente:cliente,p_parcela:parcela,p_comprovante:campo("comprovante"),p_data:campo("data")});
    redirect(destino+(r.error?"erro":"quitada")+"#credito");
  }
  const valores=form.getAll("valor"),datas=form.getAll("vencimento");
  if(!datas.length||valores.length!==datas.length)redirect(destino+"erro#credito");
  let parcelas;
  try {
    parcelas=datas.map((d,i)=>({vencimento:String(d),centavos:lerReais(String(valores[i]).trim())}));
  }catch{redirect(destino+"erro#credito");}
  if(parcelas.some(p=>!Number.isSafeInteger(p.centavos)||p.centavos<=0))redirect(destino+"erro#credito");
  const r=await sessao.supabase.rpc("credito_cadastrar",{p_cliente:cliente,p_assinatura:campo("data"),p_referencia:campo("referencia"),p_parcelas:parcelas});
  redirect(destino+(!r.error?"registrado":r.error.code==="23505"?"duplicado":"erro")+"#credito");
}
