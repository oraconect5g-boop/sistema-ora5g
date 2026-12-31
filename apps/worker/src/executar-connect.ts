// Uso (no servidor, pela rotina agendada):
//   --somente-reconsulta consulta a fila vencida e GRAVA o retorno no banco, sem criar operações.
//   Só usar no executável atualizado. Versões antigas ignoram opções desconhecidas e enviam a fila.
//   node apps/worker/src/executar-connect.ts            → envia as operações registradas e consulta as pendentes
//   node apps/worker/src/executar-connect.ts --listas   → atualiza planos, DDDs, operadoras e cidades (CONNECT_UFS); com os
//        planos em dia, o caixa vende cada plano (recarga e ativação) pelo valor de face (CONNECT-f)
//   node apps/worker/src/executar-connect.ts --estoque  → lê o estoque de chips da Nogle (os PDVs, a MVNO e cada PDV), SÓ
//        LEITURA (CONNECT-d; o sim do proprietário de 24/11); pede o GET com corpo (NOGLE_GET_COM_CORPO=documentado); os
//        chips físicos do PDV de cada loja ligada entram no estoque dela pelo ICCID (CONNECT-f; o sim de 25/11)
//   node apps/worker/src/executar-connect.ts --transferencias → envia os pedidos de transferência de chips do dono, UMA vez
//        cada, e confirma pelo estoque do PDV (CONNECT-e); só com NOGLE_TRANSFERENCIAS=habilitada; depois, lê o estoque de novo
//   node apps/worker/src/executar-connect.ts --acoes    → as funções que mudam algo na Nogle, pedidas pelo dono e pelos gerentes
//        (CONNECT-j; a D-061): cada uma sai UMA vez; só com NOGLE_ACOES=habilitada
//   node apps/worker/src/executar-connect.ts --consultas → as consultas que só leem, pedidas na tela (a linha, o chip e a
//        carteira; CONNECT-g, a D-056), durante uns 50 segundos: a rotina roda a cada minuto, com a trava própria; pede o
//        GET com corpo (NOGLE_GET_COM_CORPO=documentado)
//   node apps/worker/src/executar-connect.ts --conciliar [--de AAAA-MM-DD --ate AAAA-MM-DD]
//        → concilia a produção com os relatórios oficiais de ativações e recargas (CONNECT-c; ORA-CONNECT-009); sem o
//          período, os 7 dias até ontem, no horário de Brasília. Pede o GET com corpo (NOGLE_GET_COM_CORPO=documentado)
// Lê o .env.local da pasta do worker (ORA_PASTA_AMBIENTE muda a pasta). Sem credencial ou sem
// operação habilitada, fica desligado e diz isso, sem erro. Log só com contagens (ADR-005).
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { INTEGRACOES_DA_MATRIZ, TIPOS_DA_CHAVE_DA_NOGLE } from "@ora5g/dominio/integracoes";
import { ehTipoOperacao, type TipoOperacao } from "@ora5g/dominio/nogle";

import { ClienteNogle, ehTipoDeChave } from "./connect/cliente-nogle.ts";
import {
  conciliarRelatorios, consultarPendentes, enviarAcoes, enviarPendentes, enviarTransferencias, lerEstoqueDeChips, mensagemSegura, responderConsultas,
  sincronizarReferencias,
} from "./connect/processar.ts";
import { transporteHttp } from "./connect/transporte.ts";
import { leitorDoWorker, leitorOuAmbiente } from "./integracoes/leitor.ts";
import { bancoConnect, clienteAdministrativo } from "./supabase.ts";

import { contabilizarReconsulta, reservarReconsultaRestrita, leitorRestritoRecargas, modoConnect, reconsultarRecargasReservadas, requisitosReconsultaRecargas } from "./connect/modo.ts";

const modo = modoConnect(process.argv.slice(2));
if (modo === null) {
  console.error("Opções inválidas para a Ora Connect. Nenhuma fila processada.");
  process.exit(2);
}
const exigir = createRequire(import.meta.url);
const { loadEnvConfig } = exigir("@next/env") as { loadEnvConfig: (pasta: string, dev: boolean, log: { info: () => void; error: () => void }) => unknown };

const pasta = process.env.ORA_PASTA_AMBIENTE ?? join(dirname(fileURLToPath(import.meta.url)), "..");
Object.assign(process.env, { NODE_ENV: "production" });
loadEnvConfig(pasta, false, { info: () => {}, error: () => {} });

