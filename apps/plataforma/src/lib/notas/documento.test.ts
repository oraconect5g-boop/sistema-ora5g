// Conferência do documento da nota emitida antes de guardar (lote L10a, ORA-FISC-005; J06 leitura estrutural).
// Arquivos fictícios: nada é emitido nem enviado.
import { describe, expect, it } from "vitest";

import { conferirDocumento, conferirValorDaNfe, ehNfe55, finalidadeDaNfe, TAMANHO_MAXIMO_DO_DOCUMENTO } from "./documento";
import { centavosDoDecimal, ELEMENTOS_MAXIMOS, lerNfe, PROFUNDIDADE_MAXIMA, TEXTO_MAXIMO_DO_CAMPO } from "./nfe-xml";

const NS = 'xmlns="http://www.portalfiscal.inf.br/nfe"';
const CHAVE = "41261111222333000181650010000007011123456781";
const bytes = (texto: string) => new TextEncoder().encode(texto);
const xml = (chave = CHAVE, protocolo = "141260000123456", prot = `<chNFe>${chave}</chNFe><nProt>${protocolo}</nProt>`) =>
  `<?xml version="1.0" encoding="UTF-8"?><nfeProc ${NS} versao="4.00"><NFe><infNFe Id="NFe${chave}" versao="4.00"></infNFe></NFe><protNFe><infProt>${prot}</infProt></protNFe></nfeProc>`;

describe("conferirDocumento (L10a)", () => {
  it("PDF pelo começo do arquivo; protocolo digitado vai junto", () => {
    expect(conferirDocumento(bytes("%PDF-1.7\n..."), CHAVE, "1412 6000 0123 456")).toEqual({ ok: true, documento: { tipo: "pdf", contentType: "application/pdf", protocolo: "141260000123456" }, nfe: null });
    expect(conferirDocumento(bytes("%PDF-1.4"), CHAVE, null)).toMatchObject({ ok: true, documento: { protocolo: null } });
  });

  it("XML desta nota: a chave confere e o protocolo sai do próprio XML", () => {
    expect(conferirDocumento(bytes(xml()), CHAVE, null)).toMatchObject({ ok: true, documento: { tipo: "xml", contentType: "application/xml", protocolo: "141260000123456" } });
    expect(conferirDocumento(bytes(`﻿${xml()}`), CHAVE, "141260000123456")).toMatchObject({ ok: true });
    expect(conferirDocumento(bytes(`<NFe ${NS}><infNFe Id="NFe${CHAVE}"/></NFe>`), CHAVE, null)).toMatchObject({ ok: true, documento: { protocolo: null } });
  });

  it("recusa XML de outra nota, sem chave, protocolo diferente ou inválido, arquivo vazio, grande ou de outro tipo", () => {
    expect(conferirDocumento(bytes(xml(CHAVE.replace(/1$/, "2"))), CHAVE, null)).toEqual({ ok: false, erro: "documento_outra_nota" });
    expect(conferirDocumento(bytes(`<?xml version="1.0"?><nfeProc ${NS}></nfeProc>`), CHAVE, null)).toEqual({ ok: false, erro: "documento_outra_nota" });
    expect(conferirDocumento(bytes(xml()), CHAVE, "141260000999999")).toEqual({ ok: false, erro: "protocolo_outro" });
    expect(conferirDocumento(bytes("%PDF-1.7"), CHAVE, "123")).toEqual({ ok: false, erro: "protocolo" });
    expect(conferirDocumento(new Uint8Array(), CHAVE, null)).toEqual({ ok: false, erro: "documento_tipo" });
    expect(conferirDocumento(new Uint8Array(TAMANHO_MAXIMO_DO_DOCUMENTO + 1), CHAVE, null)).toEqual({ ok: false, erro: "documento_grande" });
    expect(conferirDocumento(bytes("<html><body>nota</body></html>"), CHAVE, null)).toEqual({ ok: false, erro: "documento_tipo" });
    expect(conferirDocumento(new Uint8Array([0xff, 0xfe, 0x00, 0x41]), CHAVE, null)).toEqual({ ok: false, erro: "documento_tipo" });
  });
});

