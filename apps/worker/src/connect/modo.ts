import { createHash } from "node:crypto";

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
