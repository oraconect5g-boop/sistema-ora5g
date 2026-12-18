import { it, expect } from "vitest";
import { conferirVinculoMdm } from "./mdm";
it("distingue contrato, identificação e custódia da inscrição no provedor", () => {
  const imei = "490154203237518";
  expect(conferirVinculoMdm(imei,"ativo",true)).toContain("não verificada");
  expect(conferirVinculoMdm(imei,"ativo",false)).toContain("diverge");
  expect(conferirVinculoMdm(imei,"ativo")).toContain("custódia");
  expect(conferirVinculoMdm(imei,"encerrado",true)).toContain("Sem contrato");
  expect(conferirVinculoMdm("123","ativo",true)).toContain("Confira o IMEI");
});
