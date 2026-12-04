// O recebido pelo site no financeiro (PicPay, 03/12/2026; ORA-REPORT-005, ORA-PAY-008): o pagamento dos pedidos da loja
// online, cada provedor à parte (a Asaas e a PicPay nunca se somam). Leitura estrita de public.pagamentos_do_site_por_provedor,
// que roda com as permissões de quem chama (o RLS de public.loja_pagamentos decide as lojas) e soma tudo no banco
// (packages/banco/src/picpay-cobranca-online.test.ts). Sem a função no banco (migration ainda não aplicada), nulo: o
// quadro não aparece. Outra falha é falha (nunca zero).
import type { obterSessao } from "../acesso/sessao";
import { contagem, ehObjeto, inteiro as n, lista, textoOuNulo, type Leitura } from "../leitura-do-banco";
import { RespostaInesperada, type Janela } from "./painel";

type Cliente = Awaited<ReturnType<typeof obterSessao>>["supabase"];

export const PROVEDORES_DO_SITE = { asaas: "Asaas", picpay: "PicPay" } as const;
export type ProvedorDoSite = keyof typeof PROVEDORES_DO_SITE;

export type RecebidoPeloSite = {
  provedor: ProvedorDoSite;
  /** Os pagos no período (pela data do pagamento) e quanto. */
  pagos: number; recebido: number;
  /** O líquido que o provedor informou (a Asaas informa; a PicPay não): quantos pagos trazem o líquido e a soma deles. */
  comLiquido: number; liquido: number;
  /** Os estornados no período (pela data do estorno) e quanto. */
  estornados: number; estornado: number;
  /** Agora: os que esperam o cliente pagar e os que estão em conferência (a divergência ou o estorno sem resposta). */
  aguardando: number; emConferencia: number;
  conferidoEm: string | null;
};

const falha = (campo: string): never => { throw new RespostaInesperada(campo); };

export function lerRecebidoPeloSite(dado: unknown): RecebidoPeloSite[] {
  if (!ehObjeto(dado)) return falha("pagamentos_do_site_por_provedor");
  return lista(dado, "provedores").map((l): RecebidoPeloSite => {
    const provedor = l.provedor;
    if (typeof provedor !== "string" || !Object.hasOwn(PROVEDORES_DO_SITE, provedor)) return falha("provedor");
    const conferidoEm = textoOuNulo(l, "conferido_em");
    if (conferidoEm !== null && Number.isNaN(Date.parse(conferidoEm))) falha("conferido_em");
    const x = {
      provedor: provedor as ProvedorDoSite, pagos: contagem(l, "pagos"), recebido: n(l, "recebido"), comLiquido: contagem(l, "com_liquido"), liquido: n(l, "liquido"),
      estornados: contagem(l, "estornados"), estornado: n(l, "estornado"), aguardando: contagem(l, "aguardando"), emConferencia: contagem(l, "em_conferencia"), conferidoEm,
    };
    // A conta fecha: nada negativo; o líquido só de pagos com líquido, e nunca passa do recebido.
    if ([x.recebido, x.liquido, x.estornado].some((v) => v < 0) || x.comLiquido > x.pagos || x.liquido > x.recebido) falha("conta");
    return x;
  });
}

const SEM_FUNCAO = new Set(["PGRST202", "42883"]);

export async function lerPagamentosDoSite(supabase: Cliente, janela: Janela, unidade: string | null): Promise<Leitura<RecebidoPeloSite[]> | null> {
  const r = await supabase.rpc("pagamentos_do_site_por_provedor", { p_inicio: janela.inicio.toISOString(), p_fim: janela.fim.toISOString(), ...(unidade ? { p_unidade: unidade } : {}) });
  if (r.error) {
    if (SEM_FUNCAO.has(r.error.code)) return null;
    console.error("financeiro: falha ao ler o recebido pelo site", { codigo: r.error.code || null });
    return { estado: "falha" };
  }
  try {
    return { estado: "ok", dados: lerRecebidoPeloSite(r.data) };
  } catch (e) {
    console.error("financeiro: resposta inesperada do recebido pelo site", { campo: e instanceof RespostaInesperada ? e.message : null });
    return { estado: "falha" };
  }
}
