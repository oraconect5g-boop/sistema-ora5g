// Ora Connect: não reutiliza as parcelas de crédito/locação. O banco deve reservar uma única
// autorização por adesão e registrar pagamento por ciclo/ID, sem disparar uma operação Nogle.
import type { ClienteAsaas, ContratoPixConnect, RetornoPixAutomatico } from "./asaas";

export type AdesaoConnect = { id:string; unidade:string; clienteLocal:string; cliente:string; conta:string;
  ambiente:"sandbox"|"producao"; inicio:string; centavos:number };
type Autorizacao = Extract<RetornoPixAutomatico,{tipo:"autorizacao"}>;
type Pagamento = {id:string;dia:string;valor:number;situacao:string};
export type BancoPixConnect = {
  // Conferir no banco conta, documento, contrato, cliente, loja, consentimento e flag antes de reservar.
  reservar(p:AdesaoConnect,documento:string):Promise<boolean>;
  responder(p:AdesaoConnect,r:RetornoPixAutomatico):Promise<boolean>;
  registrar(id:string,a:Autorizacao,p:Pagamento|null):Promise<boolean>;
};
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const ID=/^[A-Za-z0-9_-]{1,80}$/;
const diaValido=(d:string)=>/^\d{4}-\d{2}-\d{2}$/.test(d)&&Number.isFinite(Date.parse(d))&&new Date(d).toISOString().slice(0,10)===d;
function contrato(p:AdesaoConnect):ContratoPixConnect|null {
  if(!UUID.test(p.id)||!p.unidade||!p.clienteLocal||!/^cus_[A-Za-z0-9_-]{1,76}$/.test(p.cliente)||!ID.test(p.conta)||
    !diaValido(p.inicio)||!Number.isSafeInteger(p.centavos)||p.centavos<=0)return null;
  return {contrato:"O"+p.id.replaceAll("-",""),cliente:p.cliente,inicio:p.inicio,fim:null,frequencia:"MONTHLY",
    centavos:p.centavos,inicialCentavos:p.centavos,validadeSegundos:300};
}
// O primeiro débito e os ciclos seguintes têm datas distintas. Não inventar regra de deslocamento
// do provedor: vencimento divergente fica para conferência, nunca uma recarga.
export function diaDoCiclo(inicio:string,dia:string){
  if(!diaValido(inicio)||!diaValido(dia)||dia<inicio)return false;
  const a=new Date(inicio),b=new Date(dia);
  const ultimo=new Date(Date.UTC(b.getUTCFullYear(),b.getUTCMonth()+1,0)).getUTCDate();
  return b.getUTCDate()===Math.min(a.getUTCDate(),ultimo);
}

// Até a homologação, o fluxo simplesmente não roda. A reserva é durável antes do POST; qualquer
// exceção ou resultado não confirmado vai para conferência, nunca uma segunda criação automática.
export async function iniciarPixMensal(banco:BancoPixConnect,asaas:Pick<ClienteAsaas,"contaDoPix"|"documentoPix"|"criarPixAutomatico">,
  p:AdesaoConnect,habilitado:boolean,ambiente:AdesaoConnect["ambiente"]){
  if(!habilitado||ambiente!==p.ambiente)return "desligado";
  const c=contrato(p);
  if(!c||await asaas.contaDoPix()!==p.conta)return "conferir";
  const documento=await asaas.documentoPix(p.cliente);
  if(!documento||!await banco.reservar(p,documento))return "conferir";
  let r:RetornoPixAutomatico;
  try{r=await asaas.criarPixAutomatico(c);}catch{r={tipo:"desconhecido"};}
  if(!await banco.responder(p,r))return "conferir";
  return r.tipo==="autorizacao"?"registrado":"conferir";
}

