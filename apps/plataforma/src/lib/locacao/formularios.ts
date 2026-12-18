import { lerReais } from "@ora5g/dominio";
import { ehUuid } from "../acesso/regras";
import { identificadorDigitado } from "../catalogo/termos";

export const CAMPO = "mt-1 min-h-11 w-full rounded-botao border border-borda bg-white px-3 text-sm outline-none focus:border-acao focus:ring-2 focus:ring-acao/20";
export const MEIOS={dinheiro:"Dinheiro",pix:"Pix manual",picpay:"PicPay manual",cartao:"Cartão manual",asaas:"Asaas manual",outro:"Outro"} as const;
export type EstadoLocacao={erro:string|null;valores:Record<string,string>};
export const INICIAL:EstadoLocacao={erro:null,valores:{}};
const falha=()=>{throw new Error("dados");};
export function campo(f:FormData,k:string,min:number,max:number,regra?:RegExp){
  const todos=f.getAll(k);
  if(todos.length!==1||typeof todos[0]!=="string")return falha();
  const s=todos[0].trim();
  if(s.length<min||s.length>max||/[<>]/.test(s)||regra&&!regra.test(s))return falha();
  return s;
}
export function uuid(f:FormData,k:string){
  const s=campo(f,k,36,36);if(!ehUuid(s))return falha();return s;
}
export function inteiro(f:FormData,k:string,min:number,max:number){
  const v=Number(campo(f,k,1,8,/^\d+$/));if(!Number.isSafeInteger(v)||v<min||v>max)return falha();return v;
}
export function reais(f:FormData,k:string,min:number,max:number){
  const v=lerReais(campo(f,k,1,24));if(!Number.isSafeInteger(v)||v<min||v>max)return falha();return v;
}
export function lerPlano(f:FormData){
  const plano=campo(f,"plano",0,36);if(plano&&!ehUuid(plano))return falha();
  const sku=campo(f,"sku",1,80);
  const modalidade=campo(f,"modalidade",0,30);
  if(!["","incluido_na_ultima","residual_separado"].includes(modalidade))return falha();
  const mensalidade=reais(f,"mensalidade",1000,2000000);
  const compra=modalidade?reais(f,"compra",modalidade==="residual_separado"?1:0,modalidade==="incluido_na_ultima"?mensalidade:2000000):null;
  if(!modalidade&&campo(f,"compra",0,24)!=="")return falha();
  const ativo=campo(f,"ativo",1,3);
  if(!["sim","nao"].includes(ativo))return falha();
  return {plano:plano||null,sku,motivo:campo(f,"motivo",3,300),dados:{
    nome:campo(f,"nome",3,60),valor_mensal_centavos:mensalidade,prazo_meses:inteiro(f,"prazo",3,36),
    caucao_centavos:reais(f,"caucao",0,2000000),multa_bp:inteiro(f,"multa",0,200),juros_mes_bp:inteiro(f,"juros",0,100),
    versao_contrato:campo(f,"versao",2,40,/^[A-Za-z0-9._ -]+$/),ativo:ativo==="sim",
    compra_modalidade:modalidade||null,compra_centavos:compra}};
}
export function lerProposta(f:FormData){
  const imei=identificadorDigitado(campo(f,"imei",15,30));
  if(!imei||imei.length!==15)return falha();
  return {cliente:uuid(f,"cliente_id"),plano:uuid(f,"plano"),imei,dia:inteiro(f,"dia",1,28),chave:campo(f,"chave",41,41,/^locp:[0-9a-f-]{36}$/)};
}
export function lerEntrega(f:FormData){
  const meio=campo(f,"meio",1,20);if(!Object.hasOwn(MEIOS,meio))return falha();
  if(campo(f,"confirmacao",3,3)!=="sim")return falha();
  return {contrato:uuid(f,"contrato"),assinatura:campo(f,"assinatura",3,200),pagamento:{
    meio,referencia:campo(f,"referencia",3,120),valor_centavos:reais(f,"valor",1000,4000000)}};
}
export function lerRecebimento(f:FormData){
  const contrato=uuid(f,"contrato");
  const parcelas=f.getAll("parcelas");
  if(parcelas.length<1||parcelas.length>36||!parcelas.every(ehUuid)||new Set(parcelas).size!==parcelas.length)return falha();
  const meio=campo(f,"meio",1,20);if(!Object.hasOwn(MEIOS,meio))return falha();
  const dia=campo(f,"pago_em",10,10,/^\d{4}-\d{2}-\d{2}$/);
  const d=new Date(dia);
  if(!Number.isFinite(d.getTime())||d.toISOString().slice(0,10)!==dia||campo(f,"confirmacao",3,3)!=="sim")return falha();
  return {contrato,parcelas:parcelas as string[],meio,dia,referencia:campo(f,"referencia",3,120),valor:reais(f,"valor",1,4000000)};
}
export function lerCancelamento(f:FormData){
  if(campo(f,"confirmacao",3,3)!=="sim")return falha();
  return {contrato:uuid(f,"contrato"),motivo:campo(f,"motivo",3,300)};
}
export function lerManifestacaoCompra(f:FormData){
  if(campo(f,"confirmacao",3,3)!=="sim")return falha();
  return {contrato:uuid(f,"contrato"),manifestacao:campo(f,"manifestacao",3,200)};
}
export function lerCompensacao(f:FormData){
  const tipo=campo(f,"tipo",3,30);
  if(!["correcao_registro","devolucao_confirmada"].includes(tipo)||campo(f,"confirmacao",3,3)!=="sim")return falha();
  return {contrato:uuid(f,"contrato"),recebimento:uuid(f,"recebimento"),tipo,motivo:campo(f,"motivo",3,300),comprovante:campo(f,"comprovante",3,120)};
}
export function lerRestituicao(f:FormData){
  const meio=campo(f,"meio",1,20);if(!Object.hasOwn(MEIOS,meio))return falha();
  const dia=campo(f,"restituido_em",10,10,/^\d{4}-\d{2}-\d{2}$/),d=new Date(dia);
  if(!Number.isFinite(d.getTime())||d.toISOString().slice(0,10)!==dia||campo(f,"confirmacao",3,3)!=="sim")return falha();
  const chave=campo(f,"chave",41,41,/^locc:[0-9a-f-]{36}$/);if(!ehUuid(chave.slice(5)))return falha();
  return {contrato:uuid(f,"contrato"),meio,dia,chave,valor:reais(f,"valor",1,2000000),
    referencia:campo(f,"referencia",3,120),motivo:campo(f,"motivo",3,300),autorizacao:campo(f,"autorizacao",3,120)};
}
export function erroLocacao(code?:string){
  switch(code){
    case "42501":case "P0002":return "Registro não encontrado ou operação não autorizada nesta loja.";
    case "OR002":case "OR005":return "Aparelho indisponível. Confira o estoque antes de continuar.";
    case "OR004":case "23505":return "Referência, chave ou nome já utilizado. Confira o registro existente.";
    case "23514":return "Saldo ou condição do caixa insuficiente. Confira antes de registrar.";
    case "OR008":return "O caixa necessário para a operação não está aberto.";
    case "OR092":return "O estado atual do contrato não permite esta operação.";
    case "22023":return "Confira os dados informados e as condições do contrato.";
    case "PGRST202":case "42883":return "Função ainda indisponível nesta versão do banco.";
    default:return "Não foi possível confirmar a operação. Confira o registro antes de tentar novamente.";
  }
}
export function falhar(f:FormData,erro:string,campos:string[]):EstadoLocacao{
  const valores:Record<string,string>={};
  for(const k of campos){const v=f.get(k);if(typeof v==="string")valores[k]=v.slice(0,300);}
  return {erro,valores};
}

export function lerDevolucao(f: FormData) {
  const condicao = campo(f, "condicao", 8, 8);
  if ((condicao !== "seminovo" && condicao !== "avariado") || campo(f, "confirmacao", 3, 3) !== "sim") return falha();
  return { contrato: uuid(f, "contrato"), imei: campo(f, "imei", 15, 15, /^\d{15}$/), condicao, motivo: campo(f, "motivo", 3, 300) };
}
