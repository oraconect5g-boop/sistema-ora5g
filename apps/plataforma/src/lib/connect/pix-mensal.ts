import { ehUuid } from "../acesso/regras";

// A modalidade comercial não é confirmação de débito. O estado do provedor vem da adesão.
export const TERMOS_PIX_MENSAL = "connect-mensal-pix-v1";
export const ESTADOS_PIX_MENSAL:Record<string,string> = {
 solicitada:"Pedido registrado, aguardando preparação da autorização",enviando:"Solicitação em envio; não repita",conferir:"Resultado desconhecido: confira antes de repetir",
 CREATED:"Aguardando autorização do cliente",ACTIVE:"Autorização ativa (não comprova pagamento)",REFUSED:"Autorização recusada",CANCELLED:"Recorrência cancelada",EXPIRED:"Autorização expirada",recusada:"Solicitação recusada",
};
export function lerCotacaoPixMensal(x:unknown){
 if(!x||typeof x!=="object"||Array.isArray(x))return null;
 const r=x as Record<string,unknown>;const valor=r.valor_centavos;
 return typeof valor==="number"&&Number.isSafeInteger(valor)&&valor>0&&typeof r.habilitada==="boolean"?{valor,habilitada:r.habilitada}:null;
}
export function avisosPixMensal(homologado:boolean,cotacaoConsultada:boolean,cotacaoFalhou:boolean,cotacao:ReturnType<typeof lerCotacaoPixMensal>,adesoesConferidas:boolean) {
  const avisos:string[]=[];
  if(!homologado)avisos.push("Pix Automático ainda não homologado neste ambiente.");
  if(!cotacaoConsultada||cotacaoFalhou)avisos.push("Não deu para consultar a cotação mensal agora. Isso não prova falta de preço nem de liberação nesta loja.");
  else if(!cotacao)avisos.push("A cotação mensal voltou incompleta ou inválida. Confira o preço e a liberação desta loja antes de solicitar.");
  else if(!cotacao.habilitada)avisos.push("Pix Automático ainda não liberado nesta loja.");
  if(!adesoesConferidas)avisos.push("Não foi possível conferir as adesões desta loja. Isso não significa que não existam. Confira antes de solicitar outra.");
  return avisos;
}
export function lerEstadoPixMensal(x:unknown){
 if(!x||typeof x!=="object")return null;
 const r=x as Record<string,unknown>;if(typeof r.estado!=="string"||!Object.hasOwn(ESTADOS_PIX_MENSAL,r.estado))return null;
 const dia=(d:unknown)=>typeof d==="string"&&/^\d{4}-\d{2}-\d{2}$/.test(d)&&Number.isFinite(Date.parse(d))&&new Date(d).toISOString().slice(0,10)===d;
 const valor=Number(r.valor_centavos);
 if(!Array.isArray(r.pagamentos)||typeof r.cancelamento_solicitado!=="boolean"||!Number.isSafeInteger(valor)||valor<=0||!dia(r.inicio)||
  (r.codigo!=null&&(typeof r.codigo!=="string"||!r.codigo.startsWith("000201")||r.codigo.length>4096)))return null;
 const pagamentos=r.pagamentos.flatMap(x=>{
  if(!x||typeof x!=="object")return [];const p=x as Record<string,unknown>;const valor=Number(p.valor_centavos);
  return typeof p.ciclo==="string"&&dia(p.ciclo)&&typeof p.situacao==="string"&&["pago","pendente","estornado","cancelado","desconhecida","vencido"].includes(p.situacao)&&Number.isSafeInteger(valor)&&valor>0?[{ciclo:p.ciclo,situacao:p.situacao,valor}]:[];
 });
 if(pagamentos.length!==r.pagamentos.length||new Set(pagamentos.map(p=>p.ciclo)).size!==pagamentos.length)return null;
 return {valor,inicio:r.inicio as string,estado:r.estado,rotulo:ESTADOS_PIX_MENSAL[r.estado],cancelando:r.cancelamento_solicitado===true&&r.estado!=="CANCELLED",
  codigo:r.estado==="CREATED"&&r.cancelamento_solicitado!==true&&typeof r.codigo==="string"&&r.codigo.startsWith("000201")&&r.codigo.length<=4096?r.codigo:null,pagamentos};
}

// Cursor usa timestamp original do banco: nunca roundtrip pela precisão de Date.
export const ehInstantePix=(v:unknown):v is string=>typeof v==="string"&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/.test(v)&&Number.isFinite(Date.parse(v));
export function lerPaginaPixMensal(x:unknown){
 if(!x||typeof x!=="object"||Array.isArray(x))return null;
 const r=x as Record<string,unknown>;
 if(!Array.isArray(r.itens)||r.itens.length>50||!Object.hasOwn(r,"proximo")||!Object.hasOwn(r,"detalhe"))return null;
 const itens=r.itens.flatMap(raw=>{
  if(!raw||typeof raw!=="object")return [];
  const a=raw as Record<string,unknown>;const valor=Number(a.valor_centavos);
  const dia=typeof a.inicio==="string"&&/^\d{4}-\d{2}-\d{2}$/.test(a.inicio)&&Number.isFinite(Date.parse(a.inicio))&&new Date(a.inicio).toISOString().slice(0,10)===a.inicio;
  if(!ehUuid(a.id)||typeof a.plano!=="string"||!a.plano||!Number.isSafeInteger(valor)||valor<=0||!dia||!ehInstantePix(a.solicitado_em)||
   typeof a.estado!=="string"||!Object.hasOwn(ESTADOS_PIX_MENSAL,a.estado)||typeof a.cancelamento_solicitado!=="boolean"||
   typeof a.linha_final!=="string"||!/^\*{4}\d{4}$/.test(a.linha_final))return [];
  return [{id:a.id,plano:a.plano,valor,inicio:a.inicio as string,em:a.solicitado_em,estado:a.estado,rotulo:ESTADOS_PIX_MENSAL[a.estado],
   cancelando:a.cancelamento_solicitado===true&&a.estado!=="CANCELLED",linhaFinal:a.linha_final}];
 });
 if(itens.length!==r.itens.length||new Set(itens.map(i=>i.id)).size!==itens.length)return null;
 let detalhe:{id:string;plano:string;linhaFinal:string}|null=null;
 if(r.detalhe!==null){
  if(!r.detalhe||typeof r.detalhe!=="object")return null;
  const d=r.detalhe as Record<string,unknown>;
  if(!ehUuid(d.id)||typeof d.plano!=="string"||!d.plano||typeof d.linha_final!=="string"||!/^\*{4}\d{4}$/.test(d.linha_final))return null;
  detalhe={id:d.id,plano:d.plano,linhaFinal:d.linha_final};
  const daPagina=itens.find(i=>i.id===detalhe?.id);
  if(daPagina&&(daPagina.plano!==detalhe.plano||daPagina.linhaFinal!==detalhe.linhaFinal))return null;
 }
 if(r.proximo===null)return {itens,proximo:null,detalhe};
 if(!r.proximo||typeof r.proximo!=="object"||itens.length!==50)return null;
 const proximo=r.proximo as Record<string,unknown>,ultimo=itens.at(-1);
 return ehUuid(proximo.id)&&ehInstantePix(proximo.em)&&proximo.id===ultimo?.id&&proximo.em===ultimo.em
  ?{itens,proximo:{id:proximo.id,em:proximo.em},detalhe}:null;
}
