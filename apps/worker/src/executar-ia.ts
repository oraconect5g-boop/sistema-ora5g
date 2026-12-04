// Uso (no servidor, pela rotina agendada, quando o proprietário autorizar; o agendamento não está no crontab):
//   node apps/worker/src/executar-ia.ts            (a fila da IA: uns 50 segundos, uma rodada a cada 3 segundos)
//   node apps/worker/src/executar-ia.ts --limpar   (uma vez por dia: apaga os textos mais velhos que os dias de guarda)
//   (ou, na pasta do worker: npm run ia e npm run ia -- --limpar)
// A IA pela API da Claude (04/12/2026; ADR-031), DESLIGADA até a chave. A chave da Anthropic (ANTHROPIC_API_KEY) vem do
// cofre da central (o Dono cola em Integrações; ADR-026), lido com a chave secreta do Supabase, e, sem ela, do ambiente.
// Sem a chave: "aguardando chave", sem chamar nada; sem o sinal deste worker, o banco recusa os pedidos do site. O cofre
// que não abre para a rodada (a chave trocada pelo Dono não é trocada em silêncio pela do ambiente). A limpeza dos textos
// não precisa da chave da Anthropic: a guarda vale mesmo com a IA desligada. Lê o .env.local da pasta do worker
// (ORA_PASTA_AMBIENTE muda a pasta). Log só com contagens e o custo estimado: nada de texto, chave ou valor.
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { INTEGRACOES_DA_MATRIZ, type Leitor } from "@ora5g/dominio/integracoes";
import { emDolares } from "@ora5g/dominio/integracoes/ia/precos";

import { bancoDaIa } from "./ia/banco.ts";
import { ClienteDaIa } from "./ia/cliente.ts";
import { credenciaisDaIa, VARIAVEIS_DA_IA } from "./ia/credenciais.ts";
import { rodada, RESUMO_DA_IA_VAZIO, type ResumoDaIa } from "./ia/processar.ts";
import { mensagemSegura } from "./identidade.ts";
import { leitorDoWorker } from "./integracoes/leitor.ts";
import { clienteAdministrativo } from "./supabase.ts";

const exigir = createRequire(import.meta.url);
const { loadEnvConfig } = exigir("@next/env") as { loadEnvConfig: (pasta: string, dev: boolean, log: { info: () => void; error: () => void }) => unknown };

const pasta = process.env.ORA_PASTA_AMBIENTE ?? join(dirname(fileURLToPath(import.meta.url)), "..");
Object.assign(process.env, { NODE_ENV: "production" });
loadEnvConfig(pasta, false, { info: () => {}, error: () => {} });

const doAmbiente: Leitor = (nome) => process.env[nome]?.trim() ?? "";
const agora = () => new Date().toISOString();
const organizacao = doAmbiente("ORA_ORGANIZACAO_ID");
const infraestrutura = [
  !doAmbiente("NEXT_PUBLIC_SUPABASE_URL").startsWith("https://") && "NEXT_PUBLIC_SUPABASE_URL",
  !doAmbiente("SUPABASE_SECRET_KEY") && "SUPABASE_SECRET_KEY",
  !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(organizacao) && "ORA_ORGANIZACAO_ID",
].filter((x): x is string => typeof x === "string");
const banco = () => bancoDaIa(clienteAdministrativo(doAmbiente("NEXT_PUBLIC_SUPABASE_URL"), doAmbiente("SUPABASE_SECRET_KEY")));

if (process.argv.includes("--limpar")) {
  if (infraestrutura.length > 0) {
    console.log(`${agora()} limpeza da IA desligada: falta ${infraestrutura.join(", ")}`);
    process.exit(0);
  }
  try {
    const apagados = await banco().limpar(organizacao);
    if (apagados > 0) console.log(`${agora()} IA: textos de ${apagados} pedido(s) apagados pelos dias de guarda`);
    process.exit(0);
  } catch (erro) {
    console.error(`${agora()} limpeza da IA falhou: ${mensagemSegura(erro)}`);
    process.exit(1);
  }
}

// O cofre da central (sem a infraestrutura, só o ambiente); o erro do banco para a rodada, sem chamar a Anthropic.
let ler: Leitor;
try {
  ler = (await leitorDoWorker(doAmbiente, INTEGRACOES_DA_MATRIZ.find((i) => i.id === "ia")?.variaveis ?? VARIAVEIS_DA_IA)).ler;
} catch (erro) {
  console.error(`${agora()} worker da IA: o cofre das integrações não abriu (${mensagemSegura(erro).replace(/^: /, "")}); nada foi chamado`);
  process.exit(1);
}

const credenciais = credenciaisDaIa(ler);
if (credenciais.estado === "fora_do_formato") {
  console.log(`${agora()} worker da IA desligado: ${credenciais.nomes.join(", ")} fora do formato (confira em Integrações)`);
  process.exit(0);
}
const faltando = [...infraestrutura, ...(credenciais.estado === "aguardando_chave" ? credenciais.faltam : [])];
if (faltando.length > 0 || credenciais.estado !== "pronta") {
  console.log(`${agora()} worker da IA desligado: ${credenciais.estado === "aguardando_chave" ? "aguardando chave; " : ""}falta ${faltando.join(", ")}`);
  process.exit(0);
}

const DURACAO_MS = 50_000;
const INTERVALO_MS = 3_000;
const esperar = (ms: number) => new Promise((pronto) => setTimeout(pronto, ms));

try {
  const api = new ClienteDaIa(credenciais.chave);
  const doBanco = banco();
  const total: ResumoDaIa = { ...RESUMO_DA_IA_VAZIO };
  const fim = Date.now() + DURACAO_MS;
  while (Date.now() < fim) {
    const r = await rodada(doBanco, api, organizacao);
    for (const k of Object.keys(total) as (keyof ResumoDaIa)[]) total[k] += r[k];
    if (r.chave_recusada > 0) break;
    await esperar(INTERVALO_MS);
  }
  if (total.pedidos > 0) {
    console.log(`${agora()} IA: ${total.pedidos} pedidos, ${total.concluidos} concluídos, ${total.bloqueados} bloqueados pelo orçamento, `
      + `${total.recusados} recusados, ${total.falhas} falhas, ${total.chamadas} chamadas, ${emDolares(total.custo_nano, 4)} estimados`);
  }
  if (total.chave_recusada > 0) {
    console.error(`${agora()} worker da IA: a Anthropic recusou a chave (401); parado até o Dono conferir a chave em Integrações`);
    process.exit(1);
  }
  process.exit(0);
} catch (erro) {
  console.error(`${agora()} worker da IA falhou: ${mensagemSegura(erro)}`);
  process.exit(1);
}
