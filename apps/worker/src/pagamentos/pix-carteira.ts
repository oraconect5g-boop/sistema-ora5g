import { avaliarPix, type ParcelaPix } from "@ora5g/dominio/pix-automatico";
import type { ClienteAsaas, ContratoPix, RetornoPixAutomatico } from "./asaas.ts";

type Pedido = Parameters<ClienteAsaas["autorizarCarteiraPix"]>[0] & {
  unidade: string; clienteLocal: string;
};
export function contaPixValida(conta: unknown): conta is string {
  return typeof conta === "string" && /^[A-Za-z0-9_-]{1,80}$/.test(conta);
}
export type BancoPixCarteira = {
  reservar(p: Pedido, documento: string, ciclo: ContratoPix["frequencia"]): Promise<string | null>;
  responder(id: string, estado: string, autorizacao: string | null, conta: string): Promise<boolean>;
};

// Executar apenas após verificar o vínculo do cliente da loja com a conta Asaas.
// Falha depois da reserva deixa o contrato em conferência, sem reenviar o POST.
export async function enviarPixCarteira(banco: BancoPixCarteira,
  asaas: Pick<ClienteAsaas,"autorizarCarteiraPix"|"documentoPix">, pedido: Pedido, conta: string): Promise<RetornoPixAutomatico> {
  if (!contaPixValida(conta)) return {tipo:"indisponivel"};
  const parcelas = pedido.parcelas.filter(x=>pedido.carteira!=="locacao" || x.tipo!=="caucao")
    .map(({id,numero,vencimento,centavos,situacao,tipo}):ParcelaPix=>({id,numero,vencimento,centavos,situacao,tipo}))
    .sort((a,b)=>a.numero-b.numero);
  const p={...pedido,parcelas};
  const plano=avaliarPix(p.carteira,parcelas,p.hoje);
  if (!plano.apto || !plano.hoje || p.ativo!==true || p.jaVinculado!==false || !/^cus_[a-zA-Z0-9_-]{1,76}$/.test(p.cliente)
    || !Number.isInteger(p.validadeSegundos) || p.validadeSegundos<1 || p.validadeSegundos>2147483647) return {tipo:"invalido"};
  const documento=await asaas.documentoPix(p.cliente);
  if(!documento)return {tipo:"indisponivel"};
  const tentativa=await banco.reservar(p,documento,plano.frequencia);
  if (!tentativa) return {tipo:"indisponivel"};
  let r: RetornoPixAutomatico;
  try {
    r=await asaas.autorizarCarteiraPix(p);
  } catch {
    r={tipo:"desconhecido"};
  }
  const estado=r.tipo==="autorizacao"?r.estado:r.tipo==="recusado"?"recusado":"conferir";
  const autorizacao = r.tipo === "autorizacao" ? r.id : null;
  const salvo = await banco.responder(tentativa, estado, autorizacao, conta);
  return salvo?r:{tipo:"desconhecido"};
}

export type VinculoPix = Omit<ContratoPix,"inicialCentavos"|"validadeSegundos"> & {id:string;autorizacao:string};
export type BancoConferenciaPix = {
  buscar(cliente:string,dia:string):Promise<VinculoPix[]>;
  conferir(tentativa:string,pagamento:string,dia:string,valor:number,situacao:string):Promise<boolean>;
};

// O aviso só identifica o pagamento. Valores, vínculo e situação vêm das consultas autenticadas.
export async function conferirAvisoPix(banco:BancoConferenciaPix,
  asaas:Pick<ClienteAsaas,"pagamentoPixCarteira"|"consultarPixAutomatico"|"conciliacaoPixInicial">,id:string) {
  const p=await asaas.pagamentoPixCarteira(id);
  if(p==="falha")return "reconsultar";
  if(!p)return "sem_link";
  const lista=await banco.buscar(p.cliente,p.dia);
  const ids=new Set<string>();
  let tx:string|null=null;
  for(const v of lista){
    if(v.cliente!==p.cliente||p.dia<v.inicio||p.dia>v.fim)continue;
    const inicial=p.dia===v.inicio;
    if(inicial&&!p.transacao||!inicial&&!p.assinatura)continue;
    const a=await asaas.consultarPixAutomatico(v.autorizacao,{...v,inicialCentavos:v.centavos,validadeSegundos:1});
    if(a.tipo!=="autorizacao")return "reconsultar";
    if(inicial&&p.transacao){
      tx??=await asaas.conciliacaoPixInicial(p.transacao, id);
      if(!tx||!a.conciliacao)return "reconsultar";
      if(tx!==a.conciliacao)continue;
    }else if(!a.assinatura||p.assinatura!==a.assinatura)continue;
    ids.add(v.id);
  }
  const [t]=ids;
  if(!t)return "sem_link";
  if(ids.size!==1)return "pix_ambiguo";
  return await banco.conferir(t,id,p.dia,p.valor,p.situacao)?"pix_conferido":"pix_divergente";
}

