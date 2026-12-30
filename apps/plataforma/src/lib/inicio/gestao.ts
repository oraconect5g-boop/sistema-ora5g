// O painel da gestão no Início (T5a, ORA-REPORT-001; pedido do dono de 14/12, com as escolhas provisórias de 15/12/2026,
// que o dono pode trocar): as regras puras das peças que entraram no lugar da grade de pendências de quem gere. Aqui não
// há acesso a dados (as consultas ficam em ./consulta); a soma dos mais vendidos está provada em
// packages/banco/src/vendas-mais-vendidos.test.ts.
//   * Mais vendidos: por produto, em quantidade, no período escolhido; a tela mostra os 5 primeiros.
//   * Aparelhos disponíveis: nas lojas e no depósito, sem o DEFEITOS (nem a assistência).
//   * Metas batidas: lojas com o realizado maior ou igual à meta do mês (a medida principal do painel de metas).
//   * Destaque: o maior vendido líquido em R$ (o vendedor no dia; a loja no mês).
import type { EstoqueDoBanco } from "../estoque/painel";
import type { LojaDoFiltro } from "../financeiro/escopo";
import { RespostaInesperada } from "../financeiro/painel";
import { ehObjeto, inteiro as n, lista, texto as t } from "../leitura-do-banco";
import { ORDEM_DAS_MEDIDAS, type Medida, type MetasDasLojas } from "../metas/painel";
import { ADQUIRENTES, porAdquirente, type Adquirente, type LinhaDosRecebiveis } from "../pagamentos/recebiveis";
import { vendedoresDoPainel, type VendasDoBanco, type VendedorDoPainel } from "./painel";

/** Quantos produtos a peça dos mais vendidos mostra (escolha provisória de 15/12). */
export const MAIS_VENDIDOS_NA_TELA = 5;
/** Quantos modelos o gráfico dos aparelhos disponíveis mostra. */
export const MODELOS_NA_TELA = 5;

export type ProdutoMaisVendido = { produtoId: string; produto: string; tipo: string; quantidade: number; valor: number };

/** Converte a resposta de public.vendas_mais_vendidos. Forma inesperada é erro (a tela mostra falha, não zero). */
export function lerMaisVendidos(dado: unknown): ProdutoMaisVendido[] {
  if (!ehObjeto(dado)) throw new RespostaInesperada("vendas_mais_vendidos");
  const produtos = lista(dado, "produtos").map((l) => ({ produtoId: t(l, "produto_id"), produto: t(l, "produto"), tipo: t(l, "tipo"), quantidade: n(l, "quantidade"), valor: n(l, "valor") }));
  // O banco devolve só quantidade positiva, já em ordem: outra coisa é uma conta que esta tela não sabe explicar.
  if (produtos.some((p, i) => p.quantidade <= 0 || (i > 0 && p.quantidade > (produtos[i - 1]?.quantidade ?? 0)))) throw new RespostaInesperada("quantidade");
  return produtos;
}

/**
 * Os aparelhos disponíveis do recorte. As lojas vêm do painel do estoque (o disponível só conta nos locais que vendem:
 * loja física e online); o depósito, da contagem à parte (nula fora da rede inteira ou sem depósito). DEFEITOS e
 * assistência ficam fora. Os modelos do gráfico são os das lojas, do maior disponível para o menor.
 */
export function aparelhosDisponiveis(estoque: EstoqueDoBanco, deposito: number | null) {
  const modelos = estoque.modelos.filter((m) => m.tipo === "aparelho" && m.disponivel > 0)
    .sort((a, b) => b.disponivel - a.disponivel || a.produto.localeCompare(b.produto, "pt-BR"));
  const nasLojas = modelos.reduce((s, m) => s + m.disponivel, 0);
  return { total: nasLojas + (deposito ?? 0), nasLojas, deposito, modelos: modelos.slice(0, MODELOS_NA_TELA) };
}

/** Os depósitos entre os locais que a pessoa consulta (o painel do estoque da rede traz o tipo de cada um). */
export const depositosDoEstoque = (estoque: EstoqueDoBanco): string[] => estoque.locais.filter((l) => l.tipo === "deposito").map((l) => l.unidadeId);

/** A medida principal de uma loja, a mesma do painel de metas: o vendido líquido quando tem meta; senão a primeira com meta. */
const medidaPrincipal = (metas: MetasDasLojas["lojas"][number]["metas"]): Medida | undefined =>
  metas.vendido_liquido !== undefined ? "vendido_liquido" : ORDEM_DAS_MEDIDAS.find((m) => metas[m] !== undefined);

/** As lojas com a meta do mês batida (realizado maior ou igual à meta, na medida principal). Loja sem meta fica fora da conta. */
export function metasBatidas(d: MetasDasLojas): { batidas: number; comMeta: number } {
  let batidas = 0;
  let comMeta = 0;
  for (const l of d.lojas) {
    const medida = medidaPrincipal(l.metas);
    const meta = medida ? l.metas[medida] : undefined;
    if (!medida || meta === undefined) continue;
    comMeta += 1;
    if (l.realizado[medida] >= meta) batidas += 1;
  }
  return { batidas, comMeta };
}

/** A loja destaque do mês: o maior vendido líquido do mês (o realizado das metas). Nula quando nenhuma vendeu. */
export function lojaDestaque(d: MetasDasLojas, lojas: readonly LojaDoFiltro[]): { unidadeId: string; nome: string; liquido: number } | null {
  const nomes = new Map(lojas.map((l) => [l.id, l.nome] as const));
  const [primeira] = d.lojas
    .map((l) => ({ unidadeId: l.unidadeId, nome: nomes.get(l.unidadeId) ?? "Loja não identificada", liquido: l.realizado.vendido_liquido }))
    .sort((a, b) => b.liquido - a.liquido || a.nome.localeCompare(b.nome, "pt-BR"));
  return primeira && primeira.liquido > 0 ? primeira : null;
}

/**
 * O vendedor destaque do dia: o maior vendido líquido (vendido menos cancelado menos devolvido) das vendas de hoje.
 * Nulo quando ninguém vendeu. Sem o nome liberado, "Vendedor não identificado" (como no ranking).
 */
export function vendedorDestaque(vendedores: VendasDoBanco["vendedores"], nomes: ReadonlyMap<string, string>, eu: string): VendedorDoPainel | null {
  const [primeiro] = vendedoresDoPainel(vendedores, nomes, eu).sort((a, b) => b.liquido - a.liquido || a.nome.localeCompare(b.nome, "pt-BR"));
  return primeiro && primeiro.liquido > 0 ? primeiro : null;
}

/** A cor de cada adquirente, fixa (a ordem do cadastro dos adquirentes). */
const SERIE_DO_ADQUIRENTE: Record<Adquirente, 1 | 2 | 3 | 4 | 5 | 6 | "comparacao"> = { picpay: 1, pagbank: 2, mercado_pago: 3, conta: 4, indeterminada: "comparacao", payjoy: 5, aiva: 6 };
/** O que falta receber, por quem deve, para a barra: só quem deve alguma coisa, na ordem fixa. */
export const partesDoAReceber = (linhas: readonly LinhaDosRecebiveis[]) =>
  porAdquirente(linhas).filter((a) => a.soma.valorAReceber > 0).map((a) => ({ nome: ADQUIRENTES[a.adquirente], valor: a.soma.valorAReceber, serie: SERIE_DO_ADQUIRENTE[a.adquirente] }));
