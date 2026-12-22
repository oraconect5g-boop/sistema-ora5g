// Uso (no servidor, pela rotina agendada, quando o Dono mandar ligar):
//   node apps/worker/src/executar-whatsapp.ts
// O WhatsApp oficial (lotes WHATS-a e WHATS-b): registra o número e a impressão do segredo do aviso, lê os avisos que o
// site guardou, sincroniza os modelos, expede a fila da caixa de entrada (caixa.ts) e a da nota (K1c, processar.ts).
// Lê o .env.local da pasta do worker (ORA_PASTA_AMBIENTE muda a pasta); as chaves passam por um lugar só
// (whatsapp/configuracao.ts). Sem alguma chave fica desligado: diz "aguardando chave" com os nomes, sem erro, e não
// chama nada. Log só com contagens: nada de telefone, nome, texto, link ou token.
// Consulta primeiro o cofre da Central e depois o ambiente. Com --conferir, a fila permanece parada.
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { transporteHttp } from "./connect/transporte.ts";
import { mensagemSegura } from "./identidade.ts";
import { configurarFilasDaCentral } from "./integracoes/leitor.ts";
import { bancoDaCaixa, bancoWhatsApp, clienteAdministrativo } from "./supabase.ts";
import { canalDaNota, rodadaDaCaixa } from "./whatsapp/caixa.ts";
import { configuracaoDoWhatsApp, oQueFaltaParaOWhatsApp, VARIAVEIS_DO_WHATSAPP } from "./whatsapp/configuracao.ts";
import { rodarGanchos } from "./whatsapp/ganchos.ts";
import { clienteDaMeta, ENDERECO_DA_META } from "./whatsapp/meta.ts";
import { enviarPendentes } from "./whatsapp/processar.ts";

const exigir = createRequire(import.meta.url);
const { loadEnvConfig } = exigir("@next/env") as { loadEnvConfig: (pasta: string, dev: boolean, log: { info: () => void; error: () => void }) => unknown };

const pasta = process.env.ORA_PASTA_AMBIENTE ?? join(dirname(fileURLToPath(import.meta.url)), "..");
Object.assign(process.env, { NODE_ENV: "production" });
loadEnvConfig(pasta, false, { info: () => {}, error: () => {} });

const ambiente = (nome: string) => process.env[nome]?.trim() ?? "";
const filas = await configurarFilasDaCentral(ambiente, { whatsapp: VARIAVEIS_DO_WHATSAPP }, process.argv.slice(2));
if (!filas) process.exit(1);
const { ler } = filas;
const agora = new Date().toISOString();

const faltando = oQueFaltaParaOWhatsApp(ler);
const cfg = configuracaoDoWhatsApp(ler);
if (faltando.length > 0 || !cfg) {
  console.log(`${agora} worker do WhatsApp desligado: aguardando chave (${faltando.join(", ")})`);
  process.exit(0);
}

if (!filas.podeProcessar("whatsapp")) {
  console.log(`${agora} WhatsApp: configuração conferida, fila parada.`);
  process.exit(0);
}

try {
  const cliente = clienteAdministrativo(ler("NEXT_PUBLIC_SUPABASE_URL"), ler("SUPABASE_SECRET_KEY"));
  const meta = clienteDaMeta(transporteHttp(`${ENDERECO_DA_META}/${cfg.versao}`, 20_000, "Meta"), cfg);
  const r = await rodadaDaCaixa({ banco: bancoDaCaixa(cliente), meta, numero: cfg.numeroId, segredoDoApp: cfg.segredoDoApp });
  // A nota (K1c) só sai com o número ligado à rede, o modelo da nota escolhido pelo Dono e a rodada sem parada.
  const canal = r.ligada && r.parada === null && r.ligacao.nota ? canalDaNota(meta, r.ligacao.nota) : null;
  const nota = await enviarPendentes(bancoWhatsApp(cliente), canal);
  const ganchos = await rodarGanchos();
  console.log([
    `${agora} WhatsApp: ${r.ligada ? "número ligado à rede" : "número registrado, aguardando o Dono ligá-lo à rede"}`,
    `avisos ${r.avisos.lidos} lidos, ${r.avisos.recusados} recusados, ${r.avisos.falhas} falhas, ${r.avisos.eventos} eventos`,
    r.modelos ? `modelos ${r.modelos.lidos} lidos, ${r.modelos.ignorados} ignorados${r.modelos.falha ? ` (${r.modelos.falha})` : ""}` : "modelos em dia",
    `saídas ${r.saidas.aceitas} aceitas, ${r.saidas.falhas} falhas, ${r.saidas.desconhecidas} desconhecidas, ${r.saidas.devolvidas} de volta à fila`,
    `nota ${nota.aceitos} aceitas, ${nota.falhas} falhas, ${nota.desconhecidos} desconhecidas, ${nota.devolvidos} de volta à fila${nota.bloqueado ? " (sem o modelo da nota)" : ""}`,
    `limpeza ${r.limpeza?.avisos ?? 0} avisos, ${r.limpeza?.mensagens ?? 0} mensagens; ganchos ${ganchos}`,
    ...(r.parada ? [`PARADA: ${r.parada}`] : []),
  ].join("; "));
  process.exit(r.parada !== null || r.saidas.desconhecidas + nota.desconhecidos > 0 || r.avisos.falhas > 0 ? 1 : 0);
} catch (erro) {
  console.error(`${agora} worker do WhatsApp falhou: ${mensagemSegura(erro)}`);
  process.exit(1);
}
