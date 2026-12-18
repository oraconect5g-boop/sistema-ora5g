import { cnpjValido } from "@ora5g/dominio";
import type { FatosParaEmitir } from "./fatos-para-emitir";

export function conferirEmissor({cnpj, endereco, inscricaoEstadual}: Pick<FatosParaEmitir["emitente"], "cnpj"|"endereco"|"inscricaoEstadual">, tipos: string[]) {
  const conferir: string[] = [];
  if (!cnpj || !cnpjValido(cnpj)) conferir.push("Confirmar o CNPJ da loja emissora.");
  if (!endereco?.trim()) conferir.push("Completar o endereço da loja emissora.");
  const fisicos = tipos.filter(t => ["aparelho", "acessorio", "chip"].includes(t)).length;
  if (fisicos && !inscricaoEstadual?.trim()) conferir.push("Conferir a inscrição estadual ou a condição de isenção.");
  if (!tipos.length) conferir.push("Recuperar os itens da venda.");
  if (fisicos) conferir.push("Mercadorias — conferir NF-e ou NFC-e no Base ERP da Asaas, UF, classificação e tributação por produto.");
  if (fisicos < tipos.length) conferir.push("Separar os demais itens e verificar com a contabilidade se cabe NFS-e de serviços na Asaas, NFCom ou outro documento.");
  return conferir;
}
