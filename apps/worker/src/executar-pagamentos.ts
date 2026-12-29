// Uso (no servidor, pela rotina agendada, quando o proprietário autorizar):
//   node apps/worker/src/executar-pagamentos.ts
// O pagamento pelo site pela Asaas (lote PAY-014a; ADR-025): registra o aviso na Asaas (uma vez, ou quando o ambiente
// muda), cria os links dos pagamentos pedidos, confere os avisos com a Asaas e desativa os links que não servem mais.
// PAY-015a: o Pix pela Asaas no caixa: confere a chave Pix da conta, cria os QR pedidos no caixa, confere o pagamento a
// cada rodada (sem depender do aviso) e exclui os QR cancelados e vencidos. Sem o aviso registrado, o caixa segue.
// PAY-015b: o cartão pela Asaas no caixa: cria os links no cartão pedidos no caixa, confere as cobranças de cartão a cada
// rodada (pelo paymentLink; sem depender do aviso) e desativa os links cancelados e vencidos. PAY-015c: a assinatura no
// cartão: cria os links recorrentes, acha a assinatura que o cliente criou, acompanha as cobranças e cancela na Asaas.
// Roda por uns 50 segundos, com uma rodada a cada 3 segundos, para o link sair logo depois de o cliente pedir. Lê o
// .env.local da pasta do worker (ORA_PASTA_AMBIENTE muda a pasta). Sem alguma chave, fica desligado: diz o que falta,
// sem erro. Log só com contagens: nada de link, valor, token ou chave.
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { ambienteDaChaveDaAsaas, INTEGRACOES_DA_MATRIZ } from "@ora5g/dominio/integracoes";

import { transporteHttp } from "./connect/transporte.ts";
import { mensagemSegura } from "./identidade.ts";
import { leitorOuAmbiente } from "./integracoes/leitor.ts";
import { ClienteAsaas, ENDERECOS_DA_ASAAS } from "./pagamentos/asaas.ts";
import { oQueFaltaParaOsPagamentos } from "./pagamentos/configuracao.ts";
import { rodadaDoCaixa, RESUMO_DO_CAIXA_VAZIO, situacaoDoPix, type ResumoDoCaixa } from "./pagamentos/caixa.ts";
import { rodadaDoCartao, RESUMO_DO_CARTAO_VAZIO, situacaoDoCartao, type ResumoDoCartao } from "./pagamentos/cartao.ts";
import { rodadaDasAssinaturas, RESUMO_DAS_ASSINATURAS_VAZIO, type ResumoDasAssinaturas } from "./pagamentos/assinaturas.ts";
import { ligarSeFaltar, rodada, RESUMO_VAZIO, type ResumoDosPagamentos } from "./pagamentos/processar.ts";
import { conferirAutorizacaoPix, conferirInstrucaoPix, conferirAvisoPix, processarAdesaoTeste } from "./pagamentos/pix-carteira.ts";
import { orcamentoPixConnect, rodadaCompletaPixConnect } from "./pagamentos/pix-connect.ts";
import { bancoPixMensalConnect, bancoDeAutorizacoes, bancoDeInstrucoes, bancoPixCarteira, bancoConferenciaPix, bancoDosPagamentos, clienteAdministrativo } from "./supabase.ts";

const exigir = createRequire(import.meta.url);
const { loadEnvConfig } = exigir("@next/env") as { loadEnvConfig: (pasta: string, dev: boolean, log: { info: () => void; error: () => void }) => unknown };

const pasta = process.env.ORA_PASTA_AMBIENTE ?? join(dirname(fileURLToPath(import.meta.url)), "..");
Object.assign(process.env, { NODE_ENV: "production" });
loadEnvConfig(pasta, false, { info: () => {}, error: () => {} });

const doAmbiente = (nome: string) => process.env[nome]?.trim() ?? "";
const agora = () => new Date().toISOString();
// INTEG-CENTRAL (ADR-026): as chaves da Asaas que o Dono colou na central vêm do cofre (lido com a chave secreta); sem
// elas, do ambiente, como antes. O cofre que não abre não para os pagamentos: o aviso vai ao log, sem segredo, e o
// worker segue com o ambiente.
const ler = await leitorOuAmbiente(doAmbiente, INTEGRACOES_DA_MATRIZ.find((i) => i.id === "pagamento_online")?.variaveis ?? [],
  (linha) => console.error(`${agora()} worker dos pagamentos: ${linha}`));

