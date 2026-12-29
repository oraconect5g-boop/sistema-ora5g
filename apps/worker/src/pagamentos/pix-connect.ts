// Ora Connect: não reutiliza as parcelas de crédito/locação. O banco deve reservar uma única
// autorização por adesão e registrar pagamento por ciclo/ID, sem disparar uma operação Nogle.
import type { ClienteAsaas, ContratoPixConnect, RetornoPixAutomatico } from "./asaas";

export type AdesaoConnect = { id:string; unidade:string; clienteLocal:string; cliente:string; conta:string;
  ambiente:"sandbox"|"producao"; inicio:string; centavos:number };
type Autorizacao = Extract<RetornoPixAutomatico,{tipo:"autorizacao"}>;
export type VinculoConnect=AdesaoConnect&{autorizacao:string;assinatura?:string|null;conciliacao?:string|null};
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
  if(!habilitado||ambiente!=="sandbox"||ambiente!==p.ambiente)return "desligado";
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
  p:VinculoConnect,pagamento:string|null,habilitado:boolean,ambiente:AdesaoConnect["ambiente"]){
  if(!habilitado||ambiente!=="sandbox"||ambiente!==p.ambiente)return "desligado";
  const c=contrato(p);
  if(!c||!ID.test(p.autorizacao)||await asaas.contaDoPix()!==p.conta)return "conferir";
  const a=await asaas.consultarPixAutomatico(p.autorizacao,c);
  if(a.tipo!=="autorizacao"||a.id!==p.autorizacao)return "conferir";
  if((p.assinatura&&a.assinatura&&p.assinatura!==a.assinatura)||(p.conciliacao&&a.conciliacao&&p.conciliacao!==a.conciliacao))return "conferir";
  const assinatura=a.assinatura??p.assinatura??null,conciliacao=a.conciliacao??p.conciliacao??null;

  let registro:Pagamento|null=null;
  if(pagamento){
    const cobranca=await asaas.pagamentoPixCarteira(pagamento);
    if(!cobranca||cobranca==="falha"||cobranca.cliente!==p.cliente||cobranca.valor!==p.centavos||!diaDoCiclo(p.inicio,cobranca.dia))return "conferir";
    if(cobranca.dia===p.inicio){
      if(!cobranca.transacao||!conciliacao||await asaas.conciliacaoPixInicial(cobranca.transacao,pagamento)!==conciliacao)return "conferir";
    } else if(!assinatura||cobranca.assinatura!==assinatura)return "conferir";
    registro={id:pagamento,dia:cobranca.dia,valor:cobranca.valor,situacao:cobranca.situacao};
  }
  return await banco.registrar(p.id,{...a,assinatura,...(conciliacao?{conciliacao}:{})},registro)?"registrado":"conferir";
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
 asaas:Pick<ClienteAsaas,"contaDoPix"|"pedirCancelamentoPixAutomatico"|"consultarPixAutomatico">,
 p:VinculoConnect&{cancelamentoSolicitado:boolean;jaEnviado?:boolean},habilitado:boolean,ambiente:AdesaoConnect["ambiente"]){
 if(!habilitado||ambiente!=="sandbox"||ambiente!==p.ambiente||!p.cancelamentoSolicitado)return "desligado";
 const c=contrato(p);if(!c||await asaas.contaDoPix()!==p.conta||!ID.test(p.autorizacao))return "conferir";
 const a=await (p.jaEnviado?asaas.consultarPixAutomatico(p.autorizacao,c):asaas.pedirCancelamentoPixAutomatico(p.autorizacao,c));
 if(a.tipo!=="autorizacao"||a.id!==p.autorizacao||a.estado!=="CANCELLED"||(p.assinatura&&a.assinatura&&p.assinatura!==a.assinatura)||(p.conciliacao&&a.conciliacao&&p.conciliacao!==a.conciliacao))return "conferir";
 return await banco.registrar(p.id,{...a,assinatura:a.assinatura??p.assinatura??null,...(p.conciliacao&&!a.conciliacao?{conciliacao:p.conciliacao}:{})},null)?"cancelado":"conferir";
}

// Recuperação sem ID: a única operação possível é GET; ausência/ambiguidade não libera novo POST.
export async function recuperarPixMensalConnect(banco:BancoPixConnect,asaas:Pick<ClienteAsaas,"contaDoPix"|"procurarAutorizacaoConnect">,
 p:AdesaoConnect,habilitado:boolean,ambiente:AdesaoConnect["ambiente"]){
 if(!habilitado||ambiente!=="sandbox"||ambiente!==p.ambiente)return "desligado";
 const c=contrato(p);if(!c||await asaas.contaDoPix()!==p.conta)return "conferir";
 const a=await asaas.procurarAutorizacaoConnect(c);if(a.tipo!=="autorizacao")return "conferir";
 return await banco.responder(p,a)?"registrado":"conferir";
}

export type AvisoConnect={id:string;tentativa:number;evento:string;autorizacao:string|null;instrucao:string|null;pagamento:string|null;cliente:string|null};
export type FilaCompletaPixConnect=FilaPixConnect&{
 avisos(limite:number):Promise<AvisoConnect[]>; candidatos(autorizacao:string|null,cliente:string|null):Promise<VinculoConnect[]>;
 concluir(id:string,tentativa:number,resultado:"registrado"):Promise<boolean>;
 semId():Promise<AdesaoConnect[]>; cancelamentos():Promise<(VinculoConnect&{cancelamentoSolicitado:boolean;jaEnviado:boolean})[]>;
};
type AsaasConnect=Pick<ClienteAsaas,"contaDoPix"|"documentoPix"|"criarPixAutomatico"|"consultarPixAutomatico"|"procurarAutorizacaoConnect"|"pagamentoPixCarteira"|"conciliacaoPixInicial"|"instrucaoPix"|"pedirCancelamentoPixAutomatico">;

