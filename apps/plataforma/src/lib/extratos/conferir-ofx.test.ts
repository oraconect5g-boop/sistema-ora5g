import { describe, expect, it } from "vitest";

import { conferirOfx } from "./conferir-ofx";

const abertura = { saldo: 115_000, data: "2026-11-02", agencia: "1234-5", conta: "67890-1" };
const confirmou = { origemIndependente: true, fechamentoCompleto: true, banco: "999" };
const mov = (dia: string, valor: string, id: string) => `<STMTTRN><DTPOSTED>${dia}<TRNAMT>${valor}<FITID>${id}</STMTTRN>`;
const ofx = `OFXHEADER:100
<OFX><BANKMSGSRSV1><STMTTRNRS><STMTRS>
<CURDEF>BRL<BANKACCTFROM><BANKID>999<BRANCHID>1234-5<ACCTID>67890-1<ACCTTYPE>CHECKING</BANKACCTFROM>
<BANKTRANLIST><DTSTART>20261102<DTEND>20261106
${mov("20261102", "500.00", "NA-ABERTURA")}${mov("20261103", "120.00", "A")}${mov("20261106", "-20.00", "B")}
</BANKTRANLIST><LEDGERBAL><BALAMT>1250.00<DTASOF>20261106</LEDGERBAL><AVAILBAL><BALAMT>9999<DTASOF>20261106</AVAILBAL>
</STMTRS></STMTTRNRS></BANKMSGSRSV1></OFX>`;

describe("conferência informativa de saldo (FIN-006)", () => {
  it("exclui o dia da abertura já embutido e inclui o dia final sem usar AVAILBAL", () => {
    expect(conferirOfx(ofx, abertura, confirmou)).toEqual({ estado: "confere", abertura: 115_000, inicio: "2026-11-02", fim: "2026-11-06", movimentos: 10_000, calculado: 125_000, informado: 125_000, diferenca: 0 });
    expect(conferirOfx(ofx.replace("1250.00", "1260.00"), abertura, confirmou)).toMatchObject({ estado: "diferenca", informado: 126_000, calculado: 125_000, diferenca: 1000 });
  });
  it("exige confirmações explícitas de origem independente e completude", () => {
    for (const falta of [{ origemIndependente: false }, { fechamentoCompleto: false }])
      expect(conferirOfx(ofx, abertura, { ...confirmou, ...falta })).toEqual({ estado: "indisponivel", motivo: "referencia" });
  });
  it.each([
    ["<ACCTID>67890-1", "<ACCTID>67890-2", "identidade"], ["<BANKID>999", "<BANKID>111", "identidade"], ["<CURDEF>BRL", "<CURDEF>USD", "identidade"],
    ["<LEDGERBAL>", "<OTHERBAL>", "saldo"], ["<DTSTART>20261102", "<DTSTART>20261104", "corte"], ["<DTEND>20261106", "<DTEND>20261106150000", "corte"],
    ["<DTPOSTED>20261106", "<DTPOSTED>20261107", "corte"], ["<FITID>B", "<FITID>A", "movimentos"], ["-20.00", "-20.001", "movimentos"],
    ["</STMTRS>", "</STMTRS><STMTRS></STMTRS>", "arquivo"], ["</STMTTRN>\n</BANKTRANLIST>", "\n</BANKTRANLIST>", "movimentos"],
  ] as const)("recusa recorte fora do contrato: %s", (de, para, motivo) => {
    expect(conferirOfx(ofx.replace(de, para), abertura, confirmou)).toEqual({ estado: "indisponivel", motivo });
  });
});
