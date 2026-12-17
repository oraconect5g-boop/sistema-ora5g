import { avaliarPix, type ParcelaPix } from "@ora5g/dominio/pix-automatico";
import type { ClienteAsaas, RetornoPixAutomatico } from "./asaas.ts";

type Pedido = Parameters<ClienteAsaas["autorizarCarteiraPix"]>[0] & {
  unidade: string; clienteLocal: string;
};
export type BancoPixCarteira = {
  reservar(p: Pedido): Promise<string | null>;
  responder(id: string, estado: string, autorizacao: string | null): Promise<boolean>;
};

// Executar apenas após verificar o vínculo do cliente da loja com a conta Asaas.
// Falha depois da reserva deixa o contrato em conferência, sem reenviar o POST.
export async function enviarPixCarteira(banco: BancoPixCarteira,
  asaas: Pick<ClienteAsaas,"autorizarCarteiraPix">, pedido: Pedido): Promise<RetornoPixAutomatico> {
  const parcelas = pedido.parcelas.filter(x=>pedido.carteira!=="locacao" || x.tipo!=="caucao")
    .map(({id,numero,vencimento,centavos,situacao,tipo}):ParcelaPix=>({id,numero,vencimento,centavos,situacao,tipo}))
    .sort((a,b)=>a.numero-b.numero);
  const p={...pedido,parcelas};
  const plano=avaliarPix(p.carteira,parcelas,p.hoje);
  if (!plano.apto || !plano.hoje || p.ativo!==true || p.jaVinculado!==false || !/^cus_[a-zA-Z0-9_-]{1,76}$/.test(p.cliente)
    || !Number.isInteger(p.validadeSegundos) || p.validadeSegundos<1 || p.validadeSegundos>2147483647) return {tipo:"invalido"};
  const tentativa=await banco.reservar(p);
  if (!tentativa) return {tipo:"indisponivel"};
  let r: RetornoPixAutomatico;
  try {
    r=await asaas.autorizarCarteiraPix(p);
  } catch {
    r={tipo:"desconhecido"};
  }
  const estado=r.tipo==="autorizacao"?r.estado:r.tipo==="recusado"?"recusado":"conferir";
  const salvo=await banco.responder(tentativa,estado,r.tipo==="autorizacao"?r.id:null);
  return salvo?r:{tipo:"desconhecido"};
}
