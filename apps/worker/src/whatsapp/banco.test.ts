// A ligação do worker do WhatsApp com o banco (lotes WHATS-a e WHATS-b), com o cliente do Supabase SIMULADO: as funções
// whatsapp_worker_* com os argumentos certos, a fila traduzida para o núcleo e o link do PDF no bucket privado "notas".
// E o executável: sem credencial, diz "aguardando chave" com os nomes, termina sem erro e não chama nada.
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";

import { bancoDaCaixa, bancoWhatsApp } from "../supabase.ts";

function simulado(respostas: Record<string, { data: unknown; error: unknown }>, link: { data: unknown; error: unknown }) {
  const chamadas: { nome: string; argumentos: unknown }[] = [];
  const buckets: { bucket: string; caminho: string; segundos: number }[] = [];
  const cliente = {
    rpc: async (nome: string, argumentos: unknown) => { chamadas.push({ nome, argumentos }); return respostas[nome] ?? { data: null, error: { code: "PGRST202" } }; },
    storage: { from: (bucket: string) => ({ createSignedUrl: async (caminho: string, segundos: number) => { buckets.push({ bucket, caminho, segundos }); return link; } }) },
  } as unknown as SupabaseClient;
  return { cliente, chamadas, buckets };
}

describe("a ligação do worker do WhatsApp com o banco", () => {
  it("reivindica a fila e traduz cada linha para o núcleo; registra o resultado; gera o link do PDF", async () => {
    const s = simulado({
      whatsapp_worker_reivindicar: { data: [{ envio_id: "e1", organizacao_id: "o1", telefone: "41987650001", documento_caminho: "o1/l1/p1/a.pdf", nota_numero: 801, nota_serie: 1, chave_acesso: "4".repeat(44), cliente_nome: "Carla Cliente" }], error: null },
      whatsapp_worker_resultado: { data: "aceito", error: null },
    }, { data: { signedUrl: "https://assinado.invalid/a.pdf" }, error: null });
    const banco = bancoWhatsApp(s.cliente);
    expect(await banco.reivindicar(5)).toEqual([{ envioId: "e1", telefone: "41987650001", documentoCaminho: "o1/l1/p1/a.pdf", notaNumero: 801, notaSerie: 1, chaveAcesso: "4".repeat(44), clienteNome: "Carla Cliente" }]);
    expect(s.chamadas[0]).toEqual({ nome: "whatsapp_worker_reivindicar", argumentos: { p_limite: 5 } });
    expect(await banco.registrarResultado("e1", { situacao: "aceito", provedor_id: "wamid.x" })).toBe("aceito");
    expect(s.chamadas[1]).toEqual({ nome: "whatsapp_worker_resultado", argumentos: { p_envio: "e1", p_resultado: { situacao: "aceito", provedor_id: "wamid.x" } } });
    expect(await banco.linkTemporario("o1/l1/p1/a.pdf", 600)).toBe("https://assinado.invalid/a.pdf");
    expect(s.buckets).toEqual([{ bucket: "notas", caminho: "o1/l1/p1/a.pdf", segundos: 600 }]);
  });

  it("erro do banco sobe (o executável registra só a mensagem segura); link que não sai vira nulo (o envio volta à fila)", async () => {
    const s = simulado({ whatsapp_worker_reivindicar: { data: null, error: { code: "42501", message: "sem permissão" } } }, { data: null, error: { message: "não achou" } });
    const banco = bancoWhatsApp(s.cliente);
    await expect(banco.reivindicar(5)).rejects.toMatchObject({ code: "42501" });
    expect(await banco.linkTemporario("o1/x.pdf", 600)).toBeNull();
  });
});

