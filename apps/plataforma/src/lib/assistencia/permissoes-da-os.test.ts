import { describe, expect, it, vi } from "vitest";

import { acoesDoOrcamento, avisoDaAtribuicao, unidadesParaEstorno } from "./permissoes-da-os";

describe("unidades de estoque que podem receber o estorno de uma OS aberta", () => {
  const pecas = [
    { unidade_id: "atual", devolvida_em: null },
    { unidade_id: "anterior", devolvida_em: null },
    { unidade_id: "anterior", devolvida_em: null },
    { unidade_id: "outra", devolvida_em: null },
    { unidade_id: "encerrada", devolvida_em: "2026-12-19" },
  ];

  it("o técnico responsável só recebe a opção para peças da assistência em que atua", async () => {
    const consulta = vi.fn(async () => true);
    expect(await unidadesParaEstorno(pecas, "atual", { tecnico: true, gerencia: false }, consulta)).toEqual({ permitidas: new Set(["atual"]), indisponiveis: new Set() });
    expect(consulta).not.toHaveBeenCalled();
  });

  it("a gerência da OS só recebe a opção na assistência anterior se puder geri-la", async () => {
    const consulta = vi.fn(async (unidade: string) => unidade === "anterior");
    expect(await unidadesParaEstorno(pecas, "atual", { tecnico: false, gerencia: true }, consulta)).toEqual({ permitidas: new Set(["atual", "anterior"]), indisponiveis: new Set() });
    expect(consulta.mock.calls.map(([unidade]) => unidade).sort()).toEqual(["anterior", "outra"]);
  });

  it("uma consulta indisponível só bloqueia a respectiva unidade e mantém o erro distinto da recusa", async () => {
    const avaliar = async (unidade: string) => {
      if (unidade === "anterior") throw new Error("rede indisponível");
      return false;
    };
    const consulta = await unidadesParaEstorno(pecas, "atual", { tecnico: false, gerencia: true }, avaliar);
    expect(consulta).toEqual({ permitidas: new Set(["atual"]), indisponiveis: new Set(["anterior"]) });
  });

  it("um leitor não recebe opção de estorno em nenhuma unidade", async () => {
    const consulta = vi.fn(async () => true);
    expect(await unidadesParaEstorno(pecas, "atual", { tecnico: false, gerencia: false }, consulta)).toEqual({ permitidas: new Set(), indisponiveis: new Set() });
    expect(consulta).not.toHaveBeenCalled();
  });
});

describe("orçamento vigente após encaminhar a OS", () => {
  const tecnico = { tecnico: true, gerencia: false };
  const gerencia = { tecnico: false, gerencia: true };

  it("uma proposta pendente de outra atribuição avisa antes de o técnico preencher o formulário", () => {
    expect(avisoDaAtribuicao("aguardando_cliente", false)).toContain("atribuição anterior");
    expect(acoesDoOrcamento("aguardando_cliente", false, true, tecnico)).toEqual({ podeOrcar: false, podeConcluir: false, podeUsarPeca: false });
    expect(acoesDoOrcamento("aguardando_cliente", false, true, gerencia).podeOrcar).toBe(true);
    expect(acoesDoOrcamento("aguardando_cliente", true, true, tecnico).podeOrcar).toBe(true);
  });

  it.each([tecnico, gerencia])("uma aprovação antiga exige nova proposta e resposta do cliente", (pela) => {
    expect(avisoDaAtribuicao("aprovado", false)).toContain("nova aprovação");
    expect(acoesDoOrcamento("aprovado", false, true, pela)).toEqual({ podeOrcar: true, podeConcluir: false, podeUsarPeca: false });
    expect(acoesDoOrcamento("aprovado", true, true, pela)).toEqual({ podeOrcar: true, podeConcluir: true, podeUsarPeca: true });
    expect(avisoDaAtribuicao("aprovado", true)).toBeNull();
  });

  it("trata recusa, conserto concluído e ausência de confirmação sem presumir aprovação", () => {
    expect(acoesDoOrcamento("recusado", false, true, tecnico)).toEqual({ podeOrcar: true, podeConcluir: false, podeUsarPeca: false });
    expect(acoesDoOrcamento("concluido", false, true, gerencia)).toEqual({ podeOrcar: false, podeConcluir: false, podeUsarPeca: false });
    expect(acoesDoOrcamento("concluido", true, true, tecnico)).toEqual({ podeOrcar: false, podeConcluir: false, podeUsarPeca: true });
    expect(acoesDoOrcamento("aprovado", null, true, tecnico)).toEqual({ podeOrcar: true, podeConcluir: false, podeUsarPeca: false });
    expect(avisoDaAtribuicao("aprovado", null)).toContain("Não foi possível confirmar");
  });

  it("não libera trabalho fora da custódia do técnico ou sem mandato", () => {
    const semAcoes = { podeOrcar: false, podeConcluir: false, podeUsarPeca: false };
    expect(acoesDoOrcamento("aprovado", true, false, tecnico)).toEqual(semAcoes);
    expect(acoesDoOrcamento("aprovado", true, true, { tecnico: false, gerencia: false })).toEqual(semAcoes);
  });
});
