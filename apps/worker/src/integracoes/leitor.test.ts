// Os workers em uso (a Ora Connect e os pagamentos) não param por causa do cofre da central (INTEG-CENTRAL; ADR-026; pedido
// da sessão principal, 03/12 21:05): se o cofre não abrir, o aviso vai ao log, sem segredo, e o leitor é o do ambiente,
// como antes da central. Banco SIMULADO; valores FICTÍCIOS.
import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";

import { bancoDoCofre } from "../supabase.ts";
import type { Cofre } from "./cofre.ts";
import { configurarFilasDaCentral, leitorOuAmbiente } from "./leitor.ts";

const ORG = "00000000-0000-4000-8000-000000000001";
const SEGREDO = "segredo-ficticio-que-nunca-vai-ao-log-0123456789";
const ambiente = (valores: Record<string, string>) => (nome: string) => valores[nome] ?? "";
const doAmbiente = ambiente({ NOGLE_ACCESS_KEY: "do-ambiente", ORA_ORGANIZACAO_ID: ORG });

async function comAvisos(abrir: () => Promise<Cofre>) {
  const avisos: string[] = [];
  const ler = await leitorOuAmbiente(doAmbiente, ["NOGLE_ACCESS_KEY"], (linha) => avisos.push(linha), abrir);
  return { ler, avisos };
}

describe("o cofre que não abre não para o worker em uso", () => {
  it("erro do banco: o aviso no log (só o código e a mensagem segura) e as chaves do ambiente", async () => {
    const { ler, avisos } = await comAvisos(async () => { throw Object.assign(new Error(`conexão recusada ${SEGREDO}`), { code: "ECONNREFUSED" }); });
    expect(ler("NOGLE_ACCESS_KEY")).toBe("do-ambiente");
    expect(avisos).toHaveLength(1);
    expect(avisos[0]).toMatch(/^aviso: o cofre das integrações não abriu \(ECONNREFUSED: conexão recusada \[omitido\]\); seguindo com as chaves do ambiente$/);
    expect(avisos.join("\n")).not.toContain(SEGREDO);
  });

  it("erro antes de chegar ao banco (lançado na hora) e resposta fora da forma: o mesmo", async () => {
    const sincrono = await comAvisos(() => { throw new Error("endereço inválido"); });
    expect([sincrono.ler("NOGLE_ACCESS_KEY"), sincrono.avisos.length]).toEqual(["do-ambiente", 1]);
    const foraDaForma = await comAvisos(() => Promise.reject(new Error("o cofre das integrações respondeu fora da forma")));
    expect([foraDaForma.ler("NOGLE_ACCESS_KEY"), foraDaForma.avisos.length]).toEqual(["do-ambiente", 1]);
  });

  it("o banco que não responde: o prazo vence, e o worker segue com o ambiente", async () => {
    const parado = { rpc: () => new Promise(() => undefined) } as unknown as SupabaseClient;
    const inicio = Date.now();
    const { ler, avisos } = await comAvisos(async () => {
      const banco = bancoDoCofre(parado, 50);
      const nomes = await banco.ler(ORG, ["NOGLE_ACCESS_KEY"]);
      return { ler: () => String(nomes), situacao: "lido", doCofre: new Set<string>() };
    });
    expect(Date.now() - inicio).toBeLessThan(5_000);
    expect(ler("NOGLE_ACCESS_KEY")).toBe("do-ambiente");
    expect(avisos[0]).toContain("prazo_esgotado: o cofre das integrações não respondeu a tempo");
  });

  it("o cofre que abre: o leitor dele, sem aviso", async () => {
    const { ler, avisos } = await comAvisos(async () => ({ ler: ambiente({ NOGLE_ACCESS_KEY: "do-cofre" }), situacao: "lido", doCofre: new Set(["NOGLE_ACCESS_KEY"]) }));
    expect([ler("NOGLE_ACCESS_KEY"), avisos]).toEqual(["do-cofre", []]);
  });
});

describe("a configuração da Central e a autorização de cada fila", () => {
  const canais = { google: ["GA4_API_SECRET"], meta: ["META_PIXEL_ID"] };
  const env = ambiente({ META_PIXEL_ID: "123" });
  const abrir = vi.fn(async (): Promise<Cofre> => ({
    ler: nome => nome === "GA4_API_SECRET" ? "teste" : env(nome),
    situacao: "lido", doCofre: new Set(["GA4_API_SECRET"]),
  }));

  it("confere as duas fontes e preserva a execução do canal só no ambiente", async () => {
    const filas = await configurarFilasDaCentral(env, canais, [], abrir);
    expect(abrir).toHaveBeenCalledWith(env, ["GA4_API_SECRET", "META_PIXEL_ID"]);
    expect(filas?.ler("GA4_API_SECRET")).toBe("teste");
    expect(filas?.ler("META_PIXEL_ID")).toBe("123");
    expect(filas?.podeProcessar("google")).toBe(false);
    expect(filas?.podeProcessar("meta")).toBe(true);
  });

  it("libera só o canal autorizado e prioriza o modo de conferência", async () => {
    const liberado = await configurarFilasDaCentral(env, canais, ["--processar=google"], abrir);
    expect(liberado?.podeProcessar("google")).toBe(true);
    expect(liberado?.podeProcessar("outro")).toBe(false);
    expect(liberado?.podeProcessar("meta")).toBe(false);
    const errado = await configurarFilasDaCentral(env, canais, ["--processar=meta"], abrir);
    expect(errado?.podeProcessar("google")).toBe(false);
    const conferir = await configurarFilasDaCentral(env, canais, ["--conferir", "--processar=google"], abrir);
    expect(conferir?.podeProcessar("google")).toBe(false);
    expect(conferir?.podeProcessar("meta")).toBe(false);
  });

  it("para se o cofre falha e registra só uma mensagem fixa", async () => {
    const aviso = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const filas = await configurarFilasDaCentral(env, canais, ["--processar=google"], async () => { throw Error(SEGREDO); });
      expect(filas).toBeNull();
      expect(aviso.mock.calls).toEqual([["Cofre das integrações indisponível. A fila não foi processada."]]);
    } finally {
      aviso.mockRestore();
    }
  });
});