describe("a ligação da caixa de entrada com o banco (WHATS-b)", () => {
  it("cada função com os argumentos certos e o jsonb traduzido para o núcleo", async () => {
    const modelo = { nome: "pedido_pronto", idioma: "pt_BR", formato: "NAMED", parametros: ["nome"] };
    const s = simulado({
      whatsapp_worker_ligar: { data: { organizacao_id: "o1", modelos_sincronizados_em: null, nota: null }, error: null },
      whatsapp_worker_modelos: { data: 0, error: null },
      whatsapp_worker_avisos: { data: [{ id: 7, corpo: "{}", assinatura: `sha256=${"a".repeat(64)}` }], error: null },
      whatsapp_worker_aviso_aplicar: { data: { mensagens: 0 }, error: null },
      whatsapp_worker_saidas: { data: [{ id: 9, wa_id: "5541987650001", usuario: null, tipo: "modelo", texto: null, modelo, valores: ["Carla"] }], error: null },
      whatsapp_worker_saida_resultado: { data: "aceita", error: null },
      whatsapp_worker_limpar: { data: { avisos: 1, mensagens: 0 }, error: null },
    }, { data: null, error: null });
    const banco = bancoDaCaixa(s.cliente);
    expect(await banco.ligar("109876543210", "f".repeat(64))).toEqual({ organizacaoId: "o1", modelosSincronizadosEm: null, nota: null });
    expect(await banco.gravarModelos("109876543210", [])).toBe(0);
    expect(await banco.avisos(20)).toEqual([{ id: 7, corpo: "{}", assinatura: `sha256=${"a".repeat(64)}` }]);
    await banco.aplicarAviso(7, { assinatura_valida: true, eventos: [] });
    expect(await banco.saidas("109876543210", 10)).toEqual([
      { id: 9, waId: "5541987650001", usuario: null, tipo: "modelo", texto: null, modelo: { nome: "pedido_pronto", idioma: "pt_BR", formato: "NAMED", parametros: ["nome"] }, valores: ["Carla"] },
    ]);
    expect(await banco.resultadoDaSaida(9, { situacao: "aceita", provedor_id: "wamid.x" })).toBe("aceita");
    expect(await banco.limpar()).toEqual({ avisos: 1, mensagens: 0 });
    expect(s.chamadas).toEqual([
      { nome: "whatsapp_worker_ligar", argumentos: { p_phone_number_id: "109876543210", p_impressao: "f".repeat(64) } },
      { nome: "whatsapp_worker_modelos", argumentos: { p_phone_number_id: "109876543210", p_modelos: [] } },
      { nome: "whatsapp_worker_avisos", argumentos: { p_limite: 20 } },
      { nome: "whatsapp_worker_aviso_aplicar", argumentos: { p_aviso: 7, p_resultado: { assinatura_valida: true, eventos: [] } } },
      { nome: "whatsapp_worker_saidas", argumentos: { p_phone_number_id: "109876543210", p_limite: 10 } },
      { nome: "whatsapp_worker_saida_resultado", argumentos: { p_mensagem: 9, p_resultado: { situacao: "aceita", provedor_id: "wamid.x" } } },
      { nome: "whatsapp_worker_limpar", argumentos: {} },
    ]);
  });

  it("o modelo da nota vem traduzido; a função que falta no banco (migration não aplicada) sobe como erro", async () => {
    const s = simulado({
      whatsapp_worker_ligar: { data: { organizacao_id: "o1", modelos_sincronizados_em: "2026-12-03T20:00:00Z", nota: { nome: "nota_fiscal", idioma: "pt_BR", formato: "POSITIONAL", parametros: ["1", "2"] } }, error: null },
    }, { data: null, error: null });
    const banco = bancoDaCaixa(s.cliente);
    expect((await banco.ligar("109876543210", "f".repeat(64))).nota).toEqual({ nome: "nota_fiscal", idioma: "pt_BR", formato: "POSITIONAL", parametros: ["1", "2"] });
    await expect(banco.saidas("109876543210", 10)).rejects.toMatchObject({ code: "PGRST202" });
  });
});

describe("o executável do worker do WhatsApp", () => {
  it("sem credencial, diz \"aguardando chave\" com os nomes, termina sem erro e não chama nada", () => {
    const pastaVazia = mkdtempSync(join(tmpdir(), "ora5g-whatsapp-"));
    try {
      const raiz = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
      const r = spawnSync(process.execPath, ["src/executar-whatsapp.ts"], {
        cwd: raiz, encoding: "utf8", timeout: 60_000,
        env: { PATH: process.env.PATH ?? "", HOME: process.env.HOME ?? "", ORA_PASTA_AMBIENTE: pastaVazia },
      });
      expect(r.status).toBe(0);
      expect(r.stdout).toMatch(/worker do WhatsApp desligado: aguardando chave \(NEXT_PUBLIC_SUPABASE_URL, SUPABASE_SECRET_KEY, WHATSAPP_GRAPH_API_VERSION, WHATSAPP_BUSINESS_ACCOUNT_ID, WHATSAPP_PHONE_NUMBER_ID, WHATSAPP_ACCESS_TOKEN, WHATSAPP_APP_SECRET, WHATSAPP_WEBHOOK_VERIFY_TOKEN\)/);
    } finally {
      rmSync(pastaVazia, { recursive: true, force: true });
    }
  });
});
