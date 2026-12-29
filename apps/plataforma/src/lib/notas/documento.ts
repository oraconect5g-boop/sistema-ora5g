// Documento da nota emitida (lote L10a: ORA-FISC-005). Antes de guardar o arquivo no bucket privado, o servidor
// confere o que o banco não consegue ler: o PDF começa como PDF; o XML é desta nota (a chave de acesso dentro dele é
// a registrada) e o protocolo de autorização, se vier no XML, é o mesmo digitado. Nada do conteúdo vai para log.
// J06: o XML é lido pela estrutura (nfe-xml.ts), não por expressão regular sobre o texto.
import { centavosDoDecimal, lerNfe, type CamposNfe } from "./nfe-xml";

export const TAMANHO_MAXIMO_DO_DOCUMENTO = 5 * 1024 * 1024;

export type ErroDoDocumento = "documento_tipo" | "documento_grande" | "documento_outra_nota" | "protocolo" | "protocolo_outro";
export type DocumentoConferido = { tipo: "pdf" | "xml"; contentType: "application/pdf" | "application/xml"; protocolo: string | null };

const PROTOCOLO = /^\d{15}$/;

export function conferirDocumento(bytes: Uint8Array, chaveDeAcesso: string, protocoloDigitado: string | null):
  { ok: true; documento: DocumentoConferido; nfe: CamposNfe | null } | { ok: false; erro: ErroDoDocumento } {
  if (bytes.length === 0) return { ok: false, erro: "documento_tipo" };
  if (bytes.length > TAMANHO_MAXIMO_DO_DOCUMENTO) return { ok: false, erro: "documento_grande" };
  const digitado = protocoloDigitado ? protocoloDigitado.replace(/\D/g, "") : "";
  if (digitado !== "" && !PROTOCOLO.test(digitado)) return { ok: false, erro: "protocolo" };
  const inicio = new TextDecoder("latin1").decode(bytes.subarray(0, 5));
  if (inicio === "%PDF-") return { ok: true, documento: { tipo: "pdf", contentType: "application/pdf", protocolo: digitado || null }, nfe: null };
  let texto: string;
  try {
    texto = new TextDecoder("utf-8", { fatal: true }).decode(bytes).replace(/^﻿/, "");
  } catch {
    return { ok: false, erro: "documento_tipo" };
  }
  const nfe = lerNfe(texto);
  if (!nfe) return { ok: false, erro: "documento_tipo" };
  // a chave: o Id do infNFe, uma vez, e o chNFe do protocolo, se vier, uma vez; os dois iguais à registrada
  if (nfe.id.valor !== `NFe${chaveDeAcesso}` || nfe.chNFe.vezes > 1 || (nfe.chNFe.vezes === 1 && nfe.chNFe.valor !== chaveDeAcesso)) {
    return { ok: false, erro: "documento_outra_nota" };
  }
  if (nfe.nProt.vezes > 1 || (nfe.nProt.vezes === 1 && !PROTOCOLO.test(nfe.nProt.valor ?? ""))) return { ok: false, erro: "documento_tipo" };
  // nfeProc traz o protocolo: chNFe e nProt juntos, uma vez cada; a NFe avulsa pode vir sem eles
  if (nfe.processada && (nfe.chNFe.vezes !== 1 || nfe.nProt.vezes !== 1)) return { ok: false, erro: "documento_tipo" };
  const doXml = nfe.nProt.valor;
  if (doXml && digitado && doXml !== digitado) return { ok: false, erro: "protocolo_outro" };
  return { ok: true, documento: { tipo: "xml", contentType: "application/xml", protocolo: doXml ?? (digitado || null) }, nfe };
}

/**
 * T8: só para a NF-e modelo 55 normal (finNFe=1) do pedido de venda, o XML guardado tem o valor total (vNF) igual ao
 * total da venda e o CNPJ do emitente igual ao da chave. A NF-e complementar (2), de ajuste (3) ou de devolução (4), a
 * NFC-e e a NFS-e ficam fora, sem base de valor validada; o destinatário segue na guarda da chave (o banco só tem o
 * mascarado). Quem chama confere antes com finalidadeDaNfe.
 */
export function conferirValorDaNfe(nfe: CamposNfe, chaveDeAcesso: string, totalDaVendaCentavos: number): "documento_valor" | "documento_emitente" | null {
  if (centavosDoDecimal(nfe.vNF.valor) !== totalDaVendaCentavos) return "documento_valor";
  if (nfe.cnpjEmitente.valor !== chaveDeAcesso.slice(6, 20)) return "documento_emitente";
  return null;
}

/** A chave é de NF-e modelo 55 (posições 21-22 da chave). */
export const ehNfe55 = (chaveDeAcesso: string) => chaveDeAcesso.slice(20, 22) === "55";

export type FinalidadeDaNfe = "1" | "2" | "3" | "4" | "5" | "6";

/**
 * A finalidade da NF-e no XML (finNFe: 1 normal, 2 complementar, 3 ajuste, 4 devolução, 5 crédito, 6 débito), no ide do
 * modelo 55. finNFe ou mod ausente, inválido ou repetido (inclusive por ide repetido) é "ambigua" (o XML novo é
 * recusado antes do Storage). 5 e 6 são reconhecidos, mas este fluxo de venda não os recebe: quem chama recusa com
 * erro próprio (documento_finalidade_fora_fluxo), não como XML inválido.
 */
export function finalidadeDaNfe(nfe: CamposNfe): FinalidadeDaNfe | "ambigua" {
  if (nfe.mod.valor !== "55") return "ambigua";
  const valor = nfe.finNFe.valor;
  return valor === "1" || valor === "2" || valor === "3" || valor === "4" || valor === "5" || valor === "6" ? valor : "ambigua";
}
