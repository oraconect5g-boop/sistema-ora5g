import { createHash } from "node:crypto";
import { montarConsulta, type OperacaoParaConsultar, type PedidoNogle, type TipoOperacao } from "@ora5g/dominio/nogle";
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

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function ehConsultaExataDaRecarga(pedido: PedidoNogle | null, uuid: string): boolean {
  return UUID.test(uuid) && pedido?.metodo === "GET" && pedido.caminho === "/consultaPagamento" &&
    Object.keys(pedido.corpo).length === 2 && pedido.corpo.tipo === "ATIVREC" && pedido.corpo.uuid === uuid;
}

// A reserva já pode ter atualizado o prazo de consulta; nenhuma chamada externa é admitida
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
  return consultarPendentes({ ...banco, operacoesAConsultar: async () => [...operacoes] },
    somenteUuid, ["recarga"], quantidade, { consultaPagamento: true });
}
