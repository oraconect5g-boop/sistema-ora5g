import { describe, expect, it, vi } from "vitest";

import { consumirEstoque, ERROS_DO_CONSUMO } from "./consumo";
import { FalhaDoServico } from "../acesso/sessao";

const supabase = () => ({
  rpc: vi.fn(),
});

describe("consumo interno (ORA-CAT-005)", () => {
  it("quantidade positiva recusa", async () => {
    const mock = supabase();
    await expect(consumirEstoque(mock as never, "loja-1", { varianteId: "v-1", quantidade: 5 })).rejects.toThrow("Quantidade negativa.");
  });

  it("sucesso: registra movimento e devolve lancamentoId", async () => {
    const mock = supabase();
    (mock.rpc as ReturnType<typeof vi.fn>).mockResolvedValue({ data: 42, error: null });
    const r = await consumirEstoque(mock as never, "loja-1", { varianteId: "v-1", quantidade: -2, motivo: "OS #1" });
    expect(r).toEqual({ ok: true, lancamentoId: 42 });
    expect(mock.rpc).toHaveBeenCalledWith("consumir_estoque", expect.objectContaining({
      p_unidade: "loja-1", p_variante: "v-1", p_quantidade: -2, p_motivo: "OS #1",
    }));
  });

  it("erro do banco vira FalhaDoServico", async () => {
    const mock = supabase();
    (mock.rpc as ReturnType<typeof vi.fn>).mockResolvedValue({ data: null, error: { code: "XXXX", message: "x" } });
    await expect(consumirEstoque(mock as never, "loja-1", { varianteId: "v-1", quantidade: -1 })).rejects.toBeInstanceOf(FalhaDoServico);
  });

  it("dados inesperados vira FalhaDoServico", async () => {
    const mock = supabase();
    (mock.rpc as ReturnType<typeof vi.fn>).mockResolvedValue({ data: "strange", error: null });
    await expect(consumirEstoque(mock as never, "loja-1", { varianteId: "v-1", quantidade: -1 })).rejects.toBeInstanceOf(FalhaDoServico);
  });

  it("inclui item serializado quando fornecido", async () => {
    const mock = supabase();
    (mock.rpc as ReturnType<typeof vi.fn>).mockResolvedValue({ data: 7, error: null });
    await consumirEstoque(mock as never, "loja-1", { varianteId: "v-1", quantidade: -1, itemId: "item-1" });
    expect(mock.rpc).toHaveBeenCalledWith("consumir_estoque", expect.objectContaining({
      p_item: "item-1", p_quantidade: -1,
    }));
  });
});
