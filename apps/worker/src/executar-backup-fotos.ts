// Uso (no servidor, pela rotina da noite, quando o proprietário mandar ligar: deploy/homologacao/backup-fotos.sh):
//   node apps/worker/src/executar-backup-fotos.ts
// A cópia das fotos e documentos do Storage (ORA-QUAL-005; backup/fotos.ts): só LÊ o Storage, com a chave secreta do
// .env.local da pasta do worker (ORA_PASTA_AMBIENTE muda a pasta), e grava em ~/backups/fotos/AAAA-MM-DD/ (ORA_BACKUP_DIR
// muda a raiz). Sem a chave, diz o que falta e sai com 2, sem chamar nada. Log só com contagens e, nas falhas, o caminho
// no Storage (nomes gerados pelo sistema) com o código do erro; nunca a chave.
import { createRequire } from "node:module";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { copiarFotos, DIAS_GUARDADOS } from "./backup/fotos.ts";
import { mensagemSegura } from "./identidade.ts";
import { clienteAdministrativo } from "./supabase.ts";

const exigir = createRequire(import.meta.url);
const { loadEnvConfig } = exigir("@next/env") as { loadEnvConfig: (pasta: string, dev: boolean, log: { info: () => void; error: () => void }) => unknown };

const pasta = process.env.ORA_PASTA_AMBIENTE ?? join(dirname(fileURLToPath(import.meta.url)), "..");
Object.assign(process.env, { NODE_ENV: "production" });
loadEnvConfig(pasta, false, { info: () => {}, error: () => {} });

const ler = (nome: string) => process.env[nome]?.trim() ?? "";
const agora = new Date();
const url = ler("NEXT_PUBLIC_SUPABASE_URL");
const chave = ler("SUPABASE_SECRET_KEY");
const raiz = join(ler("ORA_BACKUP_DIR") || join(homedir(), "backups"), "fotos");

const faltando = [!url && "NEXT_PUBLIC_SUPABASE_URL", !chave && "SUPABASE_SECRET_KEY"].filter(Boolean);
if (faltando.length > 0) {
  console.log(`${agora.toISOString()} cópia das fotos: nada foi feito; falta ${faltando.join(", ")}`);
  process.exit(2);
}
if (!url.startsWith("https://")) {
  console.error(`${agora.toISOString()} cópia das fotos: o endereço do Supabase não é https; nada foi feito`);
  process.exit(2);
}

try {
  const r = await copiarFotos(clienteAdministrativo(url, chave).storage, raiz, { hoje: agora });
  const falhas = r.falhas.slice(0, 5).map((f) => `${f.caminho}: ${f.motivo}`).join("; ") + (r.falhas.length > 5 ? "; ..." : "");
  console.log([
    `${agora.toISOString()} cópia das fotos em ${r.pasta}: ${r.buckets} buckets, ${r.arquivos} arquivos`,
    `${r.baixados} baixados (${r.bytesBaixados} bytes), ${r.ligados} com link para a cópia anterior`,
    r.falhas.length > 0
      ? `${r.falhas.length} falhas (${falhas}); as cópias antigas ficaram (só se apagam depois de uma cópia sem falhas)`
      : `0 falhas; ${r.apagadas.length} cópias com mais de ${DIAS_GUARDADOS} dias apagadas`,
  ].join("; "));
  process.exit(r.falhas.length > 0 ? 1 : 0);
} catch (erro) {
  console.error(`${agora.toISOString()} cópia das fotos falhou; nenhuma cópia nova foi guardada: ${mensagemSegura(erro)}`);
  process.exit(1);
}