const doAmbiente = (nome: string) => process.env[nome]?.trim() ?? "";
// INTEG-CENTRAL (ADR-026): as chaves da Nogle que o Dono colou na central vêm do cofre (lido com a chave secreta); sem
// elas, do ambiente, como antes. Os controles (NOGLE_OPERACOES_HABILITADAS e os outros) ficam só no ambiente. O cofre
// que não abre não para a Ora Connect: o aviso vai ao log, sem segredo, e o worker segue com o ambiente.
const agora = new Date().toISOString();
const recargas = modo === "--reconsultar-recargas";
const nomes = INTEGRACOES_DA_MATRIZ.find((i) => i.id === "nogle")?.variaveis ?? [];
let ler;
if (recargas) {
  try {
    ler = leitorRestritoRecargas(await leitorDoWorker(doAmbiente, nomes));
  } catch {
    console.error(`${agora} reconsulta restrita: configuração do cofre não comprovada. Nenhuma reserva ou chamada à Nogle.`);
    process.exit(2);
  }
} else {
  ler = await leitorOuAmbiente(doAmbiente, nomes,
    (linha) => console.error(`${new Date().toISOString()} worker da Ora Connect: ${linha}`));
}
const listas = modo === "--listas";
const conciliar = modo === "--conciliar";
const estoque = modo === "--estoque";
const transferencias = modo === "--transferencias";
const consultas = modo === "--consultas";
const acoes = modo === "--acoes";
const argumento = (nome: string) => { const i = process.argv.indexOf(nome); return i > 0 ? process.argv[i + 1] ?? "" : ""; };
/** O dia em Brasília, deslocado em dias (AAAA-MM-DD). */
const diaEmBrasilia = (dias: number) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date(Date.now() + dias * 86_400_000));
const tipos = ler("NOGLE_OPERACOES_HABILITADAS").split(",").map((t) => t.trim()).filter(ehTipoOperacao) as TipoOperacao[];
const tipoDaChave = ler("NOGLE_AUTH_KEY_TYPE");
// 15/12/2026: o tipo preenchido fora da lista aparece como tal no log (sem o valor, que pode ser uma chave colada no campo
// errado), e não como "falta"; a chave secundária só é pedida para franquia ou pdv (com marca ela não é usada).
const tipoForaDaLista = tipoDaChave !== "" && !ehTipoDeChave(tipoDaChave);
const faltando = [
  !ler("NEXT_PUBLIC_SUPABASE_URL") && "NEXT_PUBLIC_SUPABASE_URL",
  !ler("SUPABASE_SECRET_KEY") && "SUPABASE_SECRET_KEY",
  !/^[0-9a-f-]{36}$/.test(ler("ORA_ORGANIZACAO_ID")) && "ORA_ORGANIZACAO_ID",
  !ler("NOGLE_API_BASE_URL") && "NOGLE_API_BASE_URL",
  tipoDaChave === "" && "NOGLE_AUTH_KEY_TYPE",
  !ler("NOGLE_ACCESS_KEY") && "NOGLE_ACCESS_KEY",
  ehTipoDeChave(tipoDaChave) && tipoDaChave !== "marca" && !ler("NOGLE_SECONDARY_KEY") && "NOGLE_SECONDARY_KEY",
  ...(recargas ? requisitosReconsultaRecargas(tipos, ler("NOGLE_GET_COM_CORPO"), ler("NOGLE_CONSULTA_PAGAMENTO")) : []),
  !listas && !conciliar && !estoque && !transferencias && !consultas && !acoes && tipos.length === 0 && "NOGLE_OPERACOES_HABILITADAS",
].filter(Boolean);

if (acoes && ler("NOGLE_ACOES") !== "habilitada") {
  console.log(`${agora} ações na Nogle desligadas (NOGLE_ACOES)`);
  process.exit(0);
}
if (transferencias && ler("NOGLE_TRANSFERENCIAS") !== "habilitada") {
  console.log(`${agora} transferências de chips desligadas (NOGLE_TRANSFERENCIAS)`);
  process.exit(0);
}
if (faltando.length > 0 || tipoForaDaLista) {
  const motivos = [
    faltando.length > 0 && `falta ${faltando.join(", ")}`,
    tipoForaDaLista && `NOGLE_AUTH_KEY_TYPE fora da lista (${TIPOS_DA_CHAVE_DA_NOGLE.join(", ")})`,
  ].filter(Boolean);
  console.log(`${agora} worker da Ora Connect desligado: ${motivos.join("; ")}`);
  process.exit(recargas || modo === "--somente-reconsulta" ? 2 : 0);
}
if (!ler("NEXT_PUBLIC_SUPABASE_URL").startsWith("https://")) {
  console.error(`${agora} worker da Ora Connect: endereço do Supabase inválido`);
  process.exit(2);
}

