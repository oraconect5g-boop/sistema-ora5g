import { cnpjValido } from "@ora5g/dominio";
import type { FatosParaEmitir } from "./fatos-para-emitir";

export function pendenciasCadastraisEmissor({cnpj, endereco, inscricaoEstadual}: Pick<FatosParaEmitir["emitente"], "cnpj"|"endereco"|"inscricaoEstadual">, tipos: string[]) {
  const conferir: string[] = [];
  if (!cnpj || !cnpjValido(cnpj)) conferir.push("Confirmar o CNPJ da loja emissora.");
  if (!endereco?.trim()) conferir.push("Completar o endereço da loja emissora.");
  const fisicos = tipos.filter(t => ["aparelho", "acessorio", "chip"].includes(t)).length;
  if (fisicos && !inscricaoEstadual?.trim()) conferir.push("Conferir a inscrição estadual ou a condição de isenção.");
  if (!tipos.length) conferir.push("Recuperar os itens da venda.");
  return conferir;
}

export function conferirEmissor(emitente: Pick<FatosParaEmitir["emitente"], "cnpj"|"endereco"|"inscricaoEstadual">, tipos: string[]) {
  const conferir = pendenciasCadastraisEmissor(emitente, tipos);
  const fisicos = tipos.filter(t => ["aparelho", "acessorio", "chip"].includes(t)).length;
  if (fisicos) conferir.push(
    "NF-e (modelo 55): confirme se a loja está habilitada a emitir pelo Base ERP.",
    "NFC-e (modelo 65): confirme com a contabilidade qual emissor usar na UF da loja.",
  );
  if (fisicos < tipos.length) conferir.push("Separar os demais itens e verificar com a contabilidade se cabe NFS-e de serviços na Asaas, NFCom ou outro documento.");
  return conferir;
}
