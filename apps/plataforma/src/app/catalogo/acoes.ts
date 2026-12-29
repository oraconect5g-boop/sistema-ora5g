"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { ehUuid } from "../../lib/acesso/regras";
import { permite } from "../../lib/acesso/molde";
import { FalhaDoServico, obterSessao } from "../../lib/acesso/sessao";
import type { ErroDeFoto } from "../../lib/catalogo/fotos";
import { APAGAR_DE_CADA_VEZ } from "../../lib/catalogo/fotos-sem-registro";
import { MAXIMO_DO_LOTE, skuDoArquivo, type DestinoDaFoto } from "../../lib/catalogo/lote-de-fotos";
import { consultarTelaDoCatalogo } from "../../lib/catalogo/tela";

// Depois do envio ao Storage: o banco confere permissão, caminho e o arquivo, e troca a foto em uso.
export async function registrarFoto(dados: { produto: string; variante: string | null; caminho: string; largura: number; altura: number }):
  Promise<{ ok: true } | { ok: false; erro: ErroDeFoto }> {
  if (!ehUuid(dados.produto) || (dados.variante !== null && !ehUuid(dados.variante)) || typeof dados.caminho !== "string"
      || !Number.isInteger(dados.largura) || !Number.isInteger(dados.altura)) {
    return { ok: false, erro: "registro" };
  }
  const sessao = await obterSessao({ exigirLoja: true });
  const { supabase } = sessao;
  const { error } = await supabase.rpc("registrar_foto", {
    p_produto: dados.produto,
    // Foto do produto inteiro vai sem variante (null); o tipo gerado não marca o parâmetro como opcional.
    p_variante: dados.variante as string,
    p_caminho: dados.caminho, p_largura: dados.largura, p_altura: dados.altura,
  });
  if (error) return { ok: false, erro: error.code === "42501" ? "permissao" : "registro" };
  revalidatePath("/catalogo");
  return { ok: true };
}

/**
 * Fotos em lote (CAT-010): para cada SKU, para onde vai a foto, pelas leituras de quem pede (o catálogo da rede dela).
 * Usa o mesmo escopo de foto e a mesma lista de variantes da tela, inclusive ao substituir uma foto já cadastrada.
 */
export async function localizarDestinos(skus: string[]): Promise<{ ok: true; destinos: DestinoDaFoto[] } | { ok: false; erro: "dados" | "permissao" | "falha" }> {
  if (!Array.isArray(skus) || skus.length === 0 || skus.length > MAXIMO_DO_LOTE || !skus.every((s) => typeof s === "string" && skuDoArquivo(s) === s)) {
    return { ok: false, erro: "dados" };
  }
  const sessao = await obterSessao({ exigirLoja: true });
  const { supabase } = sessao;
  const pode = permite(sessao, "catalogo.fotos");
  if (!pode) return { ok: false, erro: "permissao" };
  const procurados = new Set(skus.map((s) => s.toLowerCase()));
  // ilike sem curinga do nome (o nome só tem letras, números, ponto, hífen e sublinhado): o sublinhado pode trazer a
  // mais, nunca a menos; a igualdade sem diferença de maiúsculas é conferida aqui.
  const achadas = await supabase.from("variantes").select("id, produto_id, sku").ilikeAnyOf("sku", [...procurados]).order("sku").limit(1000);
  if (achadas.error || !achadas.data) {
    console.error("catálogo: falha ao localizar os SKUs das fotos", { codigo: achadas.error?.code || null });
    return { ok: false, erro: "falha" };
  }
  const variantes = achadas.data.filter((v) => procurados.has(v.sku.toLowerCase()));
  const ids = [...new Set(variantes.map((v) => v.produto_id))];
  if (ids.length === 0) return { ok: true, destinos: [] };
  let tela;
  try {
    tela = await consultarTelaDoCatalogo(supabase, { ids, soPendentes: false, unidade: sessao.situacao.unidade_id as string, limite: ids.length });
  } catch (erro) {
    if (!(erro instanceof FalhaDoServico)) throw erro;
    console.error("catálogo: falha ao ler os produtos das fotos em lote", { etapa: erro.etapa });
    return { ok: false, erro: "falha" };
  }
  const procuradas = new Set(variantes.map((v) => v.id));
  const pendentes = new Set(tela.pendencias.map((p) => p.variante_id));
  const destinos: DestinoDaFoto[] = [];
  for (const v of tela.variantes) {
    if (!procuradas.has(v.id)) continue;
    const produto = tela.produtos.find((p) => p.id === v.produto_id);
    if (!produto) continue;
    const propria = tela.fotos.some((f) => f.produto_id === produto.id && f.variante_id === v.id);
    const variante = propria || pendentes.has(v.id) ? v.id : null;
    destinos.push({
      sku: v.sku, organizacao: produto.organizacao_id, produto: produto.id, variante,
      rotulo: variante ? `${v.nome}: foto da variante` : `${produto.nome}: foto do produto`,
      temFoto: variante ? propria : tela.fotos.some((f) => f.produto_id === produto.id && f.variante_id === null),
    });
  }
  return { ok: true, destinos };
}

