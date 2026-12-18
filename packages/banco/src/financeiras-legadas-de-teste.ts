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
export function prepararPagamentosLegados<T>(db: ExecutorSql, pagamentos: readonly object[], acao: () => Promise<T>): Promise<T> {
  return pagamentos.some(p => "meio" in p && (p.meio === "payjoy" || p.meio === "aiva"))
    ? comFinanceirasLegadas(db, acao) : acao();
}
// A conexão administrativa do PostgreSQL real é independente e usada só antes da disputa.
export async function prepararFinanceiraLegadaPg<T>(admin: ExecutorSql, acao: () => Promise<T>): Promise<T> {
  await admin.exec(reversao(retirada!.nome));
  try { return await acao(); } finally { await admin.exec(retirada!.sql); }
}
