// Uso (no servidor, pela rotina agendada, quando o proprietário autorizar; NÃO está agendado):
//   node apps/worker/src/executar-devolucoes.ts
// A devolução pelo site (ORA-ONLINE-005; ADR-032): o estorno pela Asaas da desistência que o gerente aprovou. Consulta a
// cobrança antes de pedir o estorno (o que já voltou não sai de novo), marca "enviando", pede e confere depois (só a consulta
// confirma); sem resposta, o estorno fica incerto, vai para a conciliação e só o Dono pede de novo. O estorno pela PicPay é
// do worker da PicPay (executar-picpay.ts). Roda por uns 50 segundos, uma rodada a cada 5. As chaves são as do pagamento
// pelo site: o cofre da central (ADR-026) e, sem ele, o .env.local da pasta do worker (ORA_PASTA_AMBIENTE muda a pasta).
// Sem alguma, diz "aguardando chave" com os nomes e termina sem erro, sem chamar nada. Log só com contagens: nada de
// cobrança, valor, cliente ou chave.
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { transporteHttp } from "./connect/transporte.ts";
import { bancoDaDevolucao } from "./devolucao/banco.ts";
import { lerCredenciaisDaDevolucao, VARIAVEIS_DA_DEVOLUCAO } from "./devolucao/credenciais.ts";
import { rodada, RESUMO_DA_DEVOLUCAO_VAZIO, type ResumoDaDevolucao } from "./devolucao/processar.ts";
import { mensagemSegura } from "./identidade.ts";
import { leitorOuAmbiente } from "./integracoes/leitor.ts";
import { ClienteAsaas, ENDERECOS_DA_ASAAS } from "./pagamentos/asaas.ts";
import { clienteAdministrativo } from "./supabase.ts";

const exigir = createRequire(import.meta.url);
const { loadEnvConfig } = exigir("@next/env") as { loadEnvConfig: (pasta: string, dev: boolean, log: { info: () => void; error: () => void }) => unknown };

const pasta = process.env.ORA_PASTA_AMBIENTE ?? join(dirname(fileURLToPath(import.meta.url)), "..");
Object.assign(process.env, { NODE_ENV: "production" });
loadEnvConfig(pasta, false, { info: () => {}, error: () => {} });

const doAmbiente = (nome: string) => process.env[nome]?.trim() ?? "";
const agora = () => new Date().toISOString();
const ler = await leitorOuAmbiente(doAmbiente, VARIAVEIS_DA_DEVOLUCAO, (linha) => console.error(`${agora()} devolução pelo site: ${linha}`));

const credenciais = lerCredenciaisDaDevolucao(ler);
if (credenciais.estado !== "pronta") {
  console.log(`${agora()} devolução pelo site: aguardando chave (${credenciais.faltam.join(", ")})`);
  process.exit(0);
}
const doServidor = [
  !ler("NEXT_PUBLIC_SUPABASE_URL").startsWith("https://") && "NEXT_PUBLIC_SUPABASE_URL",
  !ler("SUPABASE_SECRET_KEY") && "SUPABASE_SECRET_KEY",
].filter((x): x is string => typeof x === "string");
if (doServidor.length > 0) {
  console.log(`${agora()} devolução pelo site: worker desligado, falta ${doServidor.join(", ")}`);
  process.exit(0);
}

const DURACAO_MS = 50_000;
const INTERVALO_MS = 5_000;
const esperar = (ms: number) => new Promise((pronto) => setTimeout(pronto, ms));

try {
  const banco = bancoDaDevolucao(clienteAdministrativo(ler("NEXT_PUBLIC_SUPABASE_URL"), ler("SUPABASE_SECRET_KEY")));
  const asaas = new ClienteAsaas(transporteHttp(ENDERECOS_DA_ASAAS[credenciais.ambiente], 20_000, "Asaas"), credenciais.chave);
  const total: ResumoDaDevolucao = { ...RESUMO_DA_DEVOLUCAO_VAZIO };
  const fim = Date.now() + DURACAO_MS;
  while (Date.now() < fim) {
    const r = await rodada(banco, asaas);
    for (const k of Object.keys(total) as (keyof ResumoDaDevolucao)[]) total[k] += r[k];
    await esperar(INTERVALO_MS);
  }
  if (Object.values(total).some((n) => n > 0)) {
    console.log(`${agora()} devolução pelo site: ${total.enviados} estornos enviados, ${total.em_andamento} em andamento, ${total.recusados} recusados, `
      + `${total.falhas} falhas, ${total.incertos} incertos, ${total.conferidos} conferidos, ${total.estornados} estornados, ${total.divergencias} sem o estorno na Asaas`);
  }
  process.exit(0);
} catch (erro) {
  console.error(`${agora()} worker da devolução pelo site falhou: ${mensagemSegura(erro)}`);
  process.exit(1);
}
