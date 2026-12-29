// A modalidade comercial não é confirmação de débito. O estado do provedor vem da adesão.
export const TERMOS_PIX_MENSAL = "connect-mensal-pix-v1";
export const ESTADOS_PIX_MENSAL:Record<string,string> = {
 solicitada:"Pedido registrado, aguardando preparação da autorização",enviando:"Solicitação em envio; não repita",conferir:"Resultado desconhecido: confira antes de repetir",
 CREATED:"Aguardando autorização do cliente",ACTIVE:"Autorização ativa (não comprova pagamento)",REFUSED:"Autorização recusada",CANCELLED:"Recorrência cancelada",EXPIRED:"Autorização expirada",recusada:"Solicitação recusada",
};
export function lerCotacaoPixMensal(x:unknown){
 if(!x||typeof x!=="object")return null;
 const r=x as Record<string,unknown>;const valor=Number(r.valor_centavos);
 return Number.isSafeInteger(valor)&&valor>0?{valor,habilitada:r.habilitada===true}:null;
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
