// A rodada da medição dos anúncios (lote INTEG-MG; ORA-META-005), com o banco e o destino SIMULADOS: sem consentimento,
// nada chega ao destino; o que vem fora do formato não sai; o resultado de cada evento volta ao banco. E o worker sem as
// chaves: desligado, "aguardando chave", sem chamar nada. Quem decide a fila é o banco:
// packages/banco/src/medicao-e-feeds.test.ts. Dados FICTÍCIOS.
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { lerEventoDaFila, type DestinoDaMedicao, type EventoDaFila, type ResultadoDaMedicao } from "./fila.ts";
import { rodadaDaMedicao, type BancoDaMedicao } from "./processar.ts";

const PRODUTO = "00000000-0000-4000-9000-000000000020";
const bruto = (n: number, extra: Record<string, unknown> = {}) => ({
  id: `5f000000-0000-4000-8000-${String(n).padStart(12, "0")}`, tipo: "visita_produto", quando: "2026-12-03T20:00:00.123+00:00",
  url: `https://loja.exemplo.invalid/loja/${PRODUTO}`, visitante: "5e000000-0000-4000-8000-000000000001", pedido: null, valor_centavos: 139_900,
  itens: [{ id: PRODUTO, nome: "Galaxy A15", marca: "Samsung", categoria: "Celulares", preco_centavos: 139_900, quantidade: 1 }],
  ip: "203.0.113.7", navegador: "Mozilla/5.0 (teste)", fbp: "fb.1.1764800000000.123456789", fbc: null, sessao: 1_764_800_000, consentiu: true, ...extra,
});

function simulados(fila: unknown[]) {
  const registrados: [DestinoDaMedicao, ResultadoDaMedicao[]][] = [];
  const enviados: EventoDaFila[][] = [];
  const banco: BancoDaMedicao = {
    aEnviar: async () => fila,
    resultado: async (destino, resultados) => { registrados.push([destino, resultados]); return resultados.length; },
  };
  const enviar = async (eventos: readonly EventoDaFila[]) => {
    enviados.push([...eventos]);
    return eventos.map((e): ResultadoDaMedicao => ({ id: e.id, situacao: "enviado" }));
  };
  return { banco, enviar, registrados, enviados };
}

describe("a leitura da fila", () => {
  it("o evento do banco vira o evento do adaptador; o fbp e o fbc fora do formato ficam de fora", () => {
    expect(lerEventoDaFila(bruto(1))).toEqual({
      id: bruto(1).id, tipo: "visita_produto", quando: new Date("2026-12-03T20:00:00.123Z"), url: bruto(1).url, visitante: bruto(1).visitante, pedido: null,
      valorCentavos: 139_900, itens: [{ id: PRODUTO, grupo: null, nome: "Galaxy A15", variacao: null, marca: "Samsung", categoria: "Celulares", precoCentavos: 139_900, quantidade: 1 }],
      ip: "203.0.113.7", navegador: "Mozilla/5.0 (teste)", fbp: "fb.1.1764800000000.123456789", fbc: null, sessao: 1_764_800_000, consentiu: true,
    });
    expect(lerEventoDaFila(bruto(1, { fbp: "fb.1.1.x", fbc: "outra coisa" }))).toMatchObject({ fbp: null, fbc: null });
  });

  it("recusa o que não confere: o tipo, a página sem https, o valor, os itens e a compra sem pedido", () => {
    for (const ruim of [
      bruto(1, { tipo: "contato" }), bruto(1, { url: "http://loja.exemplo.invalid/" }), bruto(1, { valor_centavos: -1 }), bruto(1, { valor_centavos: 1.5 }),
      bruto(1, { itens: [] }), bruto(1, { itens: [{ id: "x", nome: "y", preco_centavos: 1, quantidade: 1 }] }), bruto(1, { tipo: "compra" }),
      bruto(1, { pedido: "4d000000-0000-4000-8000-000000000001" }), bruto(1, { quando: "ontem" }), null, "texto",
    ]) {
      expect(lerEventoDaFila(ruim)).toBeNull();
    }
  });
});

describe("a rodada (ORA-META-005)", () => {
  it("sem consentimento, o evento nunca chega ao destino; o fora do formato também não; cada resultado volta ao banco", async () => {
    const s = simulados([bruto(1), bruto(2, { consentiu: false }), bruto(3, { tipo: "contato" }), bruto(4)]);
    const resumo = await rodadaDaMedicao(s.banco, "meta", s.enviar);
    expect(s.enviados.map((l) => l.map((e) => e.id))).toEqual([[bruto(1).id, bruto(4).id]]);
    expect(resumo).toEqual({ lidos: 4, enviados: 2, recusados: 2, falhas: 0, semConsentimento: 1, foraDoFormato: 1 });
    expect(s.registrados).toEqual([["meta", [
      { id: bruto(3).id, situacao: "recusado", motivo: "o evento veio fora do formato e não saiu" },
      { id: bruto(2).id, situacao: "recusado", motivo: "sem o consentimento do visitante: não saiu" },
      { id: bruto(1).id, situacao: "enviado" }, { id: bruto(4).id, situacao: "enviado" },
    ]]]);
  });

  it("ninguém consentiu: o destino não é chamado", async () => {
    const s = simulados([bruto(1, { consentiu: false }), bruto(2, { consentiu: "true" })]);
    expect(await rodadaDaMedicao(s.banco, "google", s.enviar)).toMatchObject({ enviados: 0, semConsentimento: 2 });
    expect(s.enviados).toEqual([]);
  });

  it("fila vazia: nada é chamado nem registrado", async () => {
    const s = simulados([]);
    expect(await rodadaDaMedicao(s.banco, "meta", s.enviar)).toMatchObject({ lidos: 0 });
    expect(s.enviados).toEqual([]);
    expect(s.registrados).toEqual([]);
  });
});

describe("o worker sem as chaves", () => {
  const SCRIPT = fileURLToPath(new URL("../executar-medicao.ts", import.meta.url));
  const rodar = (variaveis: Record<string, string>) => {
    const pasta = mkdtempSync(join(tmpdir(), "medicao-"));
    try {
      return spawnSync(process.execPath, [SCRIPT], { env: { PATH: process.env.PATH ?? "", ORA_PASTA_AMBIENTE: pasta, ...variaveis }, encoding: "utf8", timeout: 60_000 });
    } finally {
      rmSync(pasta, { recursive: true, force: true });
    }
  };

  it("sem nenhuma variável: os dois destinos aguardando chave, com os nomes do que falta, e sai sem erro", () => {
    const r = rodar({});
    expect(r.status).toBe(0);
    expect(r.stdout).toContain("medição da Meta desligada: aguardando chave (META_PIXEL_ID, META_SYSTEM_USER_TOKEN)");
    expect(r.stdout).toContain("medição do Google Analytics desligada: aguardando chave (GA4_MEASUREMENT_ID, GA4_API_SECRET)");
    expect(r.stderr).toBe("");
  });

  it("com a chave da Meta e sem o banco: diz o que falta e não chama ninguém", () => {
    const r = rodar({ META_PIXEL_ID: "123456789012345", META_SYSTEM_USER_TOKEN: "token-de-mentira-do-usuario-do-sistema" });
    expect(r.status).toBe(0);
    expect(r.stdout).toContain("medição desligada: falta NEXT_PUBLIC_SUPABASE_URL, SUPABASE_SECRET_KEY");
    expect(r.stdout).not.toContain("token-de-mentira");
  });
});
