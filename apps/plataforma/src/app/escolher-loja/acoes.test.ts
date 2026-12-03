import { expect, it, vi } from "vitest";

const { rpc } = vi.hoisted(() => ({ rpc: vi.fn() }));

vi.mock("next/navigation", () => ({
  redirect: (destino: string) => { throw new Error(destino); },
}));
vi.mock("../../lib/acesso/sessao", () => ({
  obterSessao: async () => ({ supabase: { rpc } }),
  FalhaDoServico: class FalhaDoServico extends Error {},
}));

import { escolherLoja } from "./acoes";

it("recusa a loja sem vínculo e permite selecionar a loja restante", async () => {
  const lojaA = "00000000-0000-4000-8000-0000000000aa";
  const lojaB = "00000000-0000-4000-8000-0000000000bb";
  rpc.mockResolvedValueOnce({ data: false, error: null })
    .mockResolvedValueOnce({ data: true, error: null });

  const selecionar = (unidade: string) => {
    const dados = new FormData();
    dados.set("unidade", unidade);
    return escolherLoja(dados);
  };

  await expect(selecionar(lojaB)).rejects.toThrow(/^\/escolher-loja\?erro=loja$/);
  await expect(selecionar(lojaA)).rejects.toThrow(/^\/inicio$/);
  expect(rpc.mock.calls).toEqual([
    ["selecionar_unidade", { p_unidade: lojaB }],
    ["selecionar_unidade", { p_unidade: lojaA }],
  ]);
});
