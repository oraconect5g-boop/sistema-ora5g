// Os adaptadores dos marketplaces (lote MKTPL-a, 17/11; refeito no MKTPL-b, 03/12; ORA-MKTPL-001, 002, 005 e 007;
// ADR-018 e ADR-028). Cada canal tem o próprio adaptador, separado dos outros (mercado-livre/, tiktok-shop/, shopee/), e
// cada um diz o que faz com o contrato conferido na documentação oficial e o que espera (a operação sem contrato
// conferido fica desligada, com o motivo). A interface e o formato comum são nossos; o contrato de cada canal está no
// cabeçalho do adaptador dele, com a URL e a data da leitura. As variáveis são lidas num lugar só
// (@ora5g/dominio/marketplaces); sem elas, o worker diz "aguardando chave" e não chama nada.
import { CANAIS_DE_MARKETPLACE, oQueFaltaAoCanal, type CanalDeMarketplace, type Ler } from "@ora5g/dominio/marketplaces";

import { chaveDaCifra } from "./cifra.ts";

export const CANAIS = CANAIS_DE_MARKETPLACE;
export type Canal = CanalDeMarketplace;

/** O que o worker precisa além das variáveis do canal: o banco (só a chave secreta do servidor) e a cifra dos tokens. */
export function oQueFaltaAoWorker(ler: Ler): string[] {
  return [
    !ler("NEXT_PUBLIC_SUPABASE_URL").trim().startsWith("https://") && "NEXT_PUBLIC_SUPABASE_URL",
    !ler("SUPABASE_SECRET_KEY").trim() && "SUPABASE_SECRET_KEY",
    !chaveDaCifra(ler("APP_ENCRYPTION_KEY")) && "APP_ENCRYPTION_KEY",
  ].filter((x): x is string => typeof x === "string");
}

/** O que falta para o worker atender o canal, na ordem em que se resolve; vazio = pode ligar. Só nomes, nunca valores. */
export const oQueFaltaParaOCanal = (canal: Canal, ler: Ler): string[] => [...oQueFaltaAoWorker(ler), ...oQueFaltaAoCanal(canal, ler)];

/** As operações de um adaptador. Cada uma liga só com o contrato dela conferido na documentação oficial. */
export const OPERACOES = ["autorizar", "avisos", "pedidos", "anuncios", "devolucoes", "repasses"] as const;
export type Operacao = (typeof OPERACOES)[number];
/** true = conferida e escrita; texto = o motivo de estar desligada (o que falta conferir). */
export type OperacoesDoAdaptador = Readonly<Record<Operacao, true | string>>;

/** O pedido no formato comum: o mesmo da importação por arquivo (lib/marketplaces/leitura.ts), em centavos. */
export type ItemComum = { numero: number; codigo?: string; titulo?: string; quantidade: number; valor: number };
export type PedidoComum = {
  id_externo: string; data: string; situacao?: string; bruto: number; tarifas?: number; frete?: number; reembolsos?: number; liquido?: number;
  data_repasse?: string; itens: ItemComum[];
};
/**
 * O pedido lido do canal: o formato comum, o efeito no estoque reservado (pago: as unidades do anúncio passam ao pedido;
 * cancelado: voltam para a loja) e os eventos dele (a situação, a devolução, o repasse), cada um gravado uma vez só pela
 * chave (canal, conta, pedido, evento). O item diz de qual anúncio e variação do canal veio.
 */
export type ItemDoCanal = ItemComum & { anuncio?: string; variacao?: string; sku?: string };
export type EventoDoPedido = { evento: string; dados?: Record<string, string | number | boolean | null> };
export type PedidoDoCanal = Omit<PedidoComum, "itens"> & { itens: ItemDoCanal[]; efeito: "pago" | "cancelado" | "nenhum"; eventos: EventoDoPedido[] };

/** Os tokens de uma conta, em claro: só na memória do worker; vão ao banco cifrados. */
export type Tokens = { acesso: string; renovacao: string; acessoVenceEm: string; renovacaoVenceEm: string | null };
export type ContaConectada = { contaExterna: string; nome: string | null; cifraDaLoja: string | null; tokens: Tokens };
/** O motivo vai ao banco e ao log: só letras minúsculas e "_", sem dado do canal. */
export type Falha = { tipo: "falha"; motivo: string; repetir: boolean; reautorizar?: boolean };

export type ContaParaChamar = { contaExterna: string; cifraDaLoja: string | null; acesso: string };
export type AutorizacaoParaTrocar = { codigo: string; verificador: string | null; contaInformada: string | null };
/** O anúncio já existe no canal (criado no painel do canal) e é ligado aqui pelo id dele. */
export type AnuncioParaPublicar = { idExterno: string; variacaoExterna: string | null; precoCentavos: number; quantidade: number };
export type ResultadoDoAnuncio =
  /** precoCentavos nulo: o preço não foi ao canal (fica o do painel do canal). */
  | { tipo: "sincronizado"; idExterno: string; variacaoExterna: string | null; quantidade: number; precoCentavos: number | null }
  /** O canal recusou: não adianta repetir igual. */
  | { tipo: "recusado"; motivo: string }
  /** Nada mudou no canal (sem conexão, limite de chamadas): repetir é seguro. */
  | { tipo: "falha"; motivo: string }
  /** Pode ter sido criado (tempo esgotado depois do envio): não se cria de novo sozinho; alguém confere no painel do canal. */
  | { tipo: "desconhecido"; motivo: string };

