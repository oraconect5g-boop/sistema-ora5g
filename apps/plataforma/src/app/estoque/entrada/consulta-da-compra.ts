"use server";

import { permite } from "../../../lib/acesso/molde";
import { obterSessao } from "../../../lib/acesso/sessao";

export async function consultarCompra(unidade: string, skus: string[]) {
  const sessao = await obterSessao({ exigirLoja: true });
  if (unidade !== sessao.situacao.unidade_id || !permite(sessao, "estoque.receber") || !permite(sessao, "estoque.consultar")) throw new Error("Acesso à loja indisponível.");
  if (!Array.isArray(skus) || skus.length > 200 || skus.some(s => typeof s !== "string" || !s || s.length > 80)) throw new Error("SKUs inválidos.");
  const itens = await sessao.supabase.from("variantes").select("id, sku, produtos!inner(tipo)").in("sku", skus).eq("ativa", true).eq("produtos.ativo", true);
  if (itens.error) throw new Error("Catálogo indisponível.");
  if (!itens.data.length) return [];
  const saldos = await sessao.supabase.from("estoque_saldos").select("variante_id, quantidade").eq("unidade_id", unidade).in("variante_id", itens.data.map(i => i.id));
  if (saldos.error) throw new Error("Saldo indisponível.");
  const porId = new Map(saldos.data.map(s => [s.variante_id, s.quantidade]));
  return itens.data.map(i => ({ id: i.id, sku: i.sku, tipo: i.produtos.tipo, saldo: porId.get(i.id) ?? 0 }));
}
