// Uso (no servidor, pela rotina agendada, quando o proprietário autorizar):
//   node apps/worker/src/executar-medicao.ts
// A medição dos anúncios (lote INTEG-MG; ADR-027): manda à API de conversões da Meta e ao Google Analytics 4 os eventos do
// site de quem consentiu (o banco guarda a decisão e a fila; nada sai sem ela). Cada destino só liga com as variáveis
// dele (packages/dominio/src/integracoes/*/descricao.ts); sem elas, diz "aguardando chave" com os nomes do que falta e não
// chama nada. Roda até a fila do destino esvaziar (no máximo 10 rodadas de 100). Lê o .env.local da pasta do worker
// (ORA_PASTA_AMBIENTE muda a pasta). Log só com contagens: nada de token, endereço de internet, navegador ou valor.
// Consulta primeiro o cofre da Central e depois o ambiente. Com --conferir, a fila permanece parada.
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { configuracao as configuracaoDoGa4, descricao as descricaoDoGa4 } from "@ora5g/dominio/integracoes/google-ga4/descricao";
import { configuracao as configuracaoDaMeta, descricao as descricaoDaMeta } from "@ora5g/dominio/integracoes/meta-conversoes/descricao";

import { transporteHttp } from "./connect/transporte.ts";
import { ENDERECO_DO_GA4, enviarAoGa4 } from "./google/ga4.ts";
import { mensagemSegura } from "./identidade.ts";
import { configurarFilasDaCentral } from "./integracoes/leitor.ts";
import type { DestinoDaMedicao } from "./medicao/fila.ts";
import { rodadaDaMedicao, RESUMO_DA_MEDICAO_VAZIO, type EnvioDoDestino, type ResumoDaMedicao } from "./medicao/processar.ts";
import { ENDERECO_DA_META, enviarAMeta } from "./meta/conversoes.ts";
import { bancoDaMedicao, clienteAdministrativo } from "./supabase.ts";

const exigir = createRequire(import.meta.url);
const { loadEnvConfig } = exigir("@next/env") as { loadEnvConfig: (pasta: string, dev: boolean, log: { info: () => void; error: () => void }) => unknown };

const pasta = process.env.ORA_PASTA_AMBIENTE ?? join(dirname(fileURLToPath(import.meta.url)), "..");
Object.assign(process.env, { NODE_ENV: "production" });
loadEnvConfig(pasta, false, { info: () => {}, error: () => {} });

const ambiente = (nome: string) => process.env[nome]?.trim() ?? "";
const filas = await configurarFilasDaCentral(ambiente, {
  google: descricaoDoGa4.variaveis,
  meta: [...descricaoDaMeta.variaveis, "META_TEST_EVENT_CODE"],
}, process.argv.slice(2));
if (!filas) process.exit(1);
const { ler } = filas;
const agora = () => new Date().toISOString();

const destinos: { destino: DestinoDaMedicao; nome: string; enviar: EnvioDoDestino }[] = [];
const meta = configuracaoDaMeta(ler);
if (meta.ligada && filas.podeProcessar("meta")) {
  destinos.push({ destino: "meta", nome: "Meta", enviar: (eventos) => enviarAMeta(transporteHttp(ENDERECO_DA_META, 20_000, "Meta"), meta, eventos) });
} else if (meta.ligada) {
  console.log(`${agora()} Meta: configuração conferida, fila parada.`);
} else {
  console.log(`${agora()} medição da Meta desligada: aguardando chave (${meta.faltando.join(", ")})`);
}
const ga4 = configuracaoDoGa4(ler);
if (ga4.ligada && filas.podeProcessar("google")) {
  destinos.push({ destino: "google", nome: "Google Analytics", enviar: (eventos) => enviarAoGa4(transporteHttp(ENDERECO_DO_GA4, 20_000, "Google"), ga4, eventos) });
} else if (ga4.ligada) {
  console.log(`${agora()} Google Analytics: configuração conferida, fila parada.`);
} else {
  console.log(`${agora()} medição do Google Analytics desligada: aguardando chave (${ga4.faltando.join(", ")})`);
}
const faltaOBanco = ["NEXT_PUBLIC_SUPABASE_URL", "SUPABASE_SECRET_KEY"].filter((nome) => !ler(nome));
if (destinos.length === 0 || faltaOBanco.length > 0) {
  if (destinos.length > 0) console.log(`${agora()} medição desligada: falta ${faltaOBanco.join(", ")}`);
  process.exit(0);
}

try {
  const banco = bancoDaMedicao(clienteAdministrativo(ler("NEXT_PUBLIC_SUPABASE_URL") ?? "", ler("SUPABASE_SECRET_KEY") ?? ""));
  for (const { destino, nome, enviar } of destinos) {
    const total: ResumoDaMedicao = { ...RESUMO_DA_MEDICAO_VAZIO };
    for (let rodada = 0; rodada < 10; rodada += 1) {
      const r = await rodadaDaMedicao(banco, destino, enviar, 100);
      for (const k of Object.keys(total) as (keyof ResumoDaMedicao)[]) total[k] += r[k];
      if (r.lidos < 100) break;
    }
    console.log(`${agora()} medição (${nome}): ${total.lidos} lidos, ${total.enviados} enviados, ${total.recusados} recusados, ${total.falhas} com falha`
      + `${total.semConsentimento ? `, ${total.semConsentimento} sem consentimento` : ""}${total.foraDoFormato ? `, ${total.foraDoFormato} fora do formato` : ""}`);
  }
} catch (erro) {
  console.error(`${agora()} medição: falhou (${mensagemSegura(erro)})`);
  process.exitCode = 1;
}
