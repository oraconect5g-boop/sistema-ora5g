// Documento da nota emitida (lote L10a: ORA-FISC-005). Antes de guardar o arquivo no bucket privado, o servidor
// confere o que o banco não consegue ler: o PDF começa como PDF; o XML é desta nota (a chave de acesso dentro dele é
// a registrada) e o protocolo de autorização, se vier no XML, é o mesmo digitado. Nada do conteúdo vai para log.
export const TAMANHO_MAXIMO_DO_DOCUMENTO = 5 * 1024 * 1024;

export type ErroDoDocumento = "documento_tipo" | "documento_grande" | "documento_outra_nota" | "protocolo" | "protocolo_outro";
export type DocumentoConferido = { tipo: "pdf" | "xml"; contentType: "application/pdf" | "application/xml"; protocolo: string | null };

const PROTOCOLO = /^\d{15}$/;

export function conferirDocumento(bytes: Uint8Array, chaveDeAcesso: string, protocoloDigitado: string | null):
  { ok: true; documento: DocumentoConferido } | { ok: false; erro: ErroDoDocumento } {
  if (bytes.length === 0) return { ok: false, erro: "documento_tipo" };
  if (bytes.length > TAMANHO_MAXIMO_DO_DOCUMENTO) return { ok: false, erro: "documento_grande" };
  const digitado = protocoloDigitado ? protocoloDigitado.replace(/\D/g, "") : "";
  if (digitado !== "" && !PROTOCOLO.test(digitado)) return { ok: false, erro: "protocolo" };
  const inicio = new TextDecoder("latin1").decode(bytes.subarray(0, 5));
  if (inicio === "%PDF-") return { ok: true, documento: { tipo: "pdf", contentType: "application/pdf", protocolo: digitado || null } };
  let texto: string;
  try {
    texto = new TextDecoder("utf-8", { fatal: true }).decode(bytes).replace(/^﻿/, "");
  } catch {
    return { ok: false, erro: "documento_tipo" };
  }
  if (!/^\s*</.test(texto) || !/<(nfeProc|NFe|procNFe)[\s>]/.test(texto)) return { ok: false, erro: "documento_tipo" };
  const chaves = [...texto.matchAll(/Id="NFe(\d{44})"|<chNFe>(\d{44})<\/chNFe>/g)].map((m) => m[1] ?? m[2]);
  if (chaves.length === 0 || chaves.some((c) => c !== chaveDeAcesso)) return { ok: false, erro: "documento_outra_nota" };
  const doXml = /<nProt>(\d{15})<\/nProt>/.exec(texto)?.[1] ?? null;
  if (doXml && digitado && doXml !== digitado) return { ok: false, erro: "protocolo_outro" };
  return { ok: true, documento: { tipo: "xml", contentType: "application/xml", protocolo: doXml ?? (digitado || null) } };
}

/**
 * T8: só para a NF-e modelo 55 normal (finNFe=1) do pedido de venda, o XML guardado tem o valor total (vNF) igual ao
 * total da venda e o CNPJ do emitente igual ao da chave. A NF-e complementar (2), de ajuste (3) ou de devolução (4), a
 * NFC-e e a NFS-e ficam fora, sem base de valor validada; o destinatário segue na guarda da chave (o banco só tem o
 * mascarado). Quem chama confere antes com finalidadeDaNfe.
 */
export function conferirValorDaNfe(texto: string, chaveDeAcesso: string, totalDaVendaCentavos: number): "documento_valor" | "documento_emitente" | null {
  const vnf = /<total>[\s\S]*?<vNF>(\d{1,13})\.(\d{2})<\/vNF>/.exec(texto);
  if (!vnf || Number(vnf[1]) * 100 + Number(vnf[2]) !== totalDaVendaCentavos) return "documento_valor";
  const emitente = /<emit>[\s\S]*?<CNPJ>(\d{14})<\/CNPJ>/.exec(texto)?.[1];
  if (emitente !== chaveDeAcesso.slice(6, 20)) return "documento_emitente";
  return null;
}

/** A chave é de NF-e modelo 55 (posições 21-22 da chave). */
export const ehNfe55 = (chaveDeAcesso: string) => chaveDeAcesso.slice(20, 22) === "55";

/**
 * A finalidade da NF-e no XML (finNFe: 1 normal, 2 complementar, 3 ajuste, 4 devolução). Um só bloco ide com um só
 * finNFe válido; ausente, inválido, repetido ou fora do ide é "ambigua" (o XML novo é recusado antes do Storage).
 */
export function finalidadeDaNfe(texto: string): "1" | "2" | "3" | "4" | "ambigua" {
  const ides = [...texto.matchAll(/<ide>([\s\S]*?)<\/ide>/g)];
  const fora = texto.replace(/<ide>[\s\S]*?<\/ide>/g, "");
  if (ides.length !== 1 || /<finNFe[\s>]/.test(fora)) return "ambigua";
  const fins = [...(ides[0]?.[1] ?? "").matchAll(/<finNFe>([^<]*)<\/finNFe>/g)];
  const valor = fins.length === 1 ? fins[0]?.[1] : undefined;
  return valor === "1" || valor === "2" || valor === "3" || valor === "4" ? valor : "ambigua";
}
