// Adaptador isolado de leitura NFS-e (Asaas, documentação 30/12/2026).
// Sem executável, cron, webhook, persistência ou operação de emissão. Não autoriza a conta emissora.
import { cnpjValido } from "@ora5g/dominio";
import { ambienteDaChaveDaAsaas } from "@ora5g/dominio/integracoes";
import type { RespostaHttp, Transporte } from "../connect/transporte.ts";
import type { Cofre } from "../integracoes/cofre.ts";
import { centavosDe, ENDERECOS_DA_ASAAS, paginaInteira, type AmbienteDaAsaas } from "./asaas.ts";

const objeto = (v:unknown):v is Record<string,unknown> => Boolean(v) && typeof v==="object" && !Array.isArray(v);
const idValido=(v:unknown):v is string => typeof v==="string" && /^inv_[a-zA-Z0-9_-]{1,76}$/.test(v);
const refValida=(v:unknown):v is string => typeof v==="string" && /^[a-zA-Z0-9_-]{1,120}$/.test(v);
const estados=["SCHEDULED","AUTHORIZED","PROCESSING_CANCELLATION","CANCELED","CANCELLATION_DENIED","ERROR"] as const;
type EstadoDaNota = typeof estados[number];
type NotaLida = {id:string;estado:EstadoDaNota};
type Resultado = {situacao:"localizada";nota:NotaLida} | {situacao:"nao_localizada"|"inconclusiva"};
type Esperada = {referencia:string;valor_centavos:number;cliente:string};
const esperadaValida=(e:Esperada)=>refValida(e.referencia)&&typeof e.cliente==="string"&&/^cus_[A-Za-z0-9_-]{1,76}$/.test(e.cliente)&&Number.isSafeInteger(e.valor_centavos)&&e.valor_centavos>0;

function lerNota(c:unknown, esperada:Esperada):NotaLida|null {
  if(!objeto(c)||c.object!=="invoice"||c.type!=="NFS-e"||!idValido(c.id)||c.externalReference!==esperada.referencia||c.customer!==esperada.cliente||
    centavosDe(c.value)!==esperada.valor_centavos||typeof c.status!=="string"||!estados.includes(c.status as EstadoDaNota))return null;
  return {id:c.id,estado:c.status as EstadoDaNota};
}

// Somente documento integral numérico validado; nunca raiz, nome comercial ou alias.
function cnpjIntegral(doc:unknown):string|null {
  return typeof doc==="string"&&/^(?:\d{14}|\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2})$/.test(doc)&&cnpjValido(doc)
    ? doc.replace(/[.\/-]/g,"") : null;
}

