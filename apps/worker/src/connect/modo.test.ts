import { describe, expect, it } from "vitest";
import { modoConnect } from "./modo.ts";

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