describe("J06: leitura estrutural do XML", () => {
  const recusa = (texto: string) => expect(conferirDocumento(bytes(texto), CHAVE, null), texto.slice(0, 80)).toEqual({ ok: false, erro: "documento_tipo" });

  it("recusa DTD, entidade desconhecida, XML malformado, raiz fora do leiaute e o namespace errado", () => {
    recusa(`<!DOCTYPE nfeProc [<!ENTITY x "1">]>${xml().replace(/^<\?xml[^>]*>/, "")}`);
    recusa(xml().replace("<infProt>", "<infProt>&x;"));
    recusa(xml().replace("</protNFe>", ""));
    recusa(xml().replace(/versao="4.00">/, 'versao="4.00" versao="4.00">'));
    recusa(xml().replaceAll("nfeProc", "procNFe"));
    recusa(xml().replace(NS, ""));
    recusa(xml().replace(NS, 'xmlns="http://example.invalid/nfe"'));
  });

  it("recusa acima dos limites de profundidade e de elementos", () => {
    const fundo = "<a>".repeat(PROFUNDIDADE_MAXIMA) + "</a>".repeat(PROFUNDIDADE_MAXIMA);
    recusa(xml().replace("<protNFe>", `${fundo}<protNFe>`));
    expect(conferirDocumento(bytes(xml().replace("<protNFe>", `${"<a>".repeat(PROFUNDIDADE_MAXIMA - 3)}${"</a>".repeat(PROFUNDIDADE_MAXIMA - 3)}<protNFe>`)), CHAVE, null)).toMatchObject({ ok: true });
    recusa(xml().replace("<protNFe>", `${"<b/>".repeat(ELEMENTOS_MAXIMOS)}<protNFe>`));
  });

  it("campo com mais de 128 caracteres recusa o arquivo; 128 passa", () => {
    expect(lerNfe(nfe({ vnf: "1".repeat(TEXTO_MAXIMO_DO_CAMPO) }))).not.toBeNull();
    expect(lerNfe(nfe({ vnf: "1".repeat(TEXTO_MAXIMO_DO_CAMPO + 1) }))).toBeNull();
  });

  it("o namespace oficial com prefixo vale como o padrão", () => {
    const prefixado = nfe().replace(NS, 'xmlns:n="http://www.portalfiscal.inf.br/nfe"').replace(/<(\/?)([A-Za-z])/g, "<$1n:$2");
    const campos = lerNfe(prefixado);
    expect(campos && finalidadeDaNfe(campos)).toBe("1");
    expect(campos && conferirValorDaNfe(campos, CHAVE55, 123_456)).toBeNull();
    const comProt = xml().replace(NS, 'xmlns:n="http://www.portalfiscal.inf.br/nfe"').replace(/<(\/?)([A-Za-z])/g, "<$1n:$2");
    expect(conferirDocumento(bytes(comProt), CHAVE, null)).toMatchObject({ ok: true, documento: { protocolo: "141260000123456" } });
  });

  it("nfeProc exige chNFe e nProt juntos, uma vez cada; a NFe avulsa pode vir sem eles", () => {
    recusa(xml(CHAVE, undefined, `<chNFe>${CHAVE}</chNFe>`));
    recusa(xml(CHAVE, undefined, "<nProt>141260000123456</nProt>"));
    recusa(xml().replace(/<protNFe>.*<\/protNFe>/, ""));
    expect(conferirDocumento(bytes(`<NFe ${NS}><infNFe Id="NFe${CHAVE}"/></NFe>`), CHAVE, null)).toMatchObject({ ok: true });
  });

  it("chave e protocolo só nos caminhos diretos: repetidos recusam; em comentário ou outro namespace não contam", () => {
    const outra = CHAVE.replace(/1$/, "2");
    expect(conferirDocumento(bytes(xml().replace("</NFe>", `<infNFe Id="NFe${CHAVE}"/></NFe>`)), CHAVE, null)).toEqual({ ok: false, erro: "documento_outra_nota" });
    expect(conferirDocumento(bytes(xml(CHAVE, undefined, `<chNFe>${CHAVE}</chNFe><chNFe>${CHAVE}</chNFe>`)), CHAVE, null)).toEqual({ ok: false, erro: "documento_outra_nota" });
    expect(conferirDocumento(bytes(xml(CHAVE, undefined, "<nProt>141260000123456</nProt><nProt>141260000123456</nProt>")), CHAVE, null)).toEqual({ ok: false, erro: "documento_tipo" });
    expect(conferirDocumento(bytes(xml(CHAVE, undefined, "<nProt>12345</nProt>")), CHAVE, null)).toEqual({ ok: false, erro: "documento_tipo" });
    const enfeitado = xml().replace("<infProt>", `<infProt><!-- <chNFe>${outra}</chNFe> --><x:chNFe xmlns:x="urn:outro">${outra}</x:chNFe>`);
    expect(conferirDocumento(bytes(enfeitado), CHAVE, null)).toMatchObject({ ok: true });
  });
});

// T8: XMLs fictícios de NF-e 55 (nada é emitido nem enviado).
const CHAVE55 = "41261111222333000181550010000007011123456781";
const nfe = (o: { fin?: string; vnf?: string; emit?: string; extra?: string; mod?: string } = {}) =>
  `<nfeProc ${NS}><NFe><infNFe Id="NFe${CHAVE55}"><ide>${o.mod ?? "<mod>55</mod>"}${o.fin ?? "<finNFe>1</finNFe>"}</ide>` +
  `<emit><CNPJ>${o.emit ?? "11222333000181"}</CNPJ></emit><dest><CNPJ>11222333000181</CNPJ></dest>` +
  `<total><ICMSTot><vProd>1</vProd><vNF>${o.vnf ?? "1234.56"}</vNF></ICMSTot></total>${o.extra ?? ""}</infNFe></NFe></nfeProc>`;
