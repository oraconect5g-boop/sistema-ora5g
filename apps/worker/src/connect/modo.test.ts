import { describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import { conferirLoteRecargas, modoConnect } from "./modo.ts";

describe("opções do processador da Nogle", () => {
  it("somente a rotina sem parâmetros faz envio normal", () => {
    expect(modoConnect([])).toBe("normal");
    for (const chave of ["--listas", "--estoque", "--transferencias", "--consultas", "--acoes", "--somente-reconsulta", "--conciliar"]) {
      expect(modoConnect([chave])).toBe(chave);
      expect(modoConnect([chave, "--somente-reconsulta"])).toBeNull();
    }
  });
  it("recusa opções erradas e datas inválidas sem cair no envio", () => {
    for (const args of [["--somente-reconsultar"], ["--de", "2026-12-15"], ["--conciliar", "--ate"], ["--conciliar", "--de", "2026-02-30"], ["--conciliar", "--de", "2026-01-01", "--de", "2026-01-02"]]) {
      expect(modoConnect(args)).toBeNull();
    }
    expect(modoConnect(["--conciliar", "--de", "2026-12-01", "--ate", "2026-12-15"])).toBe("--conciliar");
  });
});

it("reconsulta limitada exige quantidade e a mesma lista de recargas",()=>{
  const modo="--reconsultar-recargas";
  const lote=createHash("sha256").update("a,b").digest("hex");
  expect(modoConnect([modo,"2",lote])).toBe(modo);
  for(const args of [[],["1"],["0",lote],["51",lote],["2","x"],["2",lote,"--acoes"]]){
    expect(modoConnect([modo,...args])).toBeNull();
  }
  expect(conferirLoteRecargas(["b","a"],2,lote)).toBe(true);
  expect(conferirLoteRecargas(["a","b"],1,lote)).toBe(false);
  expect(conferirLoteRecargas(["a","a"],2,lote)).toBe(false);
  expect(conferirLoteRecargas(["a","c"],2,lote)).toBe(false);
});
