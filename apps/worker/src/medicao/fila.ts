// A fila da medição dos anúncios (lote INTEG-MG; ADR-026): o que public.medicao_a_enviar devolve ao worker, lido com rigor.
// O banco já deixa de fora quem retirou o consentimento e o que passou do prazo; aqui o formato é conferido de novo, e o
// que não confere não sai (vai como "recusado", com o motivo, sem valor nenhum no log).

export type DestinoDaMedicao = "meta" | "google";
export type TipoDoEvento = "visita_produto" | "carrinho" | "inicio_compra" | "compra";
export const TIPOS_DOS_EVENTOS: readonly TipoDoEvento[] = ["visita_produto", "carrinho", "inicio_compra", "compra"];

export type ItemDoEvento = {
  /** A variação (carrinho, início da compra e compra) ou o produto (visita ao produto). */
  id: string;
  /** O produto da variação (o grupo do catálogo); nulo na visita, em que o id já é o produto. */
  grupo: string | null;
  nome: string; variacao: string | null; marca: string | null; categoria: string | null; precoCentavos: number; quantidade: number;
};

export type EventoDaFila = {
  id: string; tipo: TipoDoEvento; quando: Date; url: string; visitante: string;
  /** O pedido do site (o identificador interno, nunca o código que a pessoa usa para consultar): início da compra e compra. */
  pedido: string | null;
  valorCentavos: number; itens: ItemDoEvento[];
  ip: string | null; navegador: string | null; fbp: string | null; fbc: string | null; sessao: number | null;
  consentiu: boolean;
};

export type ResultadoDaMedicao = { id: string; situacao: "enviado" | "recusado" | "falha"; motivo?: string };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const texto = (v: unknown, maximo: number): string | null => (typeof v === "string" && v.trim() !== "" ? v.trim().slice(0, maximo) : null);
const centavos = (v: unknown): number | null => (Number.isSafeInteger(v) && (v as number) >= 0 ? v as number : null);

function lerItem(bruto: unknown): ItemDoEvento | null {
  if (typeof bruto !== "object" || bruto === null) return null;
  const i = bruto as Record<string, unknown>;
  const preco = centavos(i.preco_centavos);
  const quantidade = Number.isSafeInteger(i.quantidade) && (i.quantidade as number) >= 1 && (i.quantidade as number) <= 99 ? i.quantidade as number : null;
  const nome = texto(i.nome, 150);
  if (typeof i.id !== "string" || !UUID.test(i.id) || !nome || preco === null || quantidade === null) return null;
  if (i.grupo !== undefined && i.grupo !== null && (typeof i.grupo !== "string" || !UUID.test(i.grupo))) return null;
  return {
    id: i.id, grupo: typeof i.grupo === "string" ? i.grupo : null, nome, variacao: texto(i.variacao, 150), marca: texto(i.marca, 70),
    categoria: texto(i.categoria, 100), precoCentavos: preco, quantidade,
  };
}

/** Um evento da fila, ou nulo quando algo não confere (o evento não sai). */
export function lerEventoDaFila(bruto: unknown): EventoDaFila | null {
  if (typeof bruto !== "object" || bruto === null) return null;
  const e = bruto as Record<string, unknown>;
  const quando = typeof e.quando === "string" ? new Date(e.quando) : null;
  const valor = centavos(e.valor_centavos);
  const itens = Array.isArray(e.itens) ? e.itens.map(lerItem) : [];
  if (typeof e.id !== "string" || !UUID.test(e.id) || !TIPOS_DOS_EVENTOS.includes(e.tipo as TipoDoEvento)) return null;
  if (!quando || Number.isNaN(quando.getTime()) || typeof e.url !== "string" || !/^https:\/\/\S+$/.test(e.url) || e.url.length > 500) return null;
  if (typeof e.visitante !== "string" || !UUID.test(e.visitante) || valor === null) return null;
  if (itens.length === 0 || itens.length > 10 || itens.some((i) => i === null)) return null;
  const tipo = e.tipo as TipoDoEvento;
  const pedido = typeof e.pedido === "string" && UUID.test(e.pedido) ? e.pedido : null;
  if ((tipo === "inicio_compra" || tipo === "compra") !== (pedido !== null)) return null;
  const sessao = Number.isSafeInteger(e.sessao) && (e.sessao as number) > 0 ? e.sessao as number : null;
  return {
    id: e.id, tipo, quando, url: e.url, visitante: e.visitante, pedido, valorCentavos: valor, itens: itens as ItemDoEvento[],
    ip: texto(e.ip, 45), navegador: texto(e.navegador, 400),
    fbp: typeof e.fbp === "string" && /^fb\.1\.\d{13}\.\d{1,20}$/.test(e.fbp) ? e.fbp : null,
    fbc: typeof e.fbc === "string" && /^fb\.1\.\d{13}\.[A-Za-z0-9_-]{1,380}$/.test(e.fbc) ? e.fbc : null,
    sessao, consentiu: e.consentiu === true,
  };
}

/**
 * Os eventos que podem sair (ORA-META-005): só com o consentimento do visitante, sem repetir o identificador (nem os já
 * enviados, nem dentro da mesma leva). O resto fica de fora e é contado.
 */
export function eventosQuePodemSair<E extends { id: string; consentiu: boolean }>(eventos: readonly E[], jaEnviados: ReadonlySet<string> = new Set()) {
  const vistos = new Set(jaEnviados);
  const sair: E[] = [];
  const semConsentimento: E[] = [];
  let repetidos = 0;
  for (const e of eventos) {
    if (vistos.has(e.id)) { repetidos += 1; continue; }
    vistos.add(e.id);
    if (!e.consentiu) { semConsentimento.push(e); continue; }
    sair.push(e);
  }
  return { sair, semConsentimento, repetidos };
}

/** Reais com duas casas, como número (a Meta e o Google pedem o valor em número, não em centavos). */
export const emReais = (centavosDoValor: number): number => Math.round(centavosDoValor) / 100;