/**
 * CAT-011b: limpa os arquivos de foto enviados sem registro. O banco lista e confere (tudo ou nada, com a auditoria), e
 * a API do Storage apaga, como a pessoa logada (a regra do Storage confere de novo cada arquivo), de 100 em 100. Volta
 * para as fotos em lote com quantos foram apagados.
 */
export async function limparFotosSemRegistro(): Promise<void> {
  const { supabase } = await obterSessao({ exigirLoja: true });
  const volta = (parametros: string): never => redirect(`/catalogo/lote?${parametros}#limpeza`);
  const lista = await supabase.rpc("fotos_sem_registro");
  if (lista.error) volta(`limpeza=${lista.error.code === "42501" ? "permissao" : "falha"}`);
  const arquivos = (lista.data as { arquivos?: { caminho?: unknown }[] } | null)?.arquivos;
  const caminhos = Array.isArray(arquivos) ? arquivos.flatMap((a) => (typeof a?.caminho === "string" ? [a.caminho] : [])) : [];
  if (caminhos.length === 0) volta("limpeza=nada");
  const pedido = await supabase.rpc("fotos_sem_registro_limpar", { p_caminhos: caminhos });
  if (pedido.error) {
    console.error("catálogo: o banco não liberou a limpeza das fotos", { codigo: pedido.error.code || null });
    volta(`limpeza=${pedido.error.code === "42501" ? "permissao" : "falha"}`);
  }
  const liberados = ((pedido.data as { caminhos?: unknown } | null)?.caminhos as unknown[] | undefined)?.filter((c): c is string => typeof c === "string") ?? [];
  for (let i = 0; i < liberados.length; i += APAGAR_DE_CADA_VEZ) {
    const r = await supabase.storage.from("produtos").remove(liberados.slice(i, i + APAGAR_DE_CADA_VEZ));
    if (r.error) {
      console.error("catálogo: o Storage não apagou as fotos sem registro", { codigo: (r.error as { statusCode?: string }).statusCode ?? null });
      break;
    }
  }
  // #98: o que saiu do Storage de fato fica marcado e na auditoria como removido; o que não saiu fica separado e pendente
  // (a próxima limpeza tenta de novo). O número mostrado é o conferido pelo banco, não o que a chamada disse.
  const conclusao = await supabase.rpc("fotos_limpeza_concluir", { p_caminhos: liberados });
  if (conclusao.error) {
    console.error("catálogo: o banco não conferiu a limpeza das fotos", { codigo: conclusao.error.code || null });
    volta("limpeza=falha");
  }
  const removidos = ((conclusao.data as { removidos?: unknown } | null)?.removidos as unknown[] | undefined)?.length ?? 0;
  if (removidos === 0) volta("limpeza=falha");
  volta(`apagados=${removidos}&de=${liberados.length}`);
}
