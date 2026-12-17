"use server";
import { obterSessao } from "../lib/acesso/sessao";
import { ehUuid } from "../lib/acesso/regras";

export async function pedirPixTeste(_:string,form:FormData){
  const falha="Não foi possível confirmar o pedido. Atualize a situação antes de repetir.";
  if(process.env.APP_ENV!=="homologacao"||process.env.ORA_PIX_AUTOMATICO_TESTE!=="1")return falha;
  const campo=(nome:string)=>String(form.get(nome)??"").trim();
  const p_carteira=campo("carteira"),p_contrato=campo("contrato"),p_unidade=campo("unidade"),p_asaas=campo("asaas");
  if(!["credito","locacao"].includes(p_carteira)||!ehUuid(p_contrato)||!ehUuid(p_unidade)||
     !/^cus_[a-zA-Z0-9_-]{1,76}$/.test(p_asaas)||campo("confirmado")!=="sim")return falha;
  const {supabase,situacao}=await obterSessao({exigirLoja:true});
  if(situacao.unidade_id!==p_unidade)return falha;
  const {data,error}=await supabase.rpc("pix_adesao_teste",{p_carteira,p_contrato,p_unidade,p_asaas});
  if(error||!data||typeof data!=="object"||Array.isArray(data)||data.estado!=="aguardando")return falha;
  return "Pedido em teste. Atualize para conferir a resposta da Asaas.";
}