const faltando = oQueFaltaParaOsPagamentos(ler);
// O ambiente sai do começo da chave (14/12/2026); sem ambiente, a chave já está em "faltando" e o worker não liga.
const ambiente = ambienteDaChaveDaAsaas(ler("ASAAS_API_KEY"));
if (faltando.length > 0 || ambiente === null) {
  console.log(`${agora()} worker dos pagamentos desligado: falta ${faltando.join(", ")}`);
  process.exit(0);
}

const DURACAO_MS = 50_000;
const INTERVALO_MS = 3_000;
const esperar = (ms: number) => new Promise((pronto) => setTimeout(pronto, ms));

try {
  const site = ler("NEXT_PUBLIC_APP_URL").replace(/\/+$/, "");
  const cliente = clienteAdministrativo(ler("NEXT_PUBLIC_SUPABASE_URL"), ler("SUPABASE_SECRET_KEY"));
  const banco = bancoDosPagamentos(cliente);
  const asaas = new ClienteAsaas(transporteHttp(ENDERECOS_DA_ASAAS[ambiente], 20_000, "Asaas"), ler("ASAAS_API_KEY"));
  if(ambiente==="sandbox") {
    const autorizacoes = bancoDeAutorizacoes(cliente);
    banco.conferirAutorizacaoPix = aviso => conferirAutorizacaoPix(autorizacoes, asaas, aviso);
    const instrucoes = bancoDeInstrucoes(cliente);
    banco.conferirInstrucaoPix = aviso => conferirInstrucaoPix(instrucoes, asaas, aviso);
    const conferencia=bancoConferenciaPix(cliente);
    banco.conferirPixCarteira=id=>conferirAvisoPix(conferencia,asaas,id);
  }
  const ligado = await ligarSeFaltar(banco, asaas, { ambiente, urlDoAviso: `${site}/api/pagamentos/asaas`, email: ler("ASAAS_EMAIL_DOS_AVISOS"), autorizacoesPix: process.env.ORA_PIX_AUTOMATICO_TESTE==="1" });
  // Sem o aviso registrado, o pagamento pelo site espera (ele depende do aviso); o Pix do caixa segue (ele confere sozinho).
  const siteLigado = typeof ligado !== "object";
  if (!siteLigado) console.error(`${agora()} pagamentos: não deu para registrar o aviso na Asaas (${ligado.falha})`);
  if (ligado === "inscricao_pix_pendente") console.warn("Pagamentos: inscrição dos eventos de autorização e instrução Pix pendente de conferência.");
  if (ligado === "inscricao_instrucoes_pendente") console.warn("Pagamentos: faltam eventos de instrução Pix no webhook existente.");
  if (ligado === "ligado") console.log(`${agora()} pagamentos: aviso registrado na Asaas (${ambiente})`);
  // PAY-015a: a chave Pix da conta, uma vez por execução (o banco desliga o Pix no caixa sem ela). PAY-015b: a mesma resposta
  // diz se a Asaas está respondendo (o cartão no caixa, que não precisa da chave Pix).
  const respostaDaChave = await asaas.chavePixAtiva();
  const chavePix = await situacaoDoPix(banco, respostaDaChave);
  const cartaoPronto = await situacaoDoCartao(banco, respostaDaChave !== "falha");
  const total: ResumoDosPagamentos = { ...RESUMO_VAZIO };
  const doCaixa: ResumoDoCaixa = { ...RESUMO_DO_CAIXA_VAZIO };
  const doCartao: ResumoDoCartao = { ...RESUMO_DO_CARTAO_VAZIO };
  const dasAssinaturas: ResumoDasAssinaturas = { ...RESUMO_DAS_ASSINATURAS_VAZIO };
  if(siteLigado && ligado !== "inscricao_pix_pendente" && ambiente==="sandbox" && process.env.ORA_PIX_AUTOMATICO_TESTE==="1"){
    try { await processarAdesaoTeste(bancoPixCarteira(cliente, ambiente),asaas,ambiente); }
    catch { console.error("Pix Automático de teste indisponível. Confira a tentativa antes de repetir."); }
  }
  const fim = performance.now() + DURACAO_MS;
  let connectTentado=false;
  while (performance.now() < fim) {
    if (siteLigado) {
      const r = await rodada(banco, asaas, site);
      for (const k of Object.keys(total) as (keyof ResumoDosPagamentos)[]) total[k] += r[k];
    }
    if (chavePix) {
      const c = await rodadaDoCaixa(banco, asaas, chavePix);
      for (const k of Object.keys(doCaixa) as (keyof ResumoDoCaixa)[]) doCaixa[k] += c[k];
    }
    if (cartaoPronto) {
      const k = await rodadaDoCartao(banco, asaas);
      for (const campo of Object.keys(doCartao) as (keyof ResumoDoCartao)[]) doCartao[campo] += k[campo];
      const a = await rodadaDasAssinaturas(banco, asaas);
      for (const campo of Object.keys(dasAssinaturas) as (keyof ResumoDasAssinaturas)[]) dasAssinaturas[campo] += a[campo];
    }
    // Primeiro atende toda a rodada legada. Connect recebe uma única fatia do prazo restante,
    // com transporte e RPC próprios sob prazo absoluto; nunca espera junto ao outro caixa.
    if(!connectTentado&&ambiente==="sandbox"&&siteLigado&&process.env.ORA_CONNECT_PIX_AUTOMATICO_HOMOLOGADO==="1"){
      connectTentado=true;
      const limite=orcamentoPixConnect(fim);
      try {
        if(limite.temTempo()){
          const asaasConnect=new ClienteAsaas(pedido=>{
            const ms=limite.restante();
            if(ms<=0)return Promise.resolve({tipo:"falha",enviada:false,motivo:"prazo Connect esgotado"});
            return transporteHttp(ENDERECOS_DA_ASAAS[ambiente],ms,"Asaas",true)(pedido);
          },ler("ASAAS_API_KEY"));
          const cliConnect=clienteAdministrativo(ler("NEXT_PUBLIC_SUPABASE_URL"),ler("SUPABASE_SECRET_KEY"),limite.restante);
          const conta=await asaasConnect.contaDoPix();
          if(conta&&limite.temTempo()){
            const {data,error}=await cliConnect.rpc("connect_pix_mensal_conta_habilitada",{p_conta:conta,p_ambiente:ambiente});
            if(!error&&data===true&&limite.temTempo()){
              await rodadaCompletaPixConnect(bancoPixMensalConnect(cliConnect,conta,ambiente),asaasConnect,conta,ambiente,true,async()=>{
                if(!chavePix||!limite.temTempo())return false;
                const cfg=await bancoDosPagamentos(cliConnect).configuracao();
                return !!(cfg.ligado&&cfg.ambiente===ambiente&&cfg.webhook_id&&limite.temTempo()&&await asaasConnect.eventosPixInscritos(cfg.webhook_id,`${site}/api/pagamentos/asaas`));
              },limite.temTempo);
            }
          }
        }
      }catch{console.error("Pix mensal Connect: conferência indisponível; não repita a solicitação.");}
    }
    await esperar(Math.min(INTERVALO_MS,Math.max(0,fim-performance.now())));
  }
  if (Object.values(total).some((n) => n > 0)) {
    console.log(`${agora()} pagamentos: ${total.criados} links criados, ${total.achados} achados de novo, ${total.recusados} recusados, ${total.falhas} falhas, ${total.avisos} avisos, ${total.confirmados} confirmados, ${total.desativados} desativados`);
  }
  if (doCaixa.qr_criados + doCaixa.qr_falhas + doCaixa.qr_pagos + doCaixa.qr_excluidos > 0) {
    console.log(`${agora()} Pix do caixa: ${doCaixa.qr_criados} QR criados, ${doCaixa.qr_falhas} falhas, ${doCaixa.qr_pagos} pagos, ${doCaixa.qr_excluidos} excluídos`);
  }
  if (doCartao.links_criados + doCartao.links_falhas + doCartao.links_pagos + doCartao.links_desativados > 0) {
    console.log(`${agora()} cartão do caixa: ${doCartao.links_criados} links criados, ${doCartao.links_falhas} falhas, ${doCartao.links_pagos} pagos, ${doCartao.links_desativados} desativados`);
  }
  if (dasAssinaturas.links_criados + dasAssinaturas.falhas + dasAssinaturas.ativadas + dasAssinaturas.canceladas > 0) {
    console.log(`${agora()} assinaturas: ${dasAssinaturas.links_criados} links criados, ${dasAssinaturas.falhas} falhas, ${dasAssinaturas.ativadas} ativadas, ${dasAssinaturas.canceladas} canceladas`);
  }
  process.exit(siteLigado ? 0 : 1);
} catch (erro) {
  console.error(`${agora()} worker dos pagamentos falhou: ${mensagemSegura(erro)}`);
  process.exit(1);
}
