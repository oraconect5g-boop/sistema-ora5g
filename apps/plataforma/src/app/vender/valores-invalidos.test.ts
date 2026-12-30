// REV-050 / #52 (prova do Codex na PR #33, 2026-11-08-vendas/acoes.repro.ts), agora regressão
// permanente: valor vazio ou ilegível não chega à RPC como zero. As ações reais são importadas; só
// a sessão, a RPC e o redirect são substituídos.
import { beforeEach, describe, expect, it, vi } from "vitest";

// A resposta de uma leitura simulada: o que o banco devolve, ou o erro com que a promessa é rejeitada (rede caída).
type Resposta = { data: unknown; error: unknown } | Error;
const LOJA_FISICA: Resposta = { data: { tipo: "loja_fisica", organizacao_id: "rede", fundo_troco_centavos: 10_000 }, error: null };
const mocks = vi.hoisted(() => {
  // S3: a loja do turno e a rede, como o banco responderia (loja física, regra ligada e R$ 100 por padrão).
  const estado: { unidade: string; loja: Resposta; rede: Resposta } = {
    unidade: "",
    loja: { data: { tipo: "loja_fisica", organizacao_id: "rede", fundo_troco_centavos: 10_000 }, error: null },
    rede: { data: { fundo_troco_obrigatorio: true }, error: null },
  };
  return { rpc: vi.fn(), ...estado };
});
vi.mock("../../lib/acesso/sessao", () => ({ obterSessao: async () => ({ situacao: { unidade_id: mocks.unidade }, supabase: {
  rpc: mocks.rpc,
  from: (tabela: string) => ({ select: () => ({ eq: () => ({ maybeSingle: async () => {
    const resposta = tabela === "unidades" ? mocks.loja : mocks.rede;
    if (resposta instanceof Error) throw resposta;
    return resposta;
  } }) }) }),
} }) }));
vi.mock("next/navigation", () => ({ redirect: (url: string) => { throw new Error(`redirect:${url}`); } }));

import { abrirCaixa, adicionarItem, aplicarDesconto, definirPreco } from "./acoes";

beforeEach(() => {
  mocks.unidade = "";
  // Os controles de valor abaixo usam loja sem fundo obrigatório; o fundo fixo tem o próprio caso.
  mocks.loja = LOJA_FISICA;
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

  it("S3: fora da loja física (ou sem a regra na rede) não há fundo fixo: a exceção legítima abre com o valor contado", async () => {
    mocks.rede = { data: { fundo_troco_obrigatorio: true }, error: null };
    mocks.loja = { data: { tipo: "excecao", organizacao_id: "rede", fundo_troco_centavos: 10_000 }, error: null };
    await expect(abrirCaixa(formulario({ fundo: "0,00" }))).rejects.toThrow("redirect:/vender");
    mocks.loja = LOJA_FISICA;
    mocks.rede = { data: { fundo_troco_obrigatorio: false }, error: null };
    await expect(abrirCaixa(formulario({ fundo: "12,34", voltar: "/caixa" }))).rejects.toThrow("redirect:/caixa");
    expect(mocks.rpc.mock.calls.map((c) => (c[1] as { p_fundo: number }).p_fundo)).toEqual([0, 1234]);
  });

  it("P0 (27/12): sem conseguir ler o fundo da loja ou da rede, o caixa NÃO abre (fundo_indisponivel), em /vender e /caixa, com 0,00 ou 100,00, sem chamar o banco", async () => {
    const REDE_COM_REGRA: Resposta = { data: { fundo_troco_obrigatorio: true }, error: null };
    const falhas = (onde: string): [string, Resposta][] => [
      [`${onde} 42703 (coluna ausente: banco anterior)`, { data: null, error: { code: "42703" } }],
      [`${onde} 57014 (tempo esgotado)`, { data: null, error: { code: "57014" } }],
      [`${onde} sem linha`, { data: null, error: null }],
      [`${onde} promessa rejeitada`, new Error("rede caída")],
    ];
    const casos: [string, Resposta, Resposta][] = [
      ...falhas("loja").map(([caso, r]): [string, Resposta, Resposta] => [caso, r, REDE_COM_REGRA]),
      ...falhas("rede").map(([caso, r]): [string, Resposta, Resposta] => [caso, LOJA_FISICA, r]),
    ];
    for (const [caso, loja, rede] of casos) {
      mocks.loja = loja;
      mocks.rede = rede;
      for (const fundo of ["0,00", "100,00"]) {
        await expect(abrirCaixa(formulario({ fundo })), `${caso} ${fundo}`).rejects.toThrow(/^redirect:\/vender\?erro=fundo_indisponivel$/);
        await expect(abrirCaixa(formulario({ fundo, voltar: "/caixa" })), `${caso} ${fundo}`).rejects.toThrow(/^redirect:\/caixa\?erro=fundo_indisponivel$/);
      }
    }
    expect(mocks.rpc).not.toHaveBeenCalled();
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

describe("preço cobrado", () => {
  it("entrada inválida ou duplicada não chama RPC; válida chega em centavos", async () => {
    const item="00000000-0000-4000-8000-000000000101";
    const duplicado=formulario({item,preco:"85,00"});
    duplicado.append("preco","90,00");
    await expect(definirPreco(duplicado)).rejects.toThrow("erro=dados");
    await expect(definirPreco(formulario({item,preco:"errado"}))).rejects.toThrow("erro=valor");
    expect(mocks.rpc).not.toHaveBeenCalled();
    await expect(definirPreco(formulario({item,preco:"85,00"}))).rejects.toThrow("redirect:/vender");
    expect(mocks.rpc).toHaveBeenCalledWith("definir_preco_do_item",{p_item:item,p_preco:8500});
  });
});
