// O esquema sem os avisos que o Supabase aponta no banco (lote BANCO-a; plano de 16/11/2026, onda 0, item 5): toda chave
// estrangeira com um índice que a cobre (as colunas da chave no começo do índice, em qualquer ordem: o banco usa o índice
// para as igualdades da chave; o verificador do Supabase pede a mesma ordem e por isso ainda aponta as fotos, cujo aviso
// ficou aceito em 09/11, na revisão do Codex), toda tabela do esquema privado com RLS ligado, e toda tabela com RLS e
// nenhuma política com o
// comentário que diz que o acesso é só por função. As regras valem também para as migrations que vierem: uma tabela
// nova sem índice na chave, sem RLS no privado ou sem o comentário quebra este teste. Banco em memória com todas as
// migrations.
// ORA-QUAL-002 (15/12): no public, toda tabela tem RLS (uma tabela nova do public nasce aberta para anon e authenticated
// pela API, como no Supabase: supabase-simulado.sql), e a tabela com RLS e nenhuma política só passa se estiver na lista
// de exceções abaixo, com o motivo, e sem nenhum privilégio para anon e authenticated.
import type { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { criarBanco } from "./banco-de-teste";

// As tabelas do public com RLS ligado e nenhuma política, de propósito: ninguém lê nem grava nelas direto pela API; só as
// funções security definer de cada uma (conferido em 15/12: nenhuma função security invoker, nenhuma visão e nenhum
// supabase.from() do app usa estas tabelas). Tabela nova assim pede uma linha aqui, com o motivo, ou uma política.
const EXCECOES_SO_POR_FUNCAO: Record<string, string> = {
  assinatura_cobrancas: "PAY-015c: o worker grava pela assinatura_consulta_aplicar e a tela lê pela assinaturas_do_cliente.",
  assinaturas: "PAY-015c: só pelas funções da assinatura no cartão (assinatura_pedir, assinatura_cancelar, " +
    "assinaturas_do_cliente e as da fila do worker: assinaturas_a_criar, assinaturas_a_conferir, assinaturas_a_cancelar, " +
    "assinatura_link_registrar, assinatura_criacao_falhou, assinatura_consulta_aplicar, assinatura_cancelada_na_asaas).",
  locacao_contratos: "LOC-a: só pelas funções da locação (locacao_contrato_criar, locacao_contrato_entregar, " +
    "locacao_contrato_devolver, locacao_contrato_cancelar, locacao_contratos, locacao_contrato, locacao_carteira, " +
    "locacao_parcela_baixar).",
  locacao_parcelas: "LOC-a: só pelas funções da locação (locacao_contrato_entregar cria; locacao_parcela_baixar e " +
    "locacao_parcela_desfazer dão e desfazem a baixa; locacao_contrato, locacao_contratos e locacao_carteira leem).",
  locacao_planos: "LOC-a: só pelas funções da locação (locacao_planos, locacao_plano_salvar, locacao_contrato_criar).",
  loja_devolucao_unidades: "ORA-ONLINE-005: só pelas funções da devolução do site (loja_arrependimento_pedir, " +
    "loja_devolucoes_da_loja, loja_devolucao_conferir, loja_devolucao_aprovar).",
  pedido_compra_itens: "INV-009a: só pelas funções pedido_compra_criar, pedidos_compra e pedido_compra.",
  pedidos_compra: "INV-009a: só pelas funções do pedido de compra (pedido_compra_criar, pedido_compra_encerrar, " +
    "pedido_compra_ligar_entrada, pedidos_compra, pedido_compra).",
};

let db: PGlite;
beforeAll(async () => { db = await criarBanco(); });
afterAll(async () => { await db.close(); });

describe("o esquema sem os avisos do Supabase (BANCO-a)", () => {
  it("toda chave estrangeira dos esquemas public e privado tem um índice que começa pelas colunas dela, em qualquer ordem", async () => {
    const { rows } = await db.query<{ chave: string }>(`
      select c.conrelid::regclass::text || ' ' || c.conname as chave
      from pg_constraint c
      where c.contype = 'f' and c.connamespace in ('public'::regnamespace, 'privado'::regnamespace)
        and not exists (
          select 1 from pg_index i
          where i.indrelid = c.conrelid
            and (select array_agg(x order by x) from unnest((i.indkey::int2[])[0:array_length(c.conkey, 1) - 1]) x)
              = (select array_agg(x order by x) from unnest(c.conkey::int2[]) x)
        )
      order by 1`);
    expect(rows.map((r) => r.chave)).toEqual([]);
  });

  it("nenhum índice repete outro com as mesmas colunas no começo (o caso das fotos, decidido em 09/11)", async () => {
    const { rows } = await db.query<{ par: string }>(`
      select a.indexrelid::regclass::text || ' = ' || b.indexrelid::regclass::text as par
      from pg_index a join pg_index b on a.indrelid = b.indrelid and a.indexrelid < b.indexrelid
      join pg_class t on t.oid = a.indrelid
      where t.relnamespace in ('public'::regnamespace, 'privado'::regnamespace)
        and a.indpred is null and b.indpred is null and a.indexprs is null and b.indexprs is null
        and not a.indisunique and not b.indisunique and a.indnatts = 2 and b.indnatts = 2
        and (select array_agg(x order by x) from unnest(a.indkey::int2[]) x) = (select array_agg(x order by x) from unnest(b.indkey::int2[]) x)
      order by 1`);
    expect(rows.map((r) => r.par)).toEqual([]);
  });

  it("toda tabela do esquema privado tem RLS ligado", async () => {
    const { rows } = await db.query<{ tabela: string }>(`
      select c.oid::regclass::text as tabela from pg_class c
      where c.relnamespace = 'privado'::regnamespace and c.relkind = 'r' and not c.relrowsecurity
      order by 1`);
    expect(rows.map((r) => r.tabela)).toEqual([]);
  });

  it("toda tabela com RLS e nenhuma política diz no comentário que o acesso é só por função", async () => {
    const { rows } = await db.query<{ tabela: string; comentario: string | null }>(`
      select c.oid::regclass::text as tabela, obj_description(c.oid, 'pg_class') as comentario
      from pg_class c
      where c.relnamespace in ('public'::regnamespace, 'privado'::regnamespace) and c.relkind = 'r' and c.relrowsecurity
        and not exists (select 1 from pg_policy p where p.polrelid = c.oid)
      order by 1`);
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.filter((r) => !/só (por|pel)/i.test(r.comentario ?? "")).map((r) => r.tabela)).toEqual([]);
  });

  it("toda tabela do esquema public tem RLS ligado (ORA-QUAL-002)", async () => {
    const { rows } = await db.query<{ tabela: string }>(`
      select c.relname as tabela from pg_class c
      where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p') and not c.relrowsecurity
      order by 1`);
    expect(rows.map((r) => r.tabela)).toEqual([]);
  });

  it("no public, tabela com RLS e sem política só passa na lista de exceções, com o motivo e fechada para a API (ORA-QUAL-002)", async () => {
    const { rows } = await db.query<{ tabela: string; aberta: boolean }>(`
      select c.relname as tabela,
        has_table_privilege('anon', c.oid, 'SELECT,INSERT,UPDATE,DELETE')
          or has_table_privilege('authenticated', c.oid, 'SELECT,INSERT,UPDATE,DELETE') as aberta
      from pg_class c
      where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p') and c.relrowsecurity
        and not exists (select 1 from pg_policy p where p.polrelid = c.oid)
      order by 1`);
    expect(rows.map((r) => r.tabela)).toEqual(Object.keys(EXCECOES_SO_POR_FUNCAO).sort());
    expect(rows.filter((r) => r.aberta).map((r) => r.tabela)).toEqual([]);
    expect(Object.entries(EXCECOES_SO_POR_FUNCAO).filter(([, motivo]) => motivo.trim().length < 20).map(([t]) => t)).toEqual([]);
  });
});
