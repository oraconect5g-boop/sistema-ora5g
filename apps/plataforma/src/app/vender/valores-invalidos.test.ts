// REV-050 / #52 (prova do Codex na PR #33, 2026-11-08-vendas/acoes.repro.ts), agora regressão
// permanente: valor vazio ou ilegível não chega à RPC como zero. As ações reais são importadas; só
// a sessão, a RPC e o redirect são substituídos.
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  rpc: vi.fn(), unidade: "",
  // S3: a loja do turno e a rede, como o banco responderia (loja física, regra ligada e R$ 100 por padrão).
  loja: { data: { tipo: "loja_fisica", organizacao_id: "rede", fundo_troco_centavos: 10_000 } as unknown, error: null as unknown },
  rede: { data: { fundo_troco_obrigatorio: true } as unknown, error: null as unknown },
}));
vi.mock("../../lib/acesso/sessao", () => ({ obterSessao: async () => ({ situacao: { unidade_id: mocks.unidade }, supabase: {
  rpc: mocks.rpc,
  from: (tabela: string) => ({ select: () => ({ eq: () => ({ maybeSingle: async () => (tabela === "unidades" ? mocks.loja : mocks.rede) }) }) }),
} }) }));
vi.mock("next/navigation", () => ({ redirect: (url: string) => { throw new Error(`redirect:${url}`); } }));

import { abrirCaixa, adicionarItem, aplicarDesconto } from "./acoes";

beforeEach(() => {
  mocks.unidade = "";
  // Os controles de valor abaixo usam loja sem fundo obrigatório; o fundo fixo tem o próprio caso.
  mocks.loja = { data: { tipo: "loja_fisica", organizacao_id: "rede", fundo_troco_centavos: 10_000 }, error: null };
  mocks.rede = { data: { fundo_troco_obrigatorio: false }, error: null };
  mocks.rpc.mockReset();
  mocks.rpc.mockResolvedValue({ data: "dentro_do_limite", error: null });
});
const formulario = (campos: Record<string, string>) => {
  const f = new FormData();
  for (const [nome, valor] of Object.entries(campos)) f.set(nome, valor);
  return f;
};

describe("fundo de troco", () => {
  it("S3: toda loja física da rede com a regra exige a contagem exata do fundo da loja (não só o piloto)", async () => {
    mocks.unidade = "00000000-0000-4000-8000-0000000000aa"; // qualquer loja, não o UUID do piloto
    mocks.rede = { data: { fundo_troco_obrigatorio: true }, error: null };
    await expect(abrirCaixa(formulario({ fundo: "99,99" }))).rejects.toThrow("redirect:/vender?erro=fundo_piloto");
    await expect(abrirCaixa(formulario({ fundo: "0,00", voltar: "/caixa" }))).rejects.toThrow("redirect:/caixa?erro=fundo_piloto");
    expect(mocks.rpc).not.toHaveBeenCalled();
    await expect(abrirCaixa(formulario({ fundo: "100,00" }))).rejects.toThrow("redirect:/vender");
    expect(mocks.rpc).toHaveBeenCalledWith("abrir_caixa", expect.objectContaining({ p_fundo: 10000 }));
  });

  it("S3: fora da loja física não há fundo fixo; leitura que falha não decide (o banco confere na abertura)", async () => {
    mocks.rede = { data: { fundo_troco_obrigatorio: true }, error: null };
    mocks.loja = { data: { tipo: "excecao", organizacao_id: "rede", fundo_troco_centavos: 10_000 }, error: null };
    await expect(abrirCaixa(formulario({ fundo: "0,00" }))).rejects.toThrow("redirect:/vender");
    mocks.loja = { data: null, error: { code: "57014" } };
    await expect(abrirCaixa(formulario({ fundo: "12,34" }))).rejects.toThrow("redirect:/vender");
    expect(mocks.rpc.mock.calls.map((c) => (c[1] as { p_fundo: number }).p_fundo)).toEqual([0, 1234]);
  });

  it("controle: valor válido chega à RPC em centavos; 0,00 é zero de propósito", async () => {
    await expect(abrirCaixa(formulario({ fundo: "12,34" }))).rejects.toThrow("redirect:/vender");
    expect(mocks.rpc).toHaveBeenCalledWith("abrir_caixa", expect.objectContaining({ p_fundo: 1234 }));
    await expect(abrirCaixa(formulario({ fundo: "0,00", voltar: "/caixa" }))).rejects.toThrow("redirect:/caixa");
    expect(mocks.rpc).toHaveBeenLastCalledWith("abrir_caixa", expect.objectContaining({ p_fundo: 0 }));
  });

  it.each(["abc", "-1", "", "1,001"])("%j não abre caixa com zero: volta com erro de valor, sem chamar o banco", async (texto) => {
    await expect(abrirCaixa(formulario({ fundo: texto }))).rejects.toThrow("redirect:/vender?erro=valor");
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
});

describe("desconto", () => {
  const item = "82000000-0000-4000-8000-000000000001";
  it("controle: 0,00 tira o desconto de propósito; valor válido chega em centavos", async () => {
    await expect(aplicarDesconto(formulario({ item, desconto: "0,00" }))).rejects.toThrow("redirect:/vender?desconto=ok");
    expect(mocks.rpc).toHaveBeenCalledWith("aplicar_desconto", { p_item: item, p_desconto: 0 });
    await expect(aplicarDesconto(formulario({ item, desconto: "5,00" }))).rejects.toThrow("redirect:/vender?desconto=ok");
    expect(mocks.rpc).toHaveBeenLastCalledWith("aplicar_desconto", { p_item: item, p_desconto: 500 });
  });

  it.each(["abc", "", "-2"])("%j não apaga o desconto atual: volta com erro, sem chamar o banco", async (texto) => {
    await expect(aplicarDesconto(formulario({ item, desconto: texto }))).rejects.toThrow("redirect:/vender?erro=valor");
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
});

// L12c/L12d: o conserto da OS e a peça da assistência só saem pela ordem de serviço; o PDV diz isso com a mensagem própria.
describe("item que só sai pela ordem de serviço", () => {
  const venda = "82000000-0000-4000-8000-000000000002";
  const variante = "82000000-0000-4000-8000-000000000003";
  it("a recusa do banco vira a mensagem própria; outro 22023 continua genérico", async () => {
    mocks.rpc.mockResolvedValue({ data: null, error: { code: "22023", message: "Peça da assistência não se vende: ela só sai do estoque pela ordem de serviço" } });
    await expect(adicionarItem(formulario({ venda, variante, quantidade: "1" }))).rejects.toThrow("redirect:/vender?erro=so_pela_os");
    mocks.rpc.mockResolvedValue({ data: null, error: { code: "22023", message: "O conserto só entra na venda pela ordem de serviço" } });
    await expect(adicionarItem(formulario({ venda, variante, quantidade: "1" }))).rejects.toThrow("redirect:/vender?erro=so_pela_os");
    mocks.rpc.mockResolvedValue({ data: null, error: { code: "22023", message: "Quantidade inválida" } });
    await expect(adicionarItem(formulario({ venda, variante, quantidade: "1" }))).rejects.toThrow("redirect:/vender?erro=dados");
  });
});
