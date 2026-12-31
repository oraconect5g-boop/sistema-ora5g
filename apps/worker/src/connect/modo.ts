import { createHash } from "node:crypto";
import { montarConsulta, type OperacaoParaConsultar, type PedidoNogle, type TipoOperacao } from "@ora5g/dominio/nogle";
import type { Cofre } from "../integracoes/cofre.ts";
import type { Transporte } from "./transporte.ts";
import { consultarPendentes, type BancoConnect, type Nogle } from "./processar.ts";

// Só a invocação sem argumentos pode entrar no ciclo normal de envio e consulta.
export function modoConnect(args: string[]) {
  if (args.length === 0) return "normal";
  const [modo, ...resto] = args;
  if (modo === "--reconsultar-recargas") {
    const [quantidade,lote]=resto;
    return resto.length===2 && /^([1-9]|[1-4][0-9]|50)$/.test(quantidade??"") && /^[a-f0-9]{64}$/.test(lote??"") ? modo : null;
  }
  if (modo === "--conciliar") {
    const vistas = new Set<string>();
    for (let i = 0; i < resto.length; i += 2) {
      const chave = resto[i];
      const dia = resto[i + 1] ?? "";
      if ((chave !== "--de" && chave !== "--ate") || vistas.has(chave) ||
        !/^\d{4}-\d{2}-\d{2}$/.test(dia) || !Number.isFinite(Date.parse(dia)) ||
        new Date(dia).toISOString().slice(0, 10) !== dia) return null;
      vistas.add(chave);
    }
    return modo;
  }
  if (resto.length) return null;
  switch (modo) {
    case "--listas": case "--estoque": case "--transferencias": case "--consultas":
    case "--acoes": case "--somente-reconsulta": return modo;
    default: return null;
  }
}

export function conferirLoteRecargas(ids:readonly string[],quantidade:number,esperado:string) {
  return quantidade>=1 && quantidade<=50 && ids.length===quantidade && new Set(ids).size===quantidade &&
    createHash("sha256").update([...ids].sort().join(",")).digest("hex")===esperado;
}

// Só o modo restrito exige a consulta exata pelo UUID; o modo normal conserva os caminhos anteriores.
export function requisitosReconsultaRecargas(tipos: readonly TipoOperacao[], getComCorpo: string, consultaPagamento: string) {
  return [
    !tipos.includes("recarga") && "recarga não habilitada",
    getComCorpo !== "documentado" && "GET com corpo não habilitado",
    consultaPagamento !== "habilitada" && "consulta de pagamento não habilitada",
  ].filter((motivo): motivo is string => typeof motivo === "string");
}

// O modo restrito não pode escolher credenciais alternativas do ambiente.
export function leitorRestritoRecargas(cofre: Cofre) {
  if (cofre.situacao !== "lido" || !cofre.doCofre.has("NOGLE_AUTH_KEY_TYPE") ||
      !cofre.doCofre.has("NOGLE_ACCESS_KEY") || cofre.ler("NOGLE_AUTH_KEY_TYPE") !== "marca" ||
      !cofre.ler("NOGLE_ACCESS_KEY")) {
    throw new Error("Reconsulta restrita exige tipo marca e chave de acesso cadastrados no cofre.");
  }
  return cofre.ler;
}