function expiracaoComercialComprovada(expiracao:unknown):boolean {
  if(!objeto(expiracao)||expiracao.isExpired!==false||typeof expiracao.scheduledDate!=="string")return false;
  const data=expiracao.scheduledDate;
  // O contrato mostra data/hora sem fuso. Não assumir a hora local: recusamos o
  // dia da expiração (inclusive no fuso mais adiantado) e dados fora da forma.
  if(!/^\d{4}-\d{2}-\d{2}(?:[ T](?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d)?$/.test(data))return false;
  const dia=data.slice(0,10);
  const ms=Date.parse(dia+"T00:00:00Z");
  if(!Number.isFinite(ms)||new Date(ms).toISOString().slice(0,10)!==dia)return false;
  return dia>new Date(Date.now()+14*60*60*1000).toISOString().slice(0,10);
}

export function prepararLeitorNfse(cofre:Cofre, ambiente:AmbienteDaAsaas, fabricarTransporte:(base:string)=>Transporte, habilitada=false, cnpjEmissorAutorizado?:string) {
  // A escolha do ambiente é externa; o prefixo só valida a correspondência, nunca tenta a outra URL.
  const cnpjEmissor=cnpjIntegral(cnpjEmissorAutorizado);
  if(!habilitada||!cnpjEmissor||cofre.situacao!=="lido"||!cofre.doCofre.has("ASAAS_API_KEY"))return null;
  const chave=cofre.ler("ASAAS_API_KEY");
  if(ambienteDaChaveDaAsaas(chave)!==ambiente)return null;
  const transporte=fabricarTransporte(ENDERECOS_DA_ASAAS[ambiente]);
  const consultar=async(caminho:string):Promise<RespostaHttp>=>{
    try{return await transporte({metodo:"GET",caminho,cabecalhos:{access_token:chave,"User-Agent":"Ora5G-Plataforma/1.0"}});}
    catch{return {tipo:"falha",enviada:false,motivo:"consulta fiscal inconclusiva"};}
  };
  // ACCOUNT_INFO:READ; mesma chave/host, não devolve ou registra CPF/CNPJ,
  // dados comerciais ou mensagem do provedor. APPROVED não comprova INVOICE:WRITE.
  const contaCompativel=async():Promise<boolean>=>{
    const r=await consultar("/myAccount/commercialInfo/");
    return r.tipo==="resposta"&&r.status===200&&objeto(r.corpo)&&
      r.corpo.personType==="JURIDICA"&&r.corpo.status==="APPROVED"&&
      cnpjIntegral(r.corpo.cpfCnpj)===cnpjEmissor&&expiracaoComercialComprovada(r.corpo.commercialInfoExpiration);
  };
  const lerPorId=async(id:string,esperada:Esperada):Promise<Resultado>=>{
    if(!idValido(id)||!esperadaValida(esperada))return {situacao:"inconclusiva"};
    const r=await consultar("/invoices/"+id);
    if(r.tipo!=="resposta")return {situacao:"inconclusiva"};
    if(r.status===404)return {situacao:"nao_localizada"};
    const nota=r.status===200?lerNota(r.corpo,esperada):null;
    return nota?.id===id?{situacao:"localizada",nota}:{situacao:"inconclusiva"};
  };
  return {
    // FISCAL_INFO:READ; não devolve informações fiscais privadas nem afirma aptidão.
    async consultarConfiguracao():Promise<"configuracao_retornada"|"sem_configuracao"|"inconclusiva"> {
      if(!await contaCompativel())return "inconclusiva";
      const r=await consultar("/fiscalInfo/");
      if(r.tipo!=="resposta")return "inconclusiva";
      if(r.status===404)return "sem_configuracao";
      return r.status===200&&objeto(r.corpo)&&Object.hasOwn(r.corpo,"serviceProvisionCityDefaultType")?"configuracao_retornada":"inconclusiva";
    },
    async lerPorId(id:string,esperada:Esperada):Promise<Resultado> {
      if(!idValido(id)||!esperadaValida(esperada)||!await contaCompativel())return {situacao:"inconclusiva"};
      return lerPorId(id,esperada);
    },
    // INVOICE:READ; busca pontual referência exata, sem criação/reenvio e sem dados brutos.
    async localizarReferencia(esperada:Esperada):Promise<Resultado> {
      if(!esperadaValida(esperada)||!await contaCompativel())return {situacao:"inconclusiva"};
      const limite=100;
      const vistos=new Set<string>();
      let total:number|undefined;
      let id:string|undefined;
      for(let pagina=0;pagina<5;pagina++){
        const offset=pagina*limite;
        const query=new URLSearchParams({externalReference:esperada.referencia,limit:String(limite),offset:String(offset)});
        const r=await consultar("/invoices?"+query.toString());
        if(r.tipo!=="resposta"||r.status!==200||!objeto(r.corpo)||!Array.isArray(r.corpo.data)||
          !paginaInteira(r.corpo,r.corpo.data.length,offset,limite,total))return {situacao:"inconclusiva"};
        total=r.corpo.totalCount as number;
        for(const bruto of r.corpo.data){
          const nota=lerNota(bruto,esperada);
          if(!nota||vistos.has(nota.id))return {situacao:"inconclusiva"};
          vistos.add(nota.id);
          if(id!==undefined)return {situacao:"inconclusiva"}; // duas notas com mesma referência nunca são uma confirmação
          id=nota.id;
        }
        if(!r.corpo.hasMore){
          if(vistos.size!==total)return {situacao:"inconclusiva"};
          if(!id)return {situacao:"nao_localizada"};
          const detalhe=await lerPorId(id,esperada);
          return detalhe.situacao==="nao_localizada"?{situacao:"inconclusiva"}:detalhe;
        }
      }
      return {situacao:"inconclusiva"};
    },
  };
}
