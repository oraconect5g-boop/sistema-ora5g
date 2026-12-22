import { describe, expect, it } from "vitest";

import { lerHistoricoDoInventario, type ContagemDoInventario } from "./historico-do-inventario";

function contagem(numero: number): ContagemDoInventario {
  return {
    numero, variante_id: numero % 2 ? "A" : "B", contado_por: numero === 5001 ? "operador" : "colega",
    desconhecidos: numero === 5003 ? ["codigo-para-conferir"] : [], fora_da_loja: [], outra_variacao: [],
  };
}

describe("trilha do inventário", () => {
  it("preserva participação, última leitura e recontagens além de 5.000 registros com teto reduzido", async () => {
    const linhas = Array.from({ length: 5003 }, (_, i) => contagem(i + 1));
    const resumo = await lerHistoricoDoInventario((de, ate) => Promise.resolve({
      data: linhas.slice(de, Math.min(de + 70, ate + 1)), error: null,
    }), "operador");
    expect(resumo?.contou).toBe(true);
    expect(resumo?.porVariante.get("A")).toMatchObject({ vezes: 2502, ultima: { numero: 5003, desconhecidos: ["codigo-para-conferir"] } });
    expect(resumo?.porVariante.get("B")).toMatchObject({ vezes: 2501, ultima: { numero: 5002 } });
  });

  it("distingue trilha vazia e fim de página de uma falha no meio da consulta", async () => {
    const vazia = await lerHistoricoDoInventario(() => Promise.resolve({ data: [], error: null }), "operador");
    expect(vazia?.porVariante.size).toBe(0);
    expect(vazia?.contou).toBe(false);
    const porPaginas = (code: string) => lerHistoricoDoInventario((de) =>
      Promise.resolve(de === 0 ? { data: [contagem(1)], error: null } : { data: null, error: { code } }), "operador");
    expect((await porPaginas("PGRST103"))?.porVariante.get("A")?.vezes).toBe(1);
    expect(await porPaginas("503")).toBeNull();
  });
});