export type PedidoTeste = Omit<Pedido,"ativo"|"jaVinculado"|"validadeSegundos"> & {pedido:string};
export type FilaPixTeste = BancoPixCarteira & {
  proximo():Promise<PedidoTeste|null>;
  resultado(id:string,estado:string,codigo:string|null):Promise<boolean>;
};
export async function processarAdesaoTeste(banco:FilaPixTeste,
  asaas:Pick<ClienteAsaas,"documentoPix"|"autorizarCarteiraPix"|"contaDoPix">,ambiente:"sandbox"|"producao") {
  if(ambiente!=="sandbox")return;
  const p=await banco.proximo();
  if(!p)return;
  // Identificar a conta com a mesma credencial antes de reservar ou criar a autorização.
  const conta = await asaas.contaDoPix();
  if (!contaPixValida(conta)) {
    await banco.resultado(p.pedido, "aguardar_conta", null);
    return;
  }
  const r=await enviarPixCarteira(banco,asaas,{...p,ativo:true,jaVinculado:false,validadeSegundos:300},conta);
  const estado=r.tipo==="autorizacao"?r.estado:r.tipo==="desconhecido"?"conferir":r.tipo;
  await banco.resultado(p.pedido,estado,r.tipo==="autorizacao"?r.codigo:null);
}

export type VinculoDaAutorizacao = VinculoPix & { conta: string };
export type BancoDeAutorizacoes = {
  localizar(aviso: string): Promise<VinculoDaAutorizacao | "reconsultar" | "sem_vinculo">;
  aplicar(aviso: string, tentativa: string, estado: string): Promise<boolean>;
};
export async function conferirAutorizacaoPix(
  banco: BancoDeAutorizacoes, asaas: Pick<ClienteAsaas, "contaDoPix" | "consultarPixAutomatico">, aviso: string,
) {
  const v = await banco.localizar(aviso);
  if (typeof v === "string") return v;
  const conta = await asaas.contaDoPix();
  if (!conta || conta !== v.conta) return "reconsultar";
  const consulta = await asaas.consultarPixAutomatico(v.autorizacao, { ...v, inicialCentavos: v.centavos, validadeSegundos: 1 });
  if (consulta.tipo !== "autorizacao") return "reconsultar";
  return await banco.aplicar(aviso, v.id, consulta.estado) ? "registrado" : "reconsultar";
}

export type OrigemDaInstrucao = VinculoDaAutorizacao & { instrucao: string; cobranca: string };
export type LeituraDaInstrucao = {
  vencimento: string; data: string; estado: string; motivo: string | null; centavos: number; retentativa: number | null;
};
export type BancoDeInstrucoes = {
  localizar(aviso: string): Promise<OrigemDaInstrucao | null>;
  aplicar(aviso: string, tentativa: string, leitura: LeituraDaInstrucao): Promise<boolean>;
};

// A data de uma nova instrução pode ser posterior à da parcela. O ID da cobrança permanece o mesmo.
export async function conferirInstrucaoPix(
  banco: BancoDeInstrucoes, asaas: Pick<ClienteAsaas, "contaDoPix" | "instrucaoPix" | "pagamentoPixCarteira" | "consultarPixAutomatico">,
  aviso: string,
) {
  const v = await banco.localizar(aviso);
  if (!v || await asaas.contaDoPix() !== v.conta) return "reconsultar";
  const i = await asaas.instrucaoPix(v.instrucao);
  if (!i || i.autorizacao !== v.autorizacao || i.cobranca !== v.cobranca || (i.cliente !== null && i.cliente !== v.cliente)) return "reconsultar";
  const p = await asaas.pagamentoPixCarteira(i.cobranca);
  if (!p || p === "falha" || !p.assinatura || p.cliente !== v.cliente || p.valor !== v.centavos ||
    p.dia <= v.inicio || p.dia > v.fim || (i.retentativa ? i.data <= p.dia : i.data !== p.dia)) return "reconsultar";
  const a = await asaas.consultarPixAutomatico(v.autorizacao, { ...v, inicialCentavos: v.centavos, validadeSegundos: 1 });
  if (a.tipo !== "autorizacao" || a.assinatura !== p.assinatura) return "reconsultar";
  const leitura = { vencimento: p.dia, data: i.data, estado: i.estado, motivo: i.motivo, centavos: p.valor, retentativa: i.retentativa };
  return await banco.aplicar(aviso, v.id, leitura) ? "registrado" : "reconsultar";
}
