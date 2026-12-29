// Exclusivamente para bancos descartáveis dos testes. Gera fatos históricos com a definição
// anterior à retirada; restaura o bloqueio ANTES de qualquer leitura/estorno/repasse testado.
// Não exportado por pacote, não chamado por aplicação, não concede permissões nem cria bypass SQL.
import { migrations, reversao, type ExecutorSql } from "./banco-de-teste";

const retirada = migrations().find(m => m.nome.endsWith("_financeiras_encerradas.sql"));
if (!retirada) throw new Error("Migration de retirada das financeiras ausente");

export async function comFinanceirasLegadas<T>(db: ExecutorSql, acao: () => Promise<T>): Promise<T> {
  // Os testes PGlite já rodam em transação. Em erro, desfazer a preparação por inteiro.
  await db.exec("savepoint fixture_financeira_legada");
  try {
    await db.exec(reversao(retirada!.nome));
    const r = await acao();
    await db.exec(retirada!.sql);
    await db.exec("release savepoint fixture_financeira_legada");
    return r;
  } catch (e) {
    await db.exec("rollback to savepoint fixture_financeira_legada");
    await db.exec("release savepoint fixture_financeira_legada");
    throw e;
  }
}
// Pix PicPay é histórico a partir de 29/12. Somente a fixture anterior à retirada pode originar
// esses fatos; o bloqueio novo é restaurado ANTES do relatório/conciliação/estorno sob teste.
const trocaMaquininha = migrations().find(m => m.nome.endsWith("_maquininha_so_forma_de_pagamento.sql"));
if (!trocaMaquininha) throw new Error("Migration maquininha opcional ausente");
export async function prepararPixPicPayLegado<T>(db: ExecutorSql, pagamentos: readonly object[], acao: () => Promise<T>): Promise<T> {
  if (!pagamentos.some(p => ("meio" in p && p.meio === "pix_picpay") || ("meio_entrada" in p && p.meio_entrada === "pix_picpay"))) return acao();
  await db.exec("savepoint fixture_pix_picpay_legado");
  try {
    // Recoloca apenas o validador vigente antes da retirada, não a antiga obrigação de terminal.
    await db.exec(reversao(trocaMaquininha!.nome).split("create or replace function privado.terminal_do_pagamento")[0]!);
    const r = await acao();
    await db.exec(trocaMaquininha!.sql);
    await db.exec("release savepoint fixture_pix_picpay_legado");
    return r;
  } catch(e) {
    await db.exec("rollback to savepoint fixture_pix_picpay_legado");
    await db.exec("release savepoint fixture_pix_picpay_legado");
    throw e;
  }
}
export function prepararPagamentosLegados<T>(db: ExecutorSql, pagamentos: readonly object[], acao: () => Promise<T>): Promise<T> {
  return prepararPixPicPayLegado(db, pagamentos, () =>
    pagamentos.some(p => "meio" in p && (p.meio === "payjoy" || p.meio === "aiva"))
      ? comFinanceirasLegadas(db, acao) : acao());
}
// A conexão administrativa do PostgreSQL real é independente e usada só antes da disputa.
export async function prepararFinanceiraLegadaPg<T>(admin: ExecutorSql, acao: () => Promise<T>): Promise<T> {
  await admin.exec(reversao(retirada!.nome));
  try { return await acao(); } finally { await admin.exec(retirada!.sql); }
}