let medicao: ReturnType<typeof contabilizarReconsulta> | null = null;
try {
  const cliente=clienteAdministrativo(ler("NEXT_PUBLIC_SUPABASE_URL"), ler("SUPABASE_SECRET_KEY"));
  const banco = bancoConnect(cliente, ler("ORA_ORGANIZACAO_ID"));
  const transporte = transporteHttp(ler("NOGLE_API_BASE_URL"), 20_000, "Nogle", recargas);
  medicao = recargas ? contabilizarReconsulta(transporte) : null;
  const nogle = new ClienteNogle(
    { tipo: tipoDaChave as "franquia" | "marca" | "pdv", chaveAcesso: ler("NOGLE_ACCESS_KEY"), chaveSecundaria: ler("NOGLE_SECONDARY_KEY") || undefined },
    medicao?.chamar ?? transporte,
    // GET com corpo: a Nogle confirmou em 10/11/2026 (o próprio /pdv/estoque e o /consultaPagamento
    // levam o corpo). Liga com "documentado" no ambiente do worker.
    { getComCorpo: ler("NOGLE_GET_COM_CORPO") === "documentado", renovarEm401: !recargas },
  );
  if (acoes) {
    // As ações que mudam algo na Nogle (CONNECT-j): cada uma sai uma vez; o log só quando algo aconteceu.
    const r = await enviarAcoes(banco, nogle);
    if (r.feitas + r.recusadas + r.desconhecidas + r.devolvidas > 0) {
      console.log(`${agora} ações na Nogle: ${r.feitas} feitas, ${r.recusadas} recusadas, ${r.desconhecidas} desconhecidas, ${r.devolvidas} de volta à fila`);
    }
    process.exit(r.desconhecidas + r.devolvidas > 0 ? 1 : 0);
  }
  if (consultas) {
    // As consultas que só leem (CONNECT-g): vence o que parou, apaga a resposta de mais de 24 horas e responde a fila.
    const limpeza = await banco.limparConsultas();
    const r = await responderConsultas(banco, nogle);
    if (r.respondidas + r.nao_encontradas + r.falhas + limpeza.vencidas + limpeza.apagadas > 0) {
      console.log(`${agora} consultas da Nogle: ${r.respondidas} respondidas, ${r.nao_encontradas} não encontradas, ${r.falhas} falhas; `
        + `${limpeza.vencidas} vencidas, ${limpeza.apagadas} respostas apagadas (24 h)`);
    }
    process.exit(0);
  }
  if (listas) {
    const r = await sincronizarReferencias(banco, nogle, ler("CONNECT_UFS").split(",").map((u) => u.trim().toUpperCase()).filter(Boolean));
    const c = r.caixa;
    console.log(`${agora} listas da Nogle: ${r.listas} atualizadas, ${r.itens} itens, ${r.falhas} falhas` +
      (c ? `; no caixa: ${c.criadas} serviços novos, ${c.precos} preços novos, ${c.desativadas} desativados` : ""));
    process.exit(r.falhas > 0 ? 1 : 0);
  }
  if (conciliar) {
    const de = argumento("--de") || diaEmBrasilia(-7);
    const ate = argumento("--ate") || diaEmBrasilia(-1);
    const r = await conciliarRelatorios(banco, nogle, de, ate);
    const falhas = r.detalhes.filter((d) => d.falha).map((d) => `; ${d.relatorio}: ${d.falha}`).join("");
    console.log(`${agora} conciliação com a Nogle de ${de} a ${ate}: ${r.conciliadas} relatórios, ${r.linhas} linhas, ${r.falhas} falhas${falhas}`);
    process.exit(r.falhas > 0 ? 1 : 0);
  }
  if (transferencias) {
    const t = await enviarTransferencias(banco, nogle);
    if (t.enviadas + t.devolvidas + t.recusadas === 0) process.exit(0);
    console.log(`${agora} transferências de chips: ${t.enviadas} enviadas (${t.confirmadas} confirmadas, ${t.parciais} parciais, ${t.desconhecidas} desconhecidas), ${t.recusadas} recusadas, ${t.devolvidas} de volta à fila`);
    // Depois de enviar, o estoque lido de novo: a tela mostra os chips no PDV novo.
    if (t.enviadas > 0) {
      const e = await lerEstoqueDeChips(banco, nogle);
      console.log(e.gravada
        ? `${agora} estoque de chips relido: leitura nº ${e.leitura.numero}, ${e.leitura.falhas} falhas, ${e.noEstoque.entraram} chips entraram no estoque das lojas`
        : `${agora} estoque de chips: nada gravado (${e.motivo})`);
    }
    process.exit(t.desconhecidas + t.devolvidas > 0 ? 1 : 0);
  }
  if (estoque) {
    const r = await lerEstoqueDeChips(banco, nogle);
    if (!r.gravada) {
      console.log(`${agora} estoque de chips da Nogle: nada gravado (${r.motivo})`);
      process.exit(1);
    }
    const l = r.leitura;
    const n = r.noEstoque;
    console.log(`${agora} estoque de chips da Nogle: leitura nº ${l.numero}, ${l.pdvs} PDVs (${l.pdvs_lidos} lidos), ${l.chips} chips, ${l.falhas} falhas, ${r.ignorados} fora da forma; ` +
      `no estoque das lojas: ${n.entraram} chips entraram, ${n.fora_da_forma} com o ICCID fora da forma, ${n.divergentes} divergências`);
    process.exit(l.falhas > 0 ? 1 : 0);
  }
  if (recargas) {
    // Prévia sem PII e reserva atômica dos pares exatos, sem a RPC da fila normal.
    const quantidade=Number(process.argv[3]), lote=process.argv[4]!;
    const organizacao=ler("ORA_ORGANIZACAO_ID");
    const {data,error}=await cliente.from("connect_operacoes")
      .select("id,uuid_externo,tipo,situacao,organizacao_id,proxima_consulta_em")
      .eq("organizacao_id",organizacao).eq("tipo","recarga").eq("situacao","aguardando_operadora")
      .lte("proxima_consulta_em",new Date().toISOString()).order("proxima_consulta_em").order("id").limit(quantidade);
    if(error||!data) throw new Error("Fila de recargas indisponível. Nenhuma reserva.");
    const operacoes=await reservarReconsultaRestrita(data,organizacao,quantidade,lote,async(ids,uuids)=>{
      const r=await cliente.rpc("connect_worker_reservar_recargas_exatas",
        {p_organizacao:organizacao,p_ids:ids,p_uuids:uuids});
      if(r.error||!Array.isArray(r.data)) throw new Error("Reserva restrita recusada ou indisponível.");
      return r.data;
    });
    const r=await reconsultarRecargasReservadas(banco,nogle,operacoes,quantidade,lote);
    console.log("Reconsulta de recargas", { solicitadas: quantidade, ...r, ...medicao?.contadores });
    process.exit(r.confirmadas!==quantidade||r.falhas+r.bloqueadas>0?1:0);
  }
  if (modo === "--somente-reconsulta") {
    const r = await consultarPendentes(banco, nogle, tipos, 10, { consultaPagamento: ler("NOGLE_CONSULTA_PAGAMENTO") === "habilitada" });
    console.log(`${agora} reconsulta sem envio: ${r.consultadas} consultadas, ${r.confirmadas} confirmadas, ${r.bloqueadas} bloqueadas, ${r.falhas} falhas`);
    process.exit(r.falhas + r.bloqueadas > 0 ? 1 : 0);
  }
  const envio = await enviarPendentes(banco, nogle, tipos);
  // Consulta pelo uuid (GET /consultaPagamento): só depois de ver a primeira resposta real com uuid.
  const consulta = await consultarPendentes(banco, nogle, tipos, 10, { consultaPagamento: ler("NOGLE_CONSULTA_PAGAMENTO") === "habilitada" });
  // Roda a cada minuto: a linha do log só quando algo aconteceu (CONNECT-g; antes, uma linha por minuto mesmo sem nada).
  if (envio.aceitas + envio.recusadas + envio.desconhecidas + envio.devolvidas + consulta.consultadas === 0) process.exit(0);
  console.log(`${agora} envio: ${envio.aceitas} aceitas, ${envio.recusadas} recusadas, ${envio.desconhecidas} desconhecidas, ${envio.devolvidas} de volta à fila; ` +
    `consulta: ${consulta.consultadas} consultadas, ${consulta.confirmadas} confirmadas, ${consulta.bloqueadas} bloqueadas, ${consulta.falhas} falhas`);
  process.exit(envio.devolvidas + envio.desconhecidas + consulta.falhas > 0 ? 1 : 0);
} catch (erro) {
  if (recargas) {
    console.error(`${agora} reconsulta restrita interrompida; conferir reserva e estado no banco antes de nova consulta.`,
      { ...(medicao?.contadores ?? { get_com_resposta:0, get_possivelmente_enviado:0, get_sem_conexao:0 }) });
  } else {
    console.error(`${agora} worker da Ora Connect falhou: ${mensagemSegura(erro)}`);
  }
  process.exit(1);
}
