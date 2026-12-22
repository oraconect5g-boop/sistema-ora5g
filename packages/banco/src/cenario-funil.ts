import type { PGlite } from "@electric-sql/pglite";
import { readFileSync } from "node:fs";

import { reversao } from "./banco-de-teste";

export const pausaDoFunil = "20261222180000_pausa_operacional_do_funil.sql";
const aplicarPausa = readFileSync(new URL(`../supabase/migrations/${pausaDoFunil}`, import.meta.url), "utf8");

/** Monta histórico anterior à pausa somente na fixture PGlite e repõe a regra antes das verificações. */
export async function montarHistoricoDoFunil<T>(db: PGlite, montar: () => Promise<T>): Promise<T> {
  await db.exec(reversao(pausaDoFunil));
  try {
    return await montar();
  } finally {
    await db.exec(aplicarPausa);
  }
}
