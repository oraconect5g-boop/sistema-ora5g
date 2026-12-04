// A ligação do worker dos marketplaces com o banco (lote MKTPL-b), com o cliente do Supabase SIMULADO: as funções
// marketplace_worker_* com os argumentos pelo nome certo (a prova contra as funções de verdade está em
// ponta-a-ponta.test.ts). E o executável: sem as variáveis, diz "aguardando chave" por canal e termina sem erro.
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";

import { bancoDosMarketplaces } from "../supabase.ts";

function simulado(respostas: Record<string, { data: unknown; error: unknown }>) {
  const chamadas: { nome: string; argumentos: unknown }[] = [];
  const cliente = {
    rpc: async (nome: string, argumentos: unknown) => { chamadas.push({ nome, argumentos }); return respostas[nome] ?? { data: null, error: null }; },
  } as unknown as SupabaseClient;
  return { cliente, chamadas };
}

describe("a ligação do worker dos marketplaces com o banco", () => {
  it("chama cada função do worker com os argumentos pelo nome; lista vazia quando o banco devolve nulo", async () => {
    const s = simulado({ marketplace_worker_aviso_concluir: { data: "processado", error: null }, marketplace_worker_anuncio_resultado: { data: "sincronizado", error: null } });
    const banco = bancoDosMarketplaces(s.cliente);
    await banco.ligarFila("mercado_livre", "a".repeat(64));
    expect(await banco.autorizacoes("mercado_livre")).toEqual([]);
    await banco.concluirAutorizacao("aut-1", null, "mercado_livre_codigo_recusado");
    expect(await banco.contas("tiktok_shop")).toEqual([]);
    await banco.atualizarConta("conta-1", null, "token_ilegivel", true);
    expect(await banco.avisos("mercado_livre", 50)).toEqual([]);
    expect(await banco.concluirAviso("aviso-1", "processado", null)).toBe("processado");
    await banco.gravarPedido("conta-1", { id_externo: "1", data: "2026-12-03", bruto: 100, itens: [{ numero: 1, quantidade: 1, valor: 100 }], efeito: "nenhum", eventos: [] });
    await banco.consultaFeita("conta-1", "2026-12-03T15:00:00.000Z");
    expect(await banco.anuncios("mercado_livre", 20)).toEqual([]);
    expect(await banco.resultadoDoAnuncio("anuncio-1", { tipo: "falha", versao: "v", motivo: "sem_conexao_com_o_mercado_livre" })).toBe("sincronizado");
    expect(s.chamadas.map((c) => [c.nome, Object.keys(c.argumentos as object)])).toEqual([
      ["marketplace_worker_ligar_fila", ["p_canal", "p_impressao"]],
      ["marketplace_worker_autorizacoes", ["p_canal"]],
      ["marketplace_worker_autorizacao_concluir", ["p_autorizacao", "p_contas", "p_motivo"]],
      ["marketplace_worker_contas", ["p_canal"]],
      ["marketplace_worker_conta_atualizar", ["p_conta", "p_tokens", "p_motivo", "p_reautorizar"]],
      ["marketplace_worker_avisos", ["p_canal", "p_limite"]],
      ["marketplace_worker_aviso_concluir", ["p_aviso", "p_situacao", "p_motivo"]],
      ["marketplace_worker_pedido_gravar", ["p_conta", "p_pedido"]],
      ["marketplace_worker_consulta_feita", ["p_conta", "p_ate"]],
      ["marketplace_worker_anuncios", ["p_canal", "p_limite"]],
      ["marketplace_worker_anuncio_resultado", ["p_anuncio", "p_resultado"]],
    ]);
  });

  it("o erro do banco sobe com o código (a rodada decide; o executável registra só a mensagem segura)", async () => {
    const s = simulado({ marketplace_worker_pedido_gravar: { data: null, error: { code: "22023", message: "Pedido do canal fora do formato" } } });
    await expect(bancoDosMarketplaces(s.cliente).gravarPedido("c", { id_externo: "1", data: "2026-12-03", bruto: 1, itens: [], efeito: "nenhum", eventos: [] }))
      .rejects.toMatchObject({ code: "22023" });
  });
});

describe("o executável do worker dos marketplaces", () => {
  it("sem as variáveis, cada canal diz \"aguardando chave\" e o que falta (só os nomes); a Shopee espera também o contrato; nada é chamado", () => {
    const pastaVazia = mkdtempSync(join(tmpdir(), "ora5g-marketplaces-"));
    try {
      const raiz = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
      const r = spawnSync(process.execPath, ["src/executar-marketplaces.ts"], {
        cwd: raiz, encoding: "utf8", timeout: 60_000,
        env: { PATH: process.env.PATH ?? "", HOME: process.env.HOME ?? "", ORA_PASTA_AMBIENTE: pastaVazia },
      });
      expect(r.stderr).toBe("");
      expect(r.status).toBe(0);
      const linhas = r.stdout.trim().split("\n");
      expect(linhas).toHaveLength(3);
      const TRABALHO = "NEXT_PUBLIC_SUPABASE_URL, SUPABASE_SECRET_KEY, APP_ENCRYPTION_KEY";
      expect(linhas[0]).toMatch(new RegExp(`mercado_livre: aguardando chave \\(falta: ${TRABALHO}, MERCADOLIVRE_APP_ID, MERCADOLIVRE_CLIENT_SECRET, MERCADOLIVRE_REDIRECT_URI\\)$`));
      expect(linhas[1]).toMatch(new RegExp(`shopee: aguardando chave \\(falta: ${TRABALHO}, SHOPEE_ENVIRONMENT, SHOPEE_PARTNER_ID, SHOPEE_PARTNER_KEY, SHOPEE_REDIRECT_URI\\); aguardando contrato`));
      expect(linhas[2]).toMatch(new RegExp(`tiktok_shop: aguardando chave \\(falta: ${TRABALHO}, TIKTOKSHOP_APP_KEY, TIKTOKSHOP_APP_SECRET, TIKTOKSHOP_SERVICE_ID, TIKTOKSHOP_REDIRECT_URI\\)$`));
    } finally {
      rmSync(pastaVazia, { recursive: true, force: true });
    }
  });
});
