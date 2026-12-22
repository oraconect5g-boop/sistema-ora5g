import { describe, expect, it, vi } from "vitest";

import { lerResumoDoCaixa } from "./resumo";

vi.mock("../acesso/sessao", () => ({ FalhaDoServico: class extends Error {} }));

type Cliente = Parameters<typeof lerResumoDoCaixa>[0];
type Pagina = { data: { meio: string; valor_centavos: string }[] | null; count: number | null; error: { code: string } | null };

function banco(paginas: Pagina[]) {
  const inicios: number[] = [];
  const consulta = {
    select(campos: string, opcoes: unknown) {
      expect(campos).toBe("meio, valor_centavos");
      expect(opcoes).toEqual({ count: "exact" });
      return this;
    },
    eq(chave: string, valor: string) {
      expect([chave, valor]).toEqual(["caixa_id", "caixa-em-teste"]);
      return this;
    },
    order(campo: string, opcoes: unknown) {
      expect([campo, opcoes]).toEqual(["id", { ascending: true }]);
      return this;
    },
    range(de: number, ate: number) {
      inicios.push(de);
      expect(ate).toBe(de + 499);
      const resposta = paginas.shift();
      if (!resposta) throw new Error("Consulta além das páginas previstas");
      return Promise.resolve(resposta);
    },
  };
  const cliente = { from(tabela: string) { expect(tabela).toBe("caixa_movimentos"); return consulta; } } as unknown as Cliente;
  return { ler: () => lerResumoDoCaixa(cliente, "caixa-em-teste"), inicios };
}

const dinheiro = { meio: "dinheiro", valor_centavos: "1500" };
const fim = { data: null, count: null, error: { code: "PGRST103" } };

describe("resumo paginado do caixa", () => {
  it("avança pelo que veio; aceita fim de intervalo sem contagem e preserva um saldo real de zero", async () => {
    const api = banco([
      { data: [{ meio: "cartao_picpay", valor_centavos: "300" }, dinheiro], count: null, error: null },
      { data: [{ ...dinheiro, valor_centavos: "-1500" }], count: null, error: null }, fim,
    ]);
    const r = await api.ler();
    expect(r.naGaveta).toBe(0);
    expect(r.porMeio.get("cartao_picpay")).toBe(300);
    expect(api.inicios).toEqual([0, 2, 3]);
  });

  it.each([
    { data: null, count: null, error: { code: "57014" } },
    { data: null, count: null, error: null },
    { data: [], count: 2, error: null },
    { data: [dinheiro], count: 3, error: null },
    fim,
  ])("descarta a soma parcial com erro, mudança de total ou fim prematuro", async (segunda) => {
    const api = banco([{ data: [dinheiro], count: 2, error: null }, segunda]);
    await expect(api.ler()).rejects.toThrow("caixa_detalhes");
    expect(api.inicios).toEqual([0, 1]);
  });

  it("sem nenhum lançamento, conserva a ausência de valor em dinheiro", async () => {
    const api = banco([{ data: [], count: 0, error: null }]);
    const r = await api.ler();
    expect(r.porMeio.size).toBe(0);
    expect(r.naGaveta).toBeUndefined();
  });
});
