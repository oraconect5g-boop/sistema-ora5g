// A central de integrações de ponta a ponta SEM credencial real (INTEG-CENTRAL; ADR-026): o banco com todas as migrations
// (PGlite) e o cofre simulado (supabase-simulado.sql), o Dono colando a chave como a pessoa logada, e o worker de verdade
// (o banco do cofre de supabase.ts, o leitor e a conferência) chamando o banco como a chave secreta chama (papel
// service_role). Valores FICTÍCIOS. Nenhum provedor é chamado.
import type { PGlite } from "@electric-sql/pglite";
import { comoUsuario, criarBanco, type Sessao } from "@ora5g/banco/src/banco-de-teste.ts";
import { ids, montarCenario } from "@ora5g/banco/src/cenario.ts";
import { INTEGRACOES_DA_MATRIZ } from "@ora5g/dominio/integracoes";
import type { SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { bancoDoCofre } from "../supabase.ts";
import { abrirCofre } from "./cofre.ts";
import { conferirAsIntegracoes } from "./conferencia.ts";

const TIPOS: Readonly<Record<string, string>> = { p_organizacao: "uuid", p_nomes: "text[]", p_relato: "jsonb" };
/** O cliente do Supabase sobre o PGlite: a rpc vira a chamada da função com o papel service_role; a que não existe, o PGRST202 da API. */
function clienteDaChaveSecreta(db: PGlite): SupabaseClient {
  return {
    rpc: async (nome: string, argumentos: Record<string, unknown>) => {
      const nomes = Object.keys(argumentos);
      const sql = `select public.${nome}(${nomes.map((n, i) => `${n} => $${i + 1}::${TIPOS[n] ?? "text"}`).join(", ")}) as v`;
      const valores = nomes.map((n) => (TIPOS[n] === "jsonb" ? JSON.stringify(argumentos[n]) : argumentos[n]));
      await db.exec("set role service_role");
      try {
        return { data: (await db.query<{ v: unknown }>(sql, valores)).rows[0]?.v ?? null, error: null };
      } catch (e) {
        const erro = e as { code?: string; message?: string };
        return { data: null, error: { code: erro.code === "42883" ? "PGRST202" : erro.code, message: erro.message } };
      } finally {
        await db.exec("reset role");
      }
    },
  } as unknown as SupabaseClient;
}

const NOGLE = INTEGRACOES_DA_MATRIZ.find((i) => i.id === "nogle")?.variaveis ?? [];
const ambiente = (valores: Record<string, string>) => (nome: string) => valores[nome] ?? "";
const COLADA = "chave-ficticia-colada-pelo-dono-9876";

let db: PGlite;
let dono: Sessao;
beforeAll(async () => {
  db = await criarBanco();
  await montarCenario(db);
  dono = { usuario: ids.dono, sessao: "4b000000-0000-4000-8000-000000000001" };
  await comoUsuario(db, dono, () => db.query("select public.selecionar_unidade($1)", [ids.lojaA]));
  for (const [nome, valor] of [["NOGLE_ACCESS_KEY", COLADA], ["NOGLE_API_BASE_URL", "https://nogle.exemplo.invalid"], ["NOGLE_AUTH_KEY_TYPE", "marca"]]) {
    await comoUsuario(db, dono, () => db.query("select public.integracoes_gravar_chave($1, $2)", [nome, valor]), { criarSessao: false });
  }
});
afterAll(async () => { await db.close(); });

describe("o que o Dono cola, o worker lê; o site nunca", () => {
  it("o leitor do worker devolve a chave colada no lugar da do ambiente; o resto, do ambiente", async () => {
    const cofre = await abrirCofre(bancoDoCofre(clienteDaChaveSecreta(db)), ids.organizacao, NOGLE,
      ambiente({ NOGLE_ACCESS_KEY: "chave-antiga-do-ambiente", NOGLE_SECONDARY_KEY: "secundaria-do-ambiente", NOGLE_OPERACOES_HABILITADAS: "recarga" }));
    expect(cofre.situacao).toBe("lido");
    expect([...cofre.doCofre].sort()).toEqual(["NOGLE_ACCESS_KEY", "NOGLE_API_BASE_URL", "NOGLE_AUTH_KEY_TYPE"]);
    expect(cofre.ler("NOGLE_ACCESS_KEY")).toBe(COLADA);
    expect(cofre.ler("NOGLE_SECONDARY_KEY")).toBe("secundaria-do-ambiente");
    expect(cofre.ler("NOGLE_OPERACOES_HABILITADAS")).toBe("recarga");
  });

  it("o worker de outra organização não lê a chave desta", async () => {
    const cofre = await abrirCofre(bancoDoCofre(clienteDaChaveSecreta(db)), ids.outraOrganizacao, NOGLE, ambiente({}));
    expect([cofre.situacao, cofre.doCofre.size, cofre.ler("NOGLE_ACCESS_KEY")]).toEqual(["lido", 0, ""]);
  });

  it("a conferência relata ao banco só nomes e códigos; a central do Dono mostra a situação, sem valor nenhum", async () => {
    const r = await conferirAsIntegracoes(bancoDoCofre(clienteDaChaveSecreta(db)), ids.organizacao,
      ambiente({ ASAAS_AMBIENTE: "sandbox", ASAAS_API_KEY: "curta-demais", ASAAS_EMAIL_DOS_AVISOS: "avisos@exemplo.invalid" }));
    expect(r).toEqual({ situacao: "relatado", ligadas: 1, comErro: 1, aguardando: INTEGRACOES_DA_MATRIZ.length - 2, doCofre: 3 });
    const central = await comoUsuario(db, dono, async () => (await db.query<{ v: { relato: { integracoes: { id: string; ligada: boolean; presentes: string[]; erro: string | null }[] } } }>(
      "select public.integracoes_central() as v")).rows[0]?.v, { criarSessao: false });
    const porId = new Map(central?.relato.integracoes.map((i) => [i.id, i]));
    expect(porId.get("nogle")).toEqual({ id: "nogle", ligada: true, presentes: ["NOGLE_API_BASE_URL", "NOGLE_AUTH_KEY_TYPE", "NOGLE_ACCESS_KEY"], erro: null });
    expect(porId.get("pagamento_online")).toEqual({ id: "pagamento_online", ligada: false, presentes: ["ASAAS_AMBIENTE", "ASAAS_API_KEY", "ASAAS_EMAIL_DOS_AVISOS"], erro: "formato" });
    expect(porId.get("whatsapp")).toEqual({ id: "whatsapp", ligada: false, presentes: [], erro: null });
    const texto = JSON.stringify(central);
    for (const valor of [COLADA, "nogle.exemplo.invalid", "curta-demais", "avisos@exemplo.invalid"]) expect(texto).not.toContain(valor);
  });
});

describe("o banco ainda sem a migration da central", () => {
  it("o leitor fica só com o ambiente, como antes, e a conferência não relata", async () => {
    const antigo = await criarBanco({ antesDe: "20261203203349" });
    try {
      const banco = bancoDoCofre(clienteDaChaveSecreta(antigo));
      const cofre = await abrirCofre(banco, ids.organizacao, NOGLE, ambiente({ NOGLE_ACCESS_KEY: "do-ambiente" }));
      expect([cofre.situacao, cofre.ler("NOGLE_ACCESS_KEY")]).toEqual(["sem_migration", "do-ambiente"]);
      expect(await conferirAsIntegracoes(banco, ids.organizacao, ambiente({}))).toEqual({ situacao: "sem_migration" });
    } finally {
      await antigo.close();
    }
  });
});
