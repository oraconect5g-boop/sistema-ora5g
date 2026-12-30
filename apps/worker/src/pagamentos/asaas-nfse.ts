// Adaptador isolado de leitura NFS-e (Asaas, documentação 30/12/2026).
// Sem executável, cron, webhook, persistência ou operação de emissão. Não autoriza a conta emissora.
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
type Esperada = {referencia:string;valor_centavos:number};
const esperadaValida=(e:Esperada)=>refValida(e.referencia)&&Number.isSafeInteger(e.valor_centavos)&&e.valor_centavos>0;

function lerNota(c:unknown, esperada:Esperada):NotaLida|null {
  if(!objeto(c)||c.object!=="invoice"||c.type!=="NFS-e"||!idValido(c.id)||c.externalReference!==esperada.referencia||
    centavosDe(c.value)!==esperada.valor_centavos||typeof c.status!=="string"||!estados.includes(c.status as EstadoDaNota))return null;
  return {id:c.id,estado:c.status as EstadoDaNota};
}

export function prepararLeitorNfse(cofre:Cofre, ambiente:AmbienteDaAsaas, fabricarTransporte:(base:string)=>Transporte, habilitada=false) {
  // A escolha do ambiente é externa; o prefixo só valida a correspondência, nunca tenta a outra URL.
  if(!habilitada||cofre.situacao!=="lido"||!cofre.doCofre.has("ASAAS_API_KEY"))return null;
  const chave=cofre.ler("ASAAS_API_KEY");
  if(ambienteDaChaveDaAsaas(chave)!==ambiente)return null;
  const transporte=fabricarTransporte(ENDERECOS_DA_ASAAS[ambiente]);
  const consultar=async(caminho:string):Promise<RespostaHttp>=>{
    try{return await transporte({metodo:"GET",caminho,cabecalhos:{access_token:chave,"User-Agent":"Ora5G-Plataforma/1.0"}});}
    catch{return {tipo:"falha",enviada:false,motivo:"consulta fiscal inconclusiva"};}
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
      const r=await consultar("/fiscalInfo/");
      if(r.tipo!=="resposta")return "inconclusiva";
      if(r.status===404)return "sem_configuracao";
      return r.status===200&&objeto(r.corpo)&&Object.hasOwn(r.corpo,"serviceProvisionCityDefaultType")?"configuracao_retornada":"inconclusiva";
    },
    lerPorId,
    // INVOICE:READ; busca pontual referência exata, sem criação/reenvio e sem dados brutos.
    async localizarReferencia(esperada:Esperada):Promise<Resultado> {
      if(!esperadaValida(esperada))return {situacao:"inconclusiva"};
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