// Avisos de autorização/instrução têm a identidade exata na fila. Para aviso de pagamento, o ID de
// cliente apenas restringe candidatos; o vínculo financeiro vem da consulta da conta autenticada.
export async function processarAvisoPixConnect(banco:FilaCompletaPixConnect,asaas:AsaasConnect,a:AvisoConnect,
 conta:string,ambiente:AdesaoConnect["ambiente"],habilitado:boolean){
 if(!habilitado||ambiente!=="sandbox"||await asaas.contaDoPix()!==conta)return "conferir";
 const candidatos=await banco.candidatos(a.autorizacao,a.cliente);
 if(candidatos.length>20||candidatos.some(v=>v.conta!==conta||v.ambiente!==ambiente))return "conferir";
 if(a.autorizacao){
  if(candidatos.length!==1||candidatos[0]!.autorizacao!==a.autorizacao)return "conferir";
  if(a.instrucao){
   const i=await asaas.instrucaoPix(a.instrucao);
   if(!i||i.id!==a.instrucao||i.autorizacao!==a.autorizacao||i.cobranca!==a.pagamento||(i.cliente&&i.cliente!==candidatos[0]!.cliente))return "conferir";
   // SCHEDULED/DONE não significam dinheiro recebido: sempre reconsultar a cobrança.
  }
  const r=await conferirPixMensal(banco,asaas,candidatos[0]!,a.pagamento,habilitado,ambiente);
  return r==="registrado"&&await banco.concluir(a.id,a.tentativa,"registrado")?"registrado":"conferir";
 }
 if(!a.pagamento||!a.cliente)return "conferir";
 const p=await asaas.pagamentoPixCarteira(a.pagamento);
 if(!p||p==="falha"||p.cliente!==a.cliente)return "conferir";
 const exatos:VinculoConnect[]=[];
 for(const v of candidatos){
  if(v.cliente!==p.cliente||v.centavos!==p.valor||!diaDoCiclo(v.inicio,p.dia))continue;
  const c=contrato(v);if(!c)return "conferir";
  if(p.dia===v.inicio&&!p.transacao)return "conferir";
  const aut=await asaas.consultarPixAutomatico(v.autorizacao,c);
  if(aut.tipo!=="autorizacao"||aut.id!==v.autorizacao||(v.assinatura&&aut.assinatura&&v.assinatura!==aut.assinatura)||(v.conciliacao&&aut.conciliacao&&v.conciliacao!==aut.conciliacao))return "conferir";
  if(p.dia===v.inicio){
   const tx=await asaas.conciliacaoPixInicial(p.transacao!,a.pagamento),conc=aut.conciliacao??v.conciliacao;
   if(!tx||!conc)return "conferir";if(tx!==conc)continue;
  }else{
   const assinatura=aut.assinatura??v.assinatura;if(!assinatura)return "conferir";if(assinatura!==p.assinatura)continue;
  }
  exatos.push(v);
 }
 if(exatos.length>1)return "conferir";
 if(!exatos.length)return "conferir"; // nenhum vínculo confirmado agora não prova ausência futura
 const r=await conferirPixMensal(banco,asaas,exatos[0]!,a.pagamento,habilitado,ambiente);
 return r==="registrado"&&await banco.concluir(a.id,a.tentativa,"registrado")?"registrado":"conferir";
}

// A rodada Connect recebe uma fatia do orçamento do executor, depois dos pagamentos legados.
export function orcamentoPixConnect(fim:number,agora:()=>number=()=>performance.now(),fatiaMs=8000){
 const limite=Math.min(fim,agora()+fatiaMs);
 const restante=()=>Math.max(0,Math.floor(limite-agora()));
 return {restante,temTempo:()=>restante()>100};
}
export async function rodadaCompletaPixConnect(banco:FilaCompletaPixConnect,asaas:AsaasConnect,conta:string,
 ambiente:AdesaoConnect["ambiente"],habilitado:boolean,podeCriar:boolean|(()=>Promise<boolean>),temTempo:()=>boolean=()=>true){
 if(!habilitado||ambiente!=="sandbox"||!temTempo()||await asaas.contaDoPix()!==conta)return;
 const seguro=async(acao:()=>Promise<unknown>)=>{try{await acao();}catch{/* resultado incerto permanece na fila; sem repetição de POST */}};
 if(temTempo())for(const p of await banco.semId())if(temTempo()&&p.conta===conta&&p.ambiente===ambiente)await seguro(()=>recuperarPixMensalConnect(banco,asaas,p,true,ambiente));
 if(temTempo())for(const a of await banco.avisos(1))if(temTempo())await seguro(()=>processarAvisoPixConnect(banco,asaas,a,conta,ambiente,true));
 if(temTempo())for(const p of await banco.cancelamentos())if(temTempo()&&p.conta===conta&&p.ambiente===ambiente)await seguro(()=>cancelarPixMensalConnect(banco,asaas,p,true,ambiente));
 // A assinatura na Asaas cria as próximas cobranças. Não há POST por ciclo na Ora.
 if(temTempo())await seguro(async()=>{if((typeof podeCriar==="function"?await podeCriar():podeCriar)&&temTempo())await rodadaPixMensalConnect(banco,asaas,true,ambiente);});
}