// Aviso só fornece ID. Reconsulta conta e autorização, e quando houver cobrança confere todos os
// vínculos. Autorização ACTIVE não é pagamento; REFUSED não apaga o pagamento inicial.
export async function conferirPixMensal(banco:BancoPixConnect,
  asaas:Pick<ClienteAsaas,"contaDoPix"|"consultarPixAutomatico"|"pagamentoPixCarteira"|"conciliacaoPixInicial">,
  p:AdesaoConnect&{autorizacao:string},pagamento:string|null,habilitado:boolean,ambiente:AdesaoConnect["ambiente"]){
  if(!habilitado||ambiente!==p.ambiente)return "desligado";
  const c=contrato(p);
  if(!c||!ID.test(p.autorizacao)||await asaas.contaDoPix()!==p.conta)return "conferir";
  const a=await asaas.consultarPixAutomatico(p.autorizacao,c);
  if(a.tipo!=="autorizacao"||a.id!==p.autorizacao)return "conferir";
  let registro:Pagamento|null=null;
  if(pagamento){
    const cobranca=await asaas.pagamentoPixCarteira(pagamento);
    if(!cobranca||cobranca==="falha"||cobranca.cliente!==p.cliente||cobranca.valor!==p.centavos||!diaDoCiclo(p.inicio,cobranca.dia))return "conferir";
    if(cobranca.dia===p.inicio){
      if(!cobranca.transacao||!a.conciliacao||await asaas.conciliacaoPixInicial(cobranca.transacao,pagamento)!==a.conciliacao)return "conferir";
    } else if(!a.assinatura||cobranca.assinatura!==a.assinatura)return "conferir";
    registro={id:pagamento,dia:cobranca.dia,valor:cobranca.valor,situacao:cobranca.situacao};
  }
  return await banco.registrar(p.id,a,registro)?"registrado":"conferir";
}

export type FilaPixConnect=BancoPixConnect&{proximo(conta:string,ambiente:AdesaoConnect["ambiente"]):Promise<AdesaoConnect|null>};
// A rodada isolada é um ponto de entrada para homologação. Não entra na rotina normal antes de
// configuração de conta, consentimento, webhook e aprovação externa da jornada completa.
export async function rodadaPixMensalConnect(banco:FilaPixConnect,asaas:Pick<ClienteAsaas,"contaDoPix"|"documentoPix"|"criarPixAutomatico">,
 habilitado:boolean,ambiente:AdesaoConnect["ambiente"]){
 if(!habilitado||ambiente!=="sandbox")return "desligado";
 const conta=await asaas.contaDoPix();if(!conta||!ID.test(conta))return "conferir";
 const p=await banco.proximo(conta,ambiente);if(!p)return "sem_pedido";
 if(p.conta!==conta||p.ambiente!==ambiente)return "conferir";
 return iniciarPixMensal(banco,asaas,p,habilitado,ambiente);
}
// A intenção de cancelamento foi registrada pelo aplicativo. Não confirmar sem a leitura autenticada
// posterior. Pagamentos de ciclos anteriores continuam no histórico e não são estornados aqui.
export async function cancelarPixMensalConnect(banco:BancoPixConnect,
 asaas:Pick<ClienteAsaas,"contaDoPix"|"pedirCancelamentoPixAutomatico">,
 p:AdesaoConnect&{autorizacao:string;cancelamentoSolicitado:boolean},habilitado:boolean,ambiente:AdesaoConnect["ambiente"]){
 if(!habilitado||ambiente!==p.ambiente||!p.cancelamentoSolicitado)return "desligado";
 const c=contrato(p);if(!c||await asaas.contaDoPix()!==p.conta||!ID.test(p.autorizacao))return "conferir";
 const a=await asaas.pedirCancelamentoPixAutomatico(p.autorizacao,c);
 if(a.tipo!=="autorizacao"||a.id!==p.autorizacao||a.estado!=="CANCELLED")return "conferir";
 return await banco.registrar(p.id,a,null)?"cancelado":"conferir";
}