const ler = (texto: string) => {
  const campos = lerNfe(texto);
  if (!campos) throw new Error("XML de teste malformado");
  return campos;
};

describe("conferência do valor da NF-e 55 (T8)", () => {
  it("a chave diz o modelo: 55 entra, 65 (NFC-e) não", () => {
    expect(ehNfe55(CHAVE55)).toBe(true);
    expect(ehNfe55(CHAVE)).toBe(false);
  });

  it("finalidade 1 a 6 no ide do modelo 55; ausente, inválida, repetida, ide repetido ou outro modelo é ambígua", () => {
    for (const f of ["1", "2", "3", "4", "5", "6"] as const) expect(finalidadeDaNfe(ler(nfe({ fin: `<finNFe>${f}</finNFe>` })))).toBe(f);
    expect(finalidadeDaNfe(ler(nfe({ fin: "" })))).toBe("ambigua");
    expect(finalidadeDaNfe(ler(nfe({ fin: "<finNFe>7</finNFe>" })))).toBe("ambigua");
    expect(finalidadeDaNfe(ler(nfe({ fin: "<finNFe> 1</finNFe>" })))).toBe("ambigua");
    expect(finalidadeDaNfe(ler(nfe({ fin: "<finNFe>1</finNFe><finNFe>1</finNFe>" })))).toBe("ambigua");
    expect(finalidadeDaNfe(ler(nfe({ extra: "<ide><finNFe>1</finNFe></ide>" })))).toBe("ambigua");
    expect(finalidadeDaNfe(ler(nfe({ mod: "<mod>65</mod>" })))).toBe("ambigua");
    expect(finalidadeDaNfe(ler(nfe({ mod: "" })))).toBe("ambigua");
    // finNFe oficial fora do ide segue ambígua (regra anterior); em outro namespace ou em comentário não conta
    expect(finalidadeDaNfe(ler(nfe({ extra: "<infAdic><finNFe>2</finNFe></infAdic>" })))).toBe("ambigua");
    expect(finalidadeDaNfe(ler(nfe({ extra: "<finNFe>1</finNFe>" })))).toBe("ambigua");
    expect(finalidadeDaNfe(ler(nfe({ extra: '<x:finNFe xmlns:x="urn:outro">2</x:finNFe>' })))).toBe("1");
    expect(finalidadeDaNfe(ler(nfe({ fin: "<!-- <finNFe>1</finNFe> -->" })))).toBe("ambigua");
  });

  it("vNF igual ao total passa; um centavo a mais ou a menos, fora do leiaute, ausente ou só em comentário bloqueia", () => {
    expect(conferirValorDaNfe(ler(nfe()), CHAVE55, 123_456)).toBeNull();
    for (const vnf of ["1234.57", "1234.55", "1234.5", "1234", "01234.56", "1234.560", "-1234.56", " 1234.56"]) {
      expect(conferirValorDaNfe(ler(nfe({ vnf })), CHAVE55, 123_456), vnf).toBe("documento_valor");
    }
    expect(conferirValorDaNfe(ler(nfe().replace(/<vNF>.*<\/vNF>/, "")), CHAVE55, 123_456)).toBe("documento_valor");
    expect(conferirValorDaNfe(ler(nfe().replace("<vNF>1234.56</vNF>", "<!-- <vNF>1234.56</vNF> -->")), CHAVE55, 123_456)).toBe("documento_valor");
    expect(conferirValorDaNfe(ler(nfe({ vnf: "<![CDATA[1234.56]]>" })), CHAVE55, 123_456)).toBe("documento_valor");
    expect(conferirValorDaNfe(ler(nfe({ vnf: "1234<!-- -->.56" })), CHAVE55, 123_456)).toBe("documento_valor");
    expect(conferirValorDaNfe(ler(nfe({ extra: "<total><ICMSTot><vNF>1234.56</vNF></ICMSTot></total>" })), CHAVE55, 123_456)).toBe("documento_valor");
  });

  it("o emitente é o CNPJ do emit, uma vez; o do destinatário não conta", () => {
    expect(conferirValorDaNfe(ler(nfe({ emit: "99888777000166" })), CHAVE55, 123_456)).toBe("documento_emitente");
    expect(conferirValorDaNfe(ler(nfe().replace("<emit><CNPJ>11222333000181</CNPJ></emit>", "<emit/>")), CHAVE55, 123_456)).toBe("documento_emitente");
    expect(conferirValorDaNfe(ler(nfe({ emit: "11222333000181</CNPJ><CNPJ>11222333000181" })), CHAVE55, 123_456)).toBe("documento_emitente");
  });

  it("centavos seguros: até 13 inteiros e sempre 2 decimais", () => {
    expect(centavosDoDecimal("1234")).toBeNull();
    expect(centavosDoDecimal("9999999999999.99")).toBe(999_999_999_999_999);
    expect(centavosDoDecimal("0.00")).toBe(0);
    expect(centavosDoDecimal("10000000000000.00")).toBeNull();
    expect(centavosDoDecimal("1e3")).toBeNull();
    expect(centavosDoDecimal(null)).toBeNull();
  });
});
