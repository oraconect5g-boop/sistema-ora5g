// O leitor ler(nome) do worker com o cofre da central (INTEG-CENTRAL; ADR-026), com o banco SIMULADO: o cofre vale mais que
// o ambiente; sem a organização ou sem a migration, só o ambiente; erro do banco ou resposta fora da forma param.
import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";

import { bancoDoCofre } from "../supabase.ts";
import { abrirCofre, leitorComCofre, type BancoDoCofre } from "./cofre.ts";

const ORG = "00000000-0000-4000-8000-000000000001";
const ambiente = (valores: Record<string, string>) => (nome: string) => valores[nome] ?? "";

function bancoSimulado(resposta: unknown) {
  const pedidos: { organizacao: string; nomes: readonly string[] }[] = [];
  const banco: BancoDoCofre = {
    ler: async (organizacao, nomes) => { pedidos.push({ organizacao, nomes }); return typeof resposta === "function" ? (resposta as () => unknown)() : resposta; },
    relatar: async () => undefined,
  };
  return { banco, pedidos };
}

describe("o leitor do worker com o cofre", () => {
  it("o valor do cofre vale mais que o do ambiente; vazio no cofre cai no ambiente", () => {
    const ler = leitorComCofre({ A_CHAVE: "do-cofre", B_CHAVE: "  " }, ambiente({ A_CHAVE: "do-ambiente", B_CHAVE: "b-do-ambiente", C_CHAVE: "c" }));
    expect([ler("A_CHAVE"), ler("B_CHAVE"), ler("C_CHAVE"), ler("D_CHAVE")]).toEqual(["do-cofre", "b-do-ambiente", "c", ""]);
  });

  it("pede ao banco só os nomes da central (a infraestrutura nunca vem do cofre) e usa só os que pediu", async () => {
    const { banco, pedidos } = bancoSimulado({ NOGLE_ACCESS_KEY: "do-cofre", SUPABASE_SECRET_KEY: "nunca", NOGLE_API_BASE_URL: "" });
    const cofre = await abrirCofre(banco, ORG, ["NOGLE_ACCESS_KEY", "NOGLE_API_BASE_URL", "SUPABASE_SECRET_KEY", "NEXT_PUBLIC_SUPABASE_URL", "NOGLE_ACCESS_KEY"],
      ambiente({ SUPABASE_SECRET_KEY: "do-ambiente", NOGLE_API_BASE_URL: "https://x.invalid" }));
    expect(pedidos).toEqual([{ organizacao: ORG, nomes: ["NOGLE_ACCESS_KEY", "NOGLE_API_BASE_URL"] }]);
    expect(cofre.situacao).toBe("lido");
    expect([...cofre.doCofre]).toEqual(["NOGLE_ACCESS_KEY"]);
    expect([cofre.ler("NOGLE_ACCESS_KEY"), cofre.ler("SUPABASE_SECRET_KEY"), cofre.ler("NOGLE_API_BASE_URL")]).toEqual(["do-cofre", "do-ambiente", "https://x.invalid"]);
  });

  it("sem o banco ou sem a organização: só o ambiente, sem ir ao banco", async () => {
    const { banco, pedidos } = bancoSimulado({});
    expect((await abrirCofre(null, ORG, ["NOGLE_ACCESS_KEY"], ambiente({ NOGLE_ACCESS_KEY: "a" }))).situacao).toBe("sem_organizacao");
    const semOrg = await abrirCofre(banco, "", ["NOGLE_ACCESS_KEY"], ambiente({ NOGLE_ACCESS_KEY: "a" }));
    expect([semOrg.situacao, semOrg.ler("NOGLE_ACCESS_KEY")]).toEqual(["sem_organizacao", "a"]);
    expect(pedidos).toEqual([]);
  });

  it("o banco sem a migration da central (nulo): só o ambiente, como antes", async () => {
    const cofre = await abrirCofre(bancoSimulado(null).banco, ORG, ["NOGLE_ACCESS_KEY"], ambiente({ NOGLE_ACCESS_KEY: "a" }));
    expect([cofre.situacao, cofre.ler("NOGLE_ACCESS_KEY")]).toEqual(["sem_migration", "a"]);
  });

  // abrirCofre lança; quem decide é o executável: os workers em uso seguem com o ambiente e avisam no log (leitor.test.ts).
  it("resposta fora da forma ou erro do banco: lança (nunca devolve só o ambiente em silêncio)", async () => {
    for (const ruim of [[], "texto", 42, { NOGLE_ACCESS_KEY: 7 }]) {
      await expect(abrirCofre(bancoSimulado(ruim).banco, ORG, ["NOGLE_ACCESS_KEY"], ambiente({}))).rejects.toThrow(/fora da forma/);
    }
    const falha = bancoSimulado(() => { throw Object.assign(new Error("sem conexão"), { code: "ECONNRESET" }); });
    await expect(abrirCofre(falha.banco, ORG, ["NOGLE_ACCESS_KEY"], ambiente({}))).rejects.toMatchObject({ code: "ECONNRESET" });
  });
});

describe("o banco do cofre (supabase.ts), com o cliente do Supabase simulado", () => {
  function cliente(resposta: { data: unknown; error: unknown }) {
    const chamadas: { nome: string; argumentos: unknown }[] = [];
    const c = { rpc: async (nome: string, argumentos: unknown) => { chamadas.push({ nome, argumentos }); return resposta; } } as unknown as SupabaseClient;
    return { c, chamadas };
  }

  it("chama as funções com os argumentos certos", async () => {
    const s = cliente({ data: { NOGLE_ACCESS_KEY: "v" }, error: null });
    expect(await bancoDoCofre(s.c).ler(ORG, ["NOGLE_ACCESS_KEY"])).toEqual({ NOGLE_ACCESS_KEY: "v" });
    await bancoDoCofre(s.c).relatar(ORG, { integracoes: [] });
    expect(s.chamadas).toEqual([
      { nome: "integracoes_cofre_ler", argumentos: { p_organizacao: ORG, p_nomes: ["NOGLE_ACCESS_KEY"] } },
      { nome: "integracoes_relatar", argumentos: { p_organizacao: ORG, p_relato: { integracoes: [] } } },
    ]);
  });

  it("a função que não existe (PGRST202) responde nulo; outro erro e a resposta vazia sobem", async () => {
    expect(await bancoDoCofre(cliente({ data: null, error: { code: "PGRST202", message: "não achou" } }).c).ler(ORG, ["A_B"])).toBeNull();
    await expect(bancoDoCofre(cliente({ data: null, error: { code: "42501", message: "sem permissão" } }).c).ler(ORG, ["A_B"])).rejects.toMatchObject({ code: "42501" });
    await expect(bancoDoCofre(cliente({ data: null, error: null }).c).ler(ORG, ["A_B"])).rejects.toThrow(/fora da forma/);
    await expect(bancoDoCofre(cliente({ data: null, error: { code: "22023", message: "Relato fora da forma" } }).c).relatar(ORG, { integracoes: [] })).rejects.toMatchObject({ code: "22023" });
  });
});
