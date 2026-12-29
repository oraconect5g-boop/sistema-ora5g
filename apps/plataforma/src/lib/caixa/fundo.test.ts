// S3 (26/12): a leitura do fundo fixo da loja, com o banco simulado.
import { describe, expect, it } from "vitest";

import { fundoFixoDaLoja } from "./fundo";

const banco = (loja: unknown, rede: unknown) => ({
  from: (tabela: string) => ({ select: () => ({ eq: () => ({ maybeSingle: async () => (tabela === "unidades" ? loja : rede) }) }) }),
}) as never;
const ok = (data: unknown) => ({ data, error: null });

describe("fundoFixoDaLoja (S3)", () => {
  it("loja física de rede com a regra: o fundo da loja; sem a regra ou fora da loja física: nenhum; leitura que falha: falha", async () => {
    const fisica = ok({ tipo: "loja_fisica", organizacao_id: "rede", fundo_troco_centavos: 10_000 });
    expect(await fundoFixoDaLoja(banco(fisica, ok({ fundo_troco_obrigatorio: true })), "loja")).toBe(10_000);
    expect(await fundoFixoDaLoja(banco(fisica, ok({ fundo_troco_obrigatorio: false })), "loja")).toBeNull();
    expect(await fundoFixoDaLoja(banco(ok({ tipo: "excecao", organizacao_id: "rede", fundo_troco_centavos: 10_000 }), ok({ fundo_troco_obrigatorio: true })), "loja")).toBeNull();
    expect(await fundoFixoDaLoja(banco({ data: null, error: { code: "57014" } }, ok({ fundo_troco_obrigatorio: true })), "loja")).toBe("falha");
    expect(await fundoFixoDaLoja(banco(fisica, { data: null, error: { code: "57014" } }), "loja")).toBe("falha");
  });

  it("P0 (27/12): a promessa rejeitada (rede caída) também é falha, sem lançar", async () => {
    const rejeitado = { from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => { throw new Error("rede caída"); } }) }) }) } as never;
    await expect(fundoFixoDaLoja(rejeitado, "loja")).resolves.toBe("falha");
  });
});
