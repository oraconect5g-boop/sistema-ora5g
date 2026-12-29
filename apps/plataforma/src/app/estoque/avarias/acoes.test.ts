import { beforeEach, expect, it, vi } from "vitest";

import { baixarAvaria, encaminharAvaria } from "./acoes";

const c = vi.hoisted(() => ({ rpc: vi.fn(), permissoes: new Set<string>(), papeis: ["dono"] }));
vi.mock("next/navigation", () => ({ redirect: (url: string) => { throw new Error(url); } }));
vi.mock("../../../lib/acesso/sessao", () => ({
  obterSessao: async () => ({ situacao: { unidade_id: "loja" }, molde: { permissoes: c.permissoes, vinculos: c.papeis.map(papel => ({ papel, escopo: "organizacao" })) }, supabase: { rpc: c.rpc } }),
}));
const reserva = "00000000-0000-4000-8000-000000000001";
function dados() {
  const f = new FormData();
  f.set("reserva", reserva);
  f.set("loja", "loja");
  f.set("motivo", " Tela trincada ");
  f.set("confirmacao", "sim");
  return f;
}
beforeEach(() => {
  c.rpc.mockReset();
  c.papeis = ["dono"];
  c.permissoes = new Set(["estoque.consultar", "estoque.transferir", "venda.cancelar"]);
});
it("exige a loja conferida, uma justificativa, a confirmação e a permissão", async () => {
  for (const campo of ["motivo", "loja", "confirmacao", "reserva"]) {
    const f = dados();
    f.delete(campo);
    await expect(encaminharAvaria(f)).rejects.toThrow("erro=dados");
  }
  c.permissoes.delete("estoque.transferir");
  await expect(encaminharAvaria(dados())).rejects.toThrow("erro=dados");
  expect(c.rpc).not.toHaveBeenCalled();
});
it("o banco decide o destino e confirma a transferência, sem disparar o envio", async () => {
  c.rpc.mockResolvedValue({ data: reserva, error: null });
  await expect(encaminharAvaria(dados())).rejects.toThrow("/transferencias?ok=avaria");
  expect(c.rpc).toHaveBeenCalledExactlyOnceWith("avaria_encaminhar", { p_reserva: reserva, p_motivo: "Tela trincada" });
});
it("o cadastro de DEFEITOS ausente ou ambíguo não gera sucesso", async () => {
  c.rpc.mockResolvedValue({ data: null, error: { code: "OR080" } });
  await expect(encaminharAvaria(dados())).rejects.toThrow("erro=destino");
});

it("baixa exige confirmação, loja, permissão de ajuste e custo, nunca chama encaminhamento", async () => {
  await expect(baixarAvaria(dados())).rejects.toThrow("erro=dados");
  c.permissoes.add("estoque.ajustar");
  c.permissoes.add("custo.ver");
  for (const campo of ["motivo", "loja", "confirmacao", "reserva"]) {
    const f = dados();
    f.delete(campo);
    await expect(baixarAvaria(f)).rejects.toThrow("erro=dados");
  }
  for (const papel of ["gerente", "administrador", "vendedor"]) {
    c.papeis = [papel];
    await expect(baixarAvaria(dados())).rejects.toThrow("erro=dados");
  }
  expect(c.rpc).not.toHaveBeenCalled();
  c.papeis = ["dono"];
  c.rpc.mockResolvedValue({ data: 123, error: null });
  await expect(baixarAvaria(dados())).rejects.toThrow("ok=baixa");
  expect(c.rpc).toHaveBeenCalledExactlyOnceWith("avaria_baixar", { p_reserva: reserva, p_motivo: "Tela trincada" });
  c.rpc.mockResolvedValue({ data: null, error: { code: "22023" } });
  await expect(baixarAvaria(dados())).rejects.toThrow("erro=origem-custo");
  c.rpc.mockResolvedValue({ data: null, error: { code: "42501" } });
  await expect(baixarAvaria(dados())).rejects.toThrow("erro=baixa");
});