// Conta somente tentativas do GET de pagamento no transporte, não login nem reserva.
// Falha depois de conectar é transmissão possível, e não confirmação de entrega.
export function contabilizarReconsulta(transporte: Transporte) {
  const contadores = { get_com_resposta: 0, get_possivelmente_enviado: 0, get_sem_conexao: 0 };
  const chamar: Transporte = async pedido => {
    const r = await transporte(pedido);
    if (pedido.metodo === "GET" && pedido.caminho === "/consultaPagamento") {
      if (r.tipo === "resposta") contadores.get_com_resposta++;
      else if (r.enviada) contadores.get_possivelmente_enviado++;
      else contadores.get_sem_conexao++;
    }
    return r;
  };
  return { chamar, contadores };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function ehConsultaExataDaRecarga(pedido: PedidoNogle | null, uuid: string): boolean {
  return UUID.test(uuid) && pedido?.metodo === "GET" && pedido.caminho === "/consultaPagamento" &&
    Object.keys(pedido.corpo).length === 2 && pedido.corpo.tipo === "ATIVREC" && pedido.corpo.uuid === uuid;
}

type ParRecarga = { operacao_id: string; uuid_externo: string };
type PreviaRecarga = { id: string; uuid_externo: string | null; tipo: string; situacao: string; organizacao_id: string; proxima_consulta_em: string | null };

// A prévia é somente leitura. A RPC confirma os mesmos pares em uma transação antes de mutar.
export async function reservarReconsultaRestrita(previa: readonly PreviaRecarga[], organizacao: string,
  quantidade: number, lote: string, reservar: (ids: string[], uuids: string[]) => Promise<readonly ParRecarga[]>, agora = Date.now()) {
  if (!conferirLoteRecargas(previa.map(op => op.id), quantidade, lote)
      || previa.some(op => !UUID.test(op.id) || op.organizacao_id !== organizacao || op.tipo !== "recarga"
        || op.situacao !== "aguardando_operadora" || typeof op.uuid_externo !== "string" || !UUID.test(op.uuid_externo)
        || !op.proxima_consulta_em || !Number.isFinite(Date.parse(op.proxima_consulta_em)) || Date.parse(op.proxima_consulta_em) > agora)
      || new Set(previa.map(op => op.uuid_externo?.toLowerCase())).size !== quantidade) {
    throw new Error("Prévia de recargas divergente. Nenhuma reserva ou chamada à operadora.");
  }
  const pares = await reservar(previa.map(op => op.id), previa.map(op => op.uuid_externo!));
  const esperados = new Map(previa.map(op => [op.id, op.uuid_externo]));
  if (!conferirLoteRecargas(pares.map(op => op.operacao_id), quantidade, lote)
      || pares.some(op => esperados.get(op.operacao_id) !== op.uuid_externo)) {
    throw new Error("Reserva inconsistente. Nenhuma chamada à operadora.");
  }
  // Sem linha/ICCID/cliente no retorno: a consulta de pagamento requer somente o UUID.
  return previa.map((op): OperacaoParaConsultar => ({ operacao_id:op.id,uuid_externo:op.uuid_externo, tipo: "recarga", situacao: "aguardando_operadora",
    iccid: null, linha: null, linha_doadora: null, id_externo: null, data_cadastro_externa: null, metodo_pagamento: null }));
}

// Nenhuma chamada externa é admitida
// até validar o lote inteiro, inclusive UUIDs distintos sem diferença de caixa.
export async function reconsultarRecargasReservadas(banco: BancoConnect, nogle: Nogle,
  operacoes: readonly OperacaoParaConsultar[], quantidade: number, lote: string) {
  if (!conferirLoteRecargas(operacoes.map(op => op.operacao_id), quantidade, lote)) {
    throw new Error("Reserva de recargas divergente. Nenhuma chamada à operadora.");
  }
  const permitidos = new Set<string>();
  const uuids = new Set<string>();
  for (const op of operacoes) {
    const uuid = op.uuid_externo;
    if (op.tipo !== "recarga" || op.situacao !== "aguardando_operadora" ||
        typeof uuid !== "string" || !UUID.test(uuid) || uuids.has(uuid.toLowerCase()) ||
        !ehConsultaExataDaRecarga(montarConsulta(op, { consultaPagamento: true }), uuid)) {
      throw new Error("Recarga sem consulta exata e exclusiva pelo UUID. Nenhuma chamada à operadora.");
    }
    permitidos.add(uuid);
    uuids.add(uuid.toLowerCase());
  }
  const somenteUuid: Nogle = {
    chamar: async pedido => {
      const uuid = pedido.corpo.uuid;
      if (typeof uuid !== "string" || !permitidos.has(uuid) || !ehConsultaExataDaRecarga(pedido, uuid)) {
        throw new Error("Consulta fora do lote autorizado. Nenhuma nova chamada à operadora.");
      }
      permitidos.delete(uuid);
      return nogle.chamar(pedido);
    },
  };
  const resumo = { reservadas: quantidade, examinadas: 0, confirmadas: 0, bloqueadas: 0, falhas: 0, sem_prova: 0, nao_examinadas: quantidade };
  for (const op of operacoes) {
    let prova = false;
    const r = await consultarPendentes({ ...banco, operacoesAConsultar: async () => [op],
      registrarConsulta: async (id, evidencia) => {
        prova = evidencia.evidencia === "confirmada";
        // A mensagem livre do provedor não é evidência e pode conter dados privados.
        // Preserve somente o enum, os dados estruturados já validados e texto neutro.
        return banco.registrarConsulta(id, prova ? evidencia : {
          ...evidencia, mensagem: "Reconsulta restrita sem confirmação suficiente. Confira antes de prosseguir.",
        });
      },
    }, somenteUuid, ["recarga"], 1, { consultaPagamento: true });
    resumo.examinadas += r.consultadas;
    resumo.nao_examinadas -= r.consultadas;
    resumo.confirmadas += prova ? r.confirmadas : 0;
    resumo.bloqueadas += r.bloqueadas;
    resumo.falhas += r.falhas;
    if (!prova || r.confirmadas !== 1 || r.bloqueadas || r.falhas) {
      resumo.sem_prova += 1;
      break;
    }
  }
  return resumo;
}
