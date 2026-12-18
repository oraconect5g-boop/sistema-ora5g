import { describe, expect, it } from "vitest";
import { conferirAlocacoesLocacao, type ObrigacaoLocacao } from "./locacao-recebimentos";

const r = { organizacaoId: "rede", contratoId: "locacao", valorConfirmado: 29_990, valorJaAlocado: 0 };
const caucao: ObrigacaoLocacao = { id: "c", organizacaoId: "rede", contratoId: "locacao", tipo: "caucao", situacao: "aberta", valorDevido: 20_000 };
const mensalidade: ObrigacaoLocacao = { ...caucao, id: "m1", tipo: "mensalidade", valorDevido: 9_990 };
const m2 = { ...mensalidade, id: "m2" };
const a = { parcelaId: "m1", valor: 9_990 };
const b = { parcelaId: "m2", valor: 9_990 };
describe("LOC-b — alocação de recebimentos confirmados, sem efeitos externos", () => {
  it("separa caução e primeira mensalidade no recebimento da entrega", () => {
    expect(conferirAlocacoesLocacao(r, [caucao, mensalidade], [{ parcelaId: "c", valor: 20_000 }, a]))
      .toEqual({ ok: true, caucao: 20_000, mensalidades: 9_990, alocado: 29_990, naoAlocado: 0, integralmenteAlocado: true });
  });
  it("permite agrupamento de duas mensalidades com valor suficiente", () => {
    expect(conferirAlocacoesLocacao({ ...r, valorConfirmado: 19_980 }, [mensalidade, m2], [a,b])).toMatchObject({ ok: true, alocado: 19_980, caucao: 0, naoAlocado: 0 });
  });
  it("recusa baixar duas mensalidades com um único recebimento insuficiente", () => {
    expect(conferirAlocacoesLocacao({ ...r, valorConfirmado: 9_990 }, [mensalidade, m2], [a,b])).toEqual({ ok: false, recusa: "saldo_insuficiente" });
  });
  it("considera alocações anteriores do mesmo recebimento", () => {
    expect(conferirAlocacoesLocacao({ ...r, valorConfirmado: 9_990, valorJaAlocado: 9_990 }, [m2], [b])).toEqual({ ok: false, recusa: "saldo_insuficiente" });
  });
  it("não presume destinação de valor excedente", () => {
    expect(conferirAlocacoesLocacao(r, [mensalidade], [a])).toMatchObject({ ok: true, naoAlocado: 20_000, integralmenteAlocado: false });
  });
  it("recusa parcela repetida", () => {
    expect(conferirAlocacoesLocacao(r, [mensalidade], [a,a])).toEqual({ ok: false, recusa: "parcela_duplicada" });
  });
  it("recusa parcela inexistente", () => {
    expect(conferirAlocacoesLocacao(r, [mensalidade], [b])).toEqual({ ok: false, recusa: "parcela_inexistente" });
  });
  it.each([{ contratoId: "outro" }, { organizacaoId: "outra" }])("recusa obrigação de outro contrato ou rede: %o", extra => {
    expect(conferirAlocacoesLocacao(r, [{ ...mensalidade, ...extra }], [a])).toEqual({ ok: false, recusa: "fora_do_contrato" });
  });
  it.each(["paga", "cancelada"] as const)("recusa parcela %s", situacao => {
    expect(conferirAlocacoesLocacao(r, [{ ...mensalidade, situacao }], [a])).toEqual({ ok: false, recusa: "parcela_nao_aberta" });
  });
  it.each([1, 9_991])("não inventa baixa parcial ou adicional de %s centavos", valor => {
    expect(conferirAlocacoesLocacao(r, [mensalidade], [{ ...a, valor }])).toEqual({ ok: false, recusa: "valor_divergente" });
  });
  it.each([-1, 0, 1.5, Number.NaN, Number.MAX_SAFE_INTEGER + 1])("recusa valor inválido %s", valorConfirmado => {
    expect(conferirAlocacoesLocacao({ ...r, valorConfirmado }, [mensalidade], [a])).toEqual({ ok: false, recusa: "dados_invalidos" });
  });
  it("não confirma recebimento sem nenhuma destinação", () => {
    expect(conferirAlocacoesLocacao(r, [mensalidade], [])).toEqual({ ok: false, recusa: "sem_alocacoes" });
  });
});