/** O que cada adaptador faz. A interface é nossa; o contrato do canal fica no adaptador dele. */
export interface AdaptadorDeMarketplace {
  readonly canal: Canal;
  readonly operacoes: OperacoesDoAdaptador;
  /** Troca o código da autorização pelos tokens; uma autorização pode trazer mais de uma loja (o TikTok Shop). */
  trocarCodigo(autorizacao: AutorizacaoParaTrocar): Promise<{ tipo: "conectada"; contas: ContaConectada[] } | Falha>;
  /** Renova o token de acesso com o de renovação (que pode mudar: o novo é o que vale). */
  renovar(conta: { contaExterna: string; renovacao: string }): Promise<{ tipo: "renovada"; tokens: Tokens } | Falha>;
  /** O pedido de que o aviso da fila fala (nulo: o aviso não é de pedido). */
  pedidoDoAviso(aviso: { topico: string; recurso: string | null }): string | null;
  /** O pedido inteiro, lido de novo no canal (o aviso nunca vale sozinho). */
  pedido(conta: ContaParaChamar, idExterno: string): Promise<{ tipo: "pedido"; pedido: PedidoDoCanal } | { tipo: "nao_encontrado" } | Falha>;
  /** Os pedidos criados ou mudados no intervalo (a consulta periódica, para o aviso que não chegou). */
  pedidosMudados(conta: ContaParaChamar, desde: Date, ate: Date): Promise<{ tipo: "ids"; ids: string[] } | Falha>;
  /** Publica o anúncio novo ou atualiza o preço e o estoque do que já existe. */
  sincronizarAnuncio(conta: ContaParaChamar, anuncio: AnuncioParaPublicar): Promise<ResultadoDoAnuncio>;
}

const DIA = /^\d{4}-\d{2}-\d{2}$/;
const centavos = (v: unknown) => typeof v === "number" && Number.isSafeInteger(v) && v >= 0 && v <= 100_000_000_000;
/**
 * Confere o pedido de um adaptador antes de ir ao banco, com as regras da importação por arquivo: devolve o que está fora
 * (vazio = certo). O banco confere de novo.
 */
export function conferirPedido(p: PedidoComum): string[] {
  const fora: string[] = [];
  if (!/^[^\s]{1,80}$/.test(p.id_externo)) fora.push("id_externo");
  if (!DIA.test(p.data)) fora.push("data");
  if (!centavos(p.bruto)) fora.push("bruto");
  for (const campo of ["tarifas", "frete", "reembolsos"] as const) if (p[campo] !== undefined && !centavos(p[campo])) fora.push(campo);
  if (p.liquido !== undefined && !(Number.isSafeInteger(p.liquido) && Math.abs(p.liquido) <= 100_000_000_000)) fora.push("liquido");
  if (p.data_repasse !== undefined && !DIA.test(p.data_repasse)) fora.push("data_repasse");
  if (p.itens.length < 1 || p.itens.length > 500) fora.push("itens");
  p.itens.forEach((i, n) => {
    if (!(Number.isSafeInteger(i.quantidade) && i.quantidade >= 1 && i.quantidade <= 100_000) || !centavos(i.valor) || (i.codigo !== undefined && i.codigo.length > 80)) fora.push(`itens[${n}]`);
  });
  if (fora.length === 0 && p.itens.reduce((s, i) => s + i.valor, 0) !== p.bruto) fora.push("bruto");
  return fora;
}

/** Reais com centavos (o número que o canal manda) em centavos inteiros; fora disso (negativo, fração de centavo), nulo. */
export function centavosDe(valor: unknown): number | null {
  if (typeof valor !== "number" || !Number.isFinite(valor) || valor < 0) return null;
  const c = Math.round(valor * 100);
  return Math.abs(c - valor * 100) < 1e-6 && Number.isSafeInteger(c) ? c : null;
}

/** O dia no calendário de Brasília de um instante ISO (o pedido do canal conta no dia em que foi feito aqui). */
export function diaEmBrasilia(instante: string): string | null {
  const t = Date.parse(instante);
  if (!Number.isFinite(t)) return null;
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(t));
}

/** A situação HTTP no formato de falha: 429 e 5xx repetem; o resto do 4xx é recusa. */
export function falhaDoStatus(status: number, prefixo: string): Falha {
  if (status === 401) return { tipo: "falha", motivo: `${prefixo}_sem_autorizacao`, repetir: false, reautorizar: true };
  if (status === 429) return { tipo: "falha", motivo: `${prefixo}_limite_de_chamadas`, repetir: true };
  if (status >= 500) return { tipo: "falha", motivo: `${prefixo}_indisponivel`, repetir: true };
  return { tipo: "falha", motivo: `${prefixo}_recusou`, repetir: false };
}
