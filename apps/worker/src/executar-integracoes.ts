// Uso (no servidor; AINDA NÃO AGENDADO: o agendamento pede o sim do proprietário, e o deploy/ não muda neste lote):
//   node apps/worker/src/executar-integracoes.ts      (ou, na pasta do worker: npm run integracoes)
// A conferência da central de integrações do Dono (INTEG-CENTRAL, 03/12/2026; ADR-026): abre o cofre (o que o Dono colou
// na central, lido com a chave secreta), confere cada integração com o leitor ler(nome) (o cofre e, sem ele, o ambiente) e
// relata ao banco só os nomes com valor, se ela liga e o código do erro; a tela /integracoes mostra. Não chama provedor
// nenhum. Lê o .env.local da pasta do worker (ORA_PASTA_AMBIENTE muda a pasta). Sem o endereço, a chave secreta ou a
// organização, fica desligado e diz o que falta, sem erro. Log só com contagens: nada de valor.
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { mensagemSegura } from "./identidade.ts";
import { conferirAsIntegracoes, linhaDaConferencia } from "./integracoes/conferencia.ts";
import { bancoDoCofreNoAmbiente } from "./integracoes/leitor.ts";

const exigir = createRequire(import.meta.url);
const { loadEnvConfig } = exigir("@next/env") as { loadEnvConfig: (pasta: string, dev: boolean, log: { info: () => void; error: () => void }) => unknown };

const pasta = process.env.ORA_PASTA_AMBIENTE ?? join(dirname(fileURLToPath(import.meta.url)), "..");
Object.assign(process.env, { NODE_ENV: "production" });
loadEnvConfig(pasta, false, { info: () => {}, error: () => {} });

const ambiente = (nome: string) => process.env[nome]?.trim() ?? "";
const agora = new Date().toISOString();
const faltando = [
  !ambiente("NEXT_PUBLIC_SUPABASE_URL").startsWith("https://") && "NEXT_PUBLIC_SUPABASE_URL",
  !ambiente("SUPABASE_SECRET_KEY") && "SUPABASE_SECRET_KEY",
  !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(ambiente("ORA_ORGANIZACAO_ID")) && "ORA_ORGANIZACAO_ID",
].filter((x): x is string => typeof x === "string");

if (faltando.length > 0) {
  console.log(`${agora} conferência das integrações desligada: falta ${faltando.join(", ")}`);
  process.exit(0);
}

try {
  const banco = bancoDoCofreNoAmbiente(ambiente);
  if (banco === null) throw new Error("sem o banco do cofre");
  const r = await conferirAsIntegracoes(banco, ambiente("ORA_ORGANIZACAO_ID"), ambiente);
  console.log(`${agora} ${linhaDaConferencia(r)}`);
  process.exit(0);
} catch (erro) {
  console.error(`${agora} conferência das integrações falhou: ${mensagemSegura(erro)}`);
  process.exit(1);
}
