// Uso (no servidor, pela rotina agendada, quando o proprietário autorizar):
//   node apps/worker/src/executar-picpay.ts
// A PicPay, cobrança online (03/12/2026): o Pix do pedido do site pela API de e-commerce da PicPay, ao lado da Asaas e sem
// misturar as duas. Liga a PicPay no banco (as credenciais valem e a impressão do token do aviso), cria as cobranças
// pedidas, confere (o aviso nunca confirma), cancela as dos pedidos que não valem mais e faz os estornos que o Dono pediu.
// Roda por uns 50 segundos, uma rodada a cada 3 segundos. Lê o .env.local da pasta do worker (ORA_PASTA_AMBIENTE muda a
// pasta). Sem alguma variável da PicPay, diz "aguardando chave" com os nomes e termina sem erro, sem chamar nada. Log só
// com contagens: nada de cobrança, valor, QR, token ou chave.
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { transporteHttp } from "./connect/transporte.ts";
import { mensagemSegura } from "./identidade.ts";
import { ClientePicPay, ENDERECOS_DA_PICPAY } from "./pagamentos/picpay/cliente.ts";
import { lerConfiguracaoDaPicPay } from "./pagamentos/picpay/configuracao.ts";
import { ligar, rodada, RESUMO_DA_PICPAY_VAZIO, type ResumoDaPicPay } from "./pagamentos/picpay/processar.ts";
import { bancoDaPicPay, clienteAdministrativo } from "./supabase.ts";

const exigir = createRequire(import.meta.url);
const { loadEnvConfig } = exigir("@next/env") as { loadEnvConfig: (pasta: string, dev: boolean, log: { info: () => void; error: () => void }) => unknown };

const pasta = process.env.ORA_PASTA_AMBIENTE ?? join(dirname(fileURLToPath(import.meta.url)), "..");
Object.assign(process.env, { NODE_ENV: "production" });
loadEnvConfig(pasta, false, { info: () => {}, error: () => {} });

const ler = (nome: string) => process.env[nome]?.trim() ?? "";
const agora = () => new Date().toISOString();

const leitura = lerConfiguracaoDaPicPay(ler);
if (leitura.estado !== "pronta") {
  console.log(`${agora()} PicPay: aguardando chave (${leitura.faltam.join(", ")})`);
  process.exit(0);
}
const doServidor = [
  !ler("NEXT_PUBLIC_SUPABASE_URL").startsWith("https://") && "NEXT_PUBLIC_SUPABASE_URL",
  !ler("SUPABASE_SECRET_KEY") && "SUPABASE_SECRET_KEY",
].filter((x): x is string => typeof x === "string");
if (doServidor.length > 0) {
  console.log(`${agora()} PicPay: worker desligado, falta ${doServidor.join(", ")}`);
  process.exit(0);
}

const DURACAO_MS = 50_000;
const INTERVALO_MS = 3_000;
const esperar = (ms: number) => new Promise((pronto) => setTimeout(pronto, ms));

try {
  const { ambiente, clientId, clientSecret, tokenDoAviso } = leitura.configuracao;
  const banco = bancoDaPicPay(clienteAdministrativo(ler("NEXT_PUBLIC_SUPABASE_URL"), ler("SUPABASE_SECRET_KEY")));
  const enderecos = ENDERECOS_DA_PICPAY[ambiente];
  const picpay = new ClientePicPay(transporteHttp(enderecos.token, 20_000, "PicPay"), transporteHttp(enderecos.api, 20_000, "PicPay"), { clientId, clientSecret });
  const ligada = await ligar(banco, picpay, { ambiente, tokenDoAviso });
  if (ligada !== "ligada") {
    console.error(`${agora()} PicPay: desligada, ${ligada.falha}`);
    process.exit(1);
  }
  const total: ResumoDaPicPay = { ...RESUMO_DA_PICPAY_VAZIO };
  const fim = Date.now() + DURACAO_MS;
  while (Date.now() < fim) {
    const r = await rodada(banco, picpay);
    for (const k of Object.keys(total) as (keyof ResumoDaPicPay)[]) total[k] += r[k];
    await esperar(INTERVALO_MS);
  }
  if (Object.values(total).some((n) => n > 0)) {
    console.log(`${agora()} PicPay: ${total.criadas} cobranças criadas, ${total.achadas} achadas de novo, ${total.recusadas} recusadas, ${total.falhas} falhas, `
      + `${total.conferidas} conferidas, ${total.confirmadas} confirmadas, ${total.canceladas} canceladas, ${total.estornos_enviados} estornos enviados, `
      + `${total.estornadas} estornadas, ${total.incertos} incertos, ${total.divergencias} divergências`);
  }
  process.exit(0);
} catch (erro) {
  console.error(`${agora()} worker da PicPay falhou: ${mensagemSegura(erro)}`);
  process.exit(1);
}
