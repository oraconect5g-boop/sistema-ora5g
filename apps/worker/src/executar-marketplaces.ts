// Uso (no servidor, pela rotina agendada, com trava única: o refresh_token do Mercado Livre é de uso único, e duas
// rodadas ao mesmo tempo renovariam a mesma conta duas vezes):
//   node apps/worker/src/executar-marketplaces.ts
// Os marketplaces pela API (lote MKTPL-b, 03/12/2026; ORA-MKTPL-001, 002, 005 e 007; ADR-028): para cada canal ligado,
// a rodada de processar.ts (a fila dos avisos, os códigos, a renovação dos tokens, os pedidos e os anúncios). Lê o
// .env.local da pasta do worker (ORA_PASTA_AMBIENTE muda a pasta). Canal sem as variáveis diz "aguardando chave" e o que
// falta (só os nomes) e não chama nada; a Shopee diz "aguardando contrato" mesmo com as variáveis. Log só com contagens.
// Consulta primeiro o cofre da Central e depois o ambiente. Com --conferir, a fila permanece parada.
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { configuracaoDoMercadoLivre, configuracaoDoTikTokShop, DESCRICOES, segredoDoCanal } from "@ora5g/dominio/marketplaces";

import { mensagemSegura } from "./identidade.ts";
import { configurarFilasDaCentral } from "./integracoes/leitor.ts";
import { CANAIS, oQueFaltaParaOCanal, type AdaptadorDeMarketplace, type Canal } from "./marketplaces/adaptadores.ts";
import { chaveDaCifra, criarCifra } from "./marketplaces/cifra.ts";
import { transporteDoCanal } from "./marketplaces/http.ts";
import { criarAdaptadorDoMercadoLivre, ENDERECOS_DO_MERCADO_LIVRE } from "./marketplaces/mercado-livre/adaptador.ts";
import { rodadaDoCanal } from "./marketplaces/processar.ts";
import { criarAdaptadorDaShopee } from "./marketplaces/shopee/adaptador.ts";
import { criarAdaptadorDoTikTokShop, ENDERECOS_DO_TIKTOK_SHOP } from "./marketplaces/tiktok-shop/adaptador.ts";
import { bancoDosMarketplaces, clienteAdministrativo } from "./supabase.ts";

const exigir = createRequire(import.meta.url);
const { loadEnvConfig } = exigir("@next/env") as { loadEnvConfig: (pasta: string, dev: boolean, log: { info: () => void; error: () => void }) => unknown };

const pasta = process.env.ORA_PASTA_AMBIENTE ?? join(dirname(fileURLToPath(import.meta.url)), "..");
Object.assign(process.env, { NODE_ENV: "production" });
loadEnvConfig(pasta, false, { info: () => {}, error: () => {} });

const ambiente = (nome: string) => process.env[nome]?.trim() ?? "";
const filas = await configurarFilasDaCentral(ambiente, Object.fromEntries(CANAIS.map(canal => [canal, DESCRICOES[canal].variaveis])), process.argv.slice(2));
if (!filas) process.exit(1);
const { ler } = filas;
const agora = new Date().toISOString();
const VARIAVEL = /^[A-Z][A-Z0-9_]+$/;

const ligados: Canal[] = [];
for (const canal of CANAIS) {
  const falta = oQueFaltaParaOCanal(canal, ler);
  const variaveis = falta.filter((n) => VARIAVEL.test(n));
  const contrato = falta.filter((n) => !VARIAVEL.test(n));
  const semContrato = contrato.length > 0 ? `aguardando contrato (${contrato.join("; ")})` : "";
  if (variaveis.length > 0) console.log(`${agora} ${canal}: aguardando chave (falta: ${variaveis.join(", ")})${semContrato ? `; ${semContrato}` : ""}`);
  else if (semContrato) console.log(`${agora} ${canal}: ${semContrato}`);
  else if (filas.podeProcessar(canal)) ligados.push(canal);
  else console.log(`${agora} ${canal}: configuração conferida, fila parada.`);
}
if (ligados.length === 0) process.exit(0);

function adaptadorDo(canal: Canal): AdaptadorDeMarketplace | null {
  if (canal === "mercado_livre") {
    const config = configuracaoDoMercadoLivre(ler);
    return config ? criarAdaptadorDoMercadoLivre(config, transporteDoCanal(ENDERECOS_DO_MERCADO_LIVRE, 20_000, "mercado_livre")) : null;
  }
  if (canal === "tiktok_shop") {
    const config = configuracaoDoTikTokShop(ler);
    return config ? criarAdaptadorDoTikTokShop(config, transporteDoCanal(ENDERECOS_DO_TIKTOK_SHOP, 20_000, "tiktok_shop")) : null;
  }
  return criarAdaptadorDaShopee();
}

const banco = bancoDosMarketplaces(clienteAdministrativo(ler("NEXT_PUBLIC_SUPABASE_URL"), ler("SUPABASE_SECRET_KEY")));
const cifra = criarCifra(chaveDaCifra(ler("APP_ENCRYPTION_KEY")) as Buffer);
for (const canal of ligados) {
  const adaptador = adaptadorDo(canal);
  const segredo = segredoDoCanal(canal, ler);
  if (!adaptador || !segredo) continue;
  try {
    const resumo = await rodadaDoCanal({ adaptador, banco, cifra, segredoDoCanal: segredo });
    console.log(`${agora} ${canal}: ${JSON.stringify(resumo)}`);
    if (resumo.consultas.falharam > 0) {
      console.error(`${agora} ${canal}: consulta incompleta; checkpoint preservado. ${resumo.consultas.fora_da_janela > 0 ? "Há lacuna fora da janela; requer conferência manual." : "Conferir pendências antes de considerar a sincronização completa."}`);
      if (resumo.consultas.sem_ancora > 0) console.error(`${agora} ${canal}: primeira consulta sem âncora comprovada; requer conferência manual.`);
      process.exitCode = 1;
    }
  } catch (erro) {
    console.error(`${agora} ${canal}: a rodada parou (${mensagemSegura(erro)})`);
    process.exitCode = 1;
  }
}
