"use server";
import { obterSessao } from "../../../lib/acesso/sessao";
import type { Json } from "../../../lib/supabase/tipos-banco";

export type EstadoDaLeitura = {estado:"aguardando"|"pronta"|"enviada"|"encerrada"|"falhou"}|{estado:"recebida";cifra:string};

// Nenhum segredo/log/identificador em URL: a ação só transporta as capacidades pelo corpo HTTPS.
export async function operarLeitura(acao: "criar"|"enviar"|"estado"|"ler"|"revogar", dados: {chave:string;receber?:string;rascunho?:string;origem?:string;destino?:string;cifra?:string}): Promise<EstadoDaLeitura> {
  const {supabase}=await obterSessao({exigirLoja:true});
  const {data,error}=await supabase.rpc("transferencia_leitura",{p_acao:acao,p_dados:dados as Json});
  if(error || typeof data!=="object" || !data || Array.isArray(data)) return {estado:"falhou"};
  if(data.estado==="recebida" && typeof data.cifra==="string") return {estado:"recebida",cifra:data.cifra};
  if(data.estado==="aguardando" || data.estado==="pronta" || data.estado==="enviada" || data.estado==="encerrada") return {estado:data.estado};
  return {estado:"falhou"};
}
