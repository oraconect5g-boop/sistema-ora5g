// T3a e T5d: a leitura do livre no resto da rede (lib/estoque/rede.ts), com o Supabase SIMULADO e dados fictícios. A regra
// (quais lojas entram, o DEFEITOS fora, quem pode) está no banco: packages/banco/src/rede-em-lote.test.ts.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { lerRestoDaRede, VARIANTES_POR_LEITURA_DA_REDE } from "./rede";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const AQUI = id(1);
const OUTRA = id(2);
const DEPOSITO = id(3);
const V1 = id(101);
const V2 = id(102);

type Resposta = { data: unknown; error: { code: string } | null };
let chamadas: string[][] = [];
let responder: (variantes: string[]) => Resposta = () => ({ data: [], error: null });
const supabase = {
  rpc: async (nome: string, argumentos: { p_variantes: string[] }) => {
    if (nome === "disponibilidade_na_rede") return { data: null, error: { code: "PGRST202" } };
    expect(nome).toBe("disponibilidade_na_rede_em_lote");
    chamadas.push(argumentos.p_variantes);
    return responder(argumentos.p_variantes);
  },
} as unknown as Parameters<typeof lerRestoDaRede>[0];
const linha = (variante: string, unidade: string, nome: string, disponivel: unknown) => ({ variante_id: variante, unidade_id: unidade, unidade: nome, disponivel });

beforeEach(() => {
  chamadas = [];
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});
afterEach(() => { vi.restoreAllMocks(); });

describe("o livre no resto da rede (T3a e T5d)", () => {
  it("tira a loja do turno, soma as outras e o depósito, e guarda a lista em ordem; a variação sem saldo fora daqui soma zero", async () => {
    responder = () => ({ data: [
      linha(V1, DEPOSITO, "Depósito", 7), linha(V1, AQUI, "Loja A", 2), linha(V1, OUTRA, "Loja B", 3),
      linha(V2, DEPOSITO, "Depósito", 0), linha(V2, AQUI, "Loja A", 5), linha(V2, OUTRA, "Loja B", 0),
    ], error: null });
    const rede = await lerRestoDaRede(supabase, [V1, V2, V1], AQUI);
    expect(chamadas).toEqual([[V1, V2]]);
    expect(rede?.get(V1)).toEqual({ total: 10, lojas: [{ unidadeId: DEPOSITO, unidade: "Depósito", disponivel: 7 }, { unidadeId: OUTRA, unidade: "Loja B", disponivel: 3 }] });
    expect(rede?.get(V2)?.total).toBe(0);
    expect(console.error).not.toHaveBeenCalled();
  });

  it("mais de 40 variações: partes de 40, todas pedidas ao mesmo tempo; sem variação (ou só lixo), nenhuma ida", async () => {
    responder = (vs) => ({ data: vs.map((v) => linha(v, OUTRA, "Loja B", 0)), error: null });
    const muitas = Array.from({ length: 100 }, (_, i) => id(1000 + i));
    const rede = await lerRestoDaRede(supabase, muitas, AQUI);
    expect(chamadas.map((c) => c.length)).toEqual([VARIANTES_POR_LEITURA_DA_REDE, VARIANTES_POR_LEITURA_DA_REDE, 20]);
    expect(chamadas.flat()).toEqual(muitas);
    expect(rede?.size).toBe(100);
    chamadas = [];
    expect(await lerRestoDaRede(supabase, [], AQUI)).toEqual(new Map());
    expect(await lerRestoDaRede(supabase, ["1", "constructor"], AQUI)).toEqual(new Map());
    expect(chamadas).toEqual([]);
  });

  it("a função que ainda não existe ou a recusa: sem a rede e sem registro; outra falha: sem a rede, e o registro só com o código", async () => {
    for (const code of ["PGRST202", "42883", "42501"]) {
      responder = () => ({ data: null, error: { code } });
      expect(await lerRestoDaRede(supabase, [V1], AQUI)).toBeNull();
    }
    expect(console.error).not.toHaveBeenCalled();
    // Uma parte que falha derruba a leitura inteira: nada de mostrar só metade da rede.
    responder = (variantes) => (variantes.includes(id(1040)) ? { data: null, error: { code: "57014" } } : { data: [], error: null });
    expect(await lerRestoDaRede(supabase, Array.from({ length: 41 }, (_, i) => id(1000 + i)), AQUI)).toBeNull();
    expect(vi.mocked(console.error).mock.calls).toEqual([["estoque: falha ao ler o livre na rede", { codigo: "57014" }]]);
  });

  it("não exibe total parcial se a última loja ou uma variante ficou de fora", async () => {
    const itens = [linha(V1, AQUI, "Loja A", 1), linha(V1, OUTRA, "Loja B", 5)];
    for (const data of [itens, [...itens, linha(V2, AQUI, "Loja A", 0)]]) {
      responder = () => ({ data, error: null });
      expect(await lerRestoDaRede(supabase, [V1, V2], AQUI)).toBeNull();
    }
  });

  it.each<[string, unknown]>([
    ["sem lista", null],
    ["sem nenhuma unidade", []],
    ["saldo repetido", [linha(V1, OUTRA, "Loja B", 3), linha(V1, OUTRA, "Loja B", 3)]],
    ["quantidade em texto", [linha(V1, OUTRA, "Loja B", "3")]],
    ["quantidade negativa", [linha(V1, OUTRA, "Loja B", -1)]],
    ["loja sem nome", [linha(V1, OUTRA, "", 3)]],
    ["variação que não foi pedida", [linha(V2, OUTRA, "Loja B", 3)]],
  ])("resposta fora da forma (%s): sem a rede, nunca zero", async (_, data) => {
    responder = () => ({ data, error: null });
    expect(await lerRestoDaRede(supabase, [V1], AQUI)).toBeNull();
    expect(vi.mocked(console.error).mock.calls).toEqual([["estoque: o livre na rede veio em forma inesperada"]]);
  });
});

it.each(["PGRST202", "42883"])("consulta individual no banco anterior (%s), sem repetir o saldo local", async (code) => {
  const rpc = vi.fn().mockResolvedValueOnce({ data: null, error: { code } }).mockResolvedValueOnce({
    data: [{ unidade_id: AQUI, unidade: "A", disponivel: 5 }, { unidade_id: OUTRA, unidade: "B", disponivel: 2 }], error: null,
  });
  const resultado = await lerRestoDaRede({ rpc } as unknown as typeof supabase, [V1, V1], AQUI);
  expect(rpc).toHaveBeenLastCalledWith("disponibilidade_na_rede", { p_variante: V1 });
  expect(resultado?.get(V1)?.total).toBe(2);
});

it("negação ou lista com várias variações não gera consulta individual", async () => {
  for (const code of ["42501", "PGRST202"]) {
    const rpc = vi.fn().mockResolvedValue({ data: null, error: { code } });
    expect(await lerRestoDaRede({ rpc } as unknown as typeof supabase, code === "42501" ? [V1] : [V1, V2], AQUI)).toBeNull();
    expect(rpc).toHaveBeenCalledTimes(1);
  }
});
