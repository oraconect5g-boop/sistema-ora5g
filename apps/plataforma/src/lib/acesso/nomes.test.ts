// O nome das pessoas pela public.nomes_da_equipe (achado 18 de 06/12), com o Supabase simulado. Confere que a lista vai
// sem repetição e em lotes, que o banco ainda sem a função lê o nome do perfil como antes e que falha ou resposta
// estranha nunca viram lista pela metade. As regras de quem lê o nome de quem estão no banco
// (packages/banco/src/nomes-da-equipe.test.ts). Dados fictícios.
import { describe, expect, it } from "vitest";

import { nomesDaEquipe } from "./nomes";

type Resposta = { data: unknown; error: null | { code: string } };
const pessoa = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const nomeDe = (id: string) => `Pessoa ${Number(id.slice(-12))} (fictícia)`;

/** A função e a tabela simuladas: cada pedido fica anotado; `funcao` e `tabela` escolhem a resposta de cada lote. */
function supabase(funcao: (lote: string[]) => Resposta, tabela: (lote: string[]) => Resposta = () => ({ data: [], error: null })) {
  const pedidos: string[] = [];
  const cliente = {
    rpc: async (nome: string, argumentos: { p_pessoas: string[] }) => {
      pedidos.push(`${nome} ${argumentos.p_pessoas.length}`);
      return funcao(argumentos.p_pessoas);
    },
    from: (nome: string) => ({
      select: (colunas: string) => ({
        in: async (coluna: string, lote: string[]) => {
          pedidos.push(`${nome} ${colunas} ${coluna} ${lote.length}`);
          return tabela(lote);
        },
      }),
    }),
  };
  return { cliente: cliente as unknown as Parameters<typeof nomesDaEquipe>[0], pedidos };
}
const todos = (lote: string[]): Resposta => ({ data: lote.map((id) => ({ id, nome: nomeDe(id) })), error: null });

describe("nomesDaEquipe", () => {
  it("lista vazia: nenhum pedido ao banco", async () => {
    const s = supabase(todos);
    expect(await nomesDaEquipe(s.cliente, [])).toEqual({ data: [], error: null });
    expect(s.pedidos).toEqual([]);
  });

  it("pela função, sem repetir ninguém e em lotes de 100; só id e nome de quem a função devolve", async () => {
    const ids = Array.from({ length: 250 }, (_, i) => pessoa(i + 1));
    const s = supabase((lote) => todos(lote.filter((id) => id !== pessoa(7))));
    const r = await nomesDaEquipe(s.cliente, [...ids, ...ids.slice(0, 30)]);
    expect(s.pedidos).toEqual(["nomes_da_equipe 100", "nomes_da_equipe 100", "nomes_da_equipe 50"]);
    expect(r.error).toBeNull();
    expect(r.data).toHaveLength(249);
    expect(r.data?.find((p) => p.id === pessoa(7))).toBeUndefined();
    expect(r.data?.[0]).toEqual({ id: pessoa(1), nome: "Pessoa 1 (fictícia)" });
  });

  it("banco ainda sem a função (PGRST202 ou 42883): o nome vem do perfil, como antes, lote a lote", async () => {
    for (const code of ["PGRST202", "42883"]) {
      const s = supabase(() => ({ data: null, error: { code } }), todos);
      const r = await nomesDaEquipe(s.cliente, [pessoa(1), pessoa(2)]);
      expect(r).toEqual({ data: [{ id: pessoa(1), nome: "Pessoa 1 (fictícia)" }, { id: pessoa(2), nome: "Pessoa 2 (fictícia)" }], error: null });
      expect(s.pedidos).toEqual(["nomes_da_equipe 2", "perfis_usuario id, nome id 2"]);
    }
  });

  it("falha da função, falha do perfil ou resposta que não é lista: o erro, nunca uma lista pela metade", async () => {
    const ids = Array.from({ length: 150 }, (_, i) => pessoa(i + 1));
    // O segundo lote falha: o primeiro, que deu certo, não volta sozinho.
    const s = supabase((lote) => (lote.includes(pessoa(150)) ? { data: null, error: { code: "57014" } } : todos(lote)));
    expect(await nomesDaEquipe(s.cliente, ids)).toEqual({ data: null, error: { code: "57014" } });
    const semFuncao = supabase(() => ({ data: null, error: { code: "PGRST202" } }), () => ({ data: null, error: { code: "08006" } }));
    expect(await nomesDaEquipe(semFuncao.cliente, ids)).toEqual({ data: null, error: { code: "08006" } });
    expect(semFuncao.pedidos).toEqual(["nomes_da_equipe 100", "perfis_usuario id, nome id 100"]);
    const estranha = supabase(() => ({ data: null, error: null }));
    expect(await nomesDaEquipe(estranha.cliente, [pessoa(1)])).toEqual({ data: null, error: { code: "resposta_inesperada" } });
  });

  it("outro erro da função (sem permissão) não cai no perfil: a tela trata a falha", async () => {
    const s = supabase(() => ({ data: null, error: { code: "42501" } }), todos);
    expect(await nomesDaEquipe(s.cliente, [pessoa(1)])).toEqual({ data: null, error: { code: "42501" } });
    expect(s.pedidos).toEqual(["nomes_da_equipe 1"]);
  });
});
