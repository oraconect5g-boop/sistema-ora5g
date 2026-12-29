// Os feeds dos produtos da loja online (lote INTEG-MG; ORA-ONLINE-001 em parte; ADR-027): o Google Merchant Center e o
// catálogo do Facebook e do Instagram (o Commerce Manager da Meta) buscam, no horário marcado, a mesma lista: as variações
// dos produtos do site com estoque elegível (o banco decide: public.loja_feed_produtos), com o menor preço entre as lojas,
// o link da página do produto e as fotos. Variação sem foto fica de fora (os dois pedem a imagem e recusam a genérica).
//
// Documentação oficial lida em 03/12/2026 (nada aqui é suposto):
// - Google: a especificação dos dados do produto (https://support.google.com/merchants/answer/7052112: id até 50, title
//   até 150, description até 5.000, link, image_link, availability in_stock, price "1399.00 BRL" com ponto, brand,
//   gtin só quando certo, condition, item_group_id obrigatório para variações no Brasil, color, google_product_category,
//   product_type, additional_image_link até 10); o RSS 2.0 com o namespace g (https://support.google.com/merchants/answer/160589:
//   os atributos sem o prefixo g: são ignorados; atributo vazio sai); a busca programada com usuário e senha
//   (https://support.google.com/merchants/answer/14991445). A categoria 267 é "Electronics > Communications > Telephony >
//   Mobile Phones" na taxonomia do Google (https://www.google.com/basepages/producttype/taxonomy-with-ids.en-US.txt).
// - Meta: os campos do catálogo (https://developers.facebook.com/docs/marketing-api/catalog/reference: id até 100, title
//   até 200, description até 9.999, availability "in stock", condition, price "9.99 USD", link, image_link, brand,
//   item_group_id, color, google_product_category, additional_image_link entre aspas e separado por vírgula; o CSV com a
//   primeira linha de cabeçalhos e o campo com vírgula entre aspas; sem gtin, mpn nem marca, identifier_exists "no"); o
//   feed programado com a autenticação básica do HTTP (https://developers.facebook.com/docs/marketing-api/catalog/guides/scheduled-feeds).
import { createHash, timingSafeEqual } from "node:crypto";

export type ItemDoFeed = {
  id: string; produto: string; nome: string; variacao: string | null; cor: string | null; capacidade: string | null; modelo: string | null;
  descricao: string | null; tipo: "aparelho" | "acessorio"; marca: string | null; categoria: string | null; gtin: string | null;
  loja: string | null; precoCentavos: number; fotos: string[];
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
/** O caminho de uma foto de produto no armazenamento (o mesmo formato que o banco aceita ao gravar a foto). */
export const CAMINHO_DA_FOTO = /^[0-9a-f-]{36}\/[0-9a-f-]{36}\/(produto|[0-9a-f-]{36})\/[0-9a-f-]{36}\.(jpg|jpeg|png|webp)$/;
const texto = (v: unknown): string | null => (typeof v === "string" && v.trim() !== "" ? v.replace(/\s+/g, " ").trim() : null);

/** O que o banco devolveu, conferido item a item (o que não confere fica de fora). */
export function lerItensDoFeed(dados: unknown): ItemDoFeed[] {
  if (!Array.isArray(dados)) return [];
  return dados.flatMap((bruto): ItemDoFeed[] => {
    if (typeof bruto !== "object" || bruto === null) return [];
    const i = bruto as Record<string, unknown>;
    const nome = texto(i.nome);
    const preco = Number.isSafeInteger(i.preco_centavos) && (i.preco_centavos as number) > 0 ? i.preco_centavos as number : null;
    if (typeof i.id !== "string" || !UUID.test(i.id) || typeof i.produto !== "string" || !UUID.test(i.produto) || !nome || preco === null) return [];
    if (i.tipo !== "aparelho" && i.tipo !== "acessorio") return [];
    if (i.loja != null && (typeof i.loja !== "string" || !UUID.test(i.loja))) return [];
    const fotos = Array.isArray(i.fotos)
      ? i.fotos.flatMap((f) => (typeof f === "object" && f !== null && typeof (f as { caminho?: unknown }).caminho === "string"
        && CAMINHO_DA_FOTO.test((f as { caminho: string }).caminho) ? [(f as { caminho: string }).caminho] : []))
      : [];
    return [{
      id: i.id, produto: i.produto, nome, variacao: texto(i.variacao), cor: texto(i.cor), capacidade: texto(i.capacidade), modelo: texto(i.modelo),
      descricao: texto(i.descricao), tipo: i.tipo, marca: texto(i.marca), categoria: texto(i.categoria),
      gtin: typeof i.gtin === "string" && /^\d{8,14}$/.test(i.gtin) ? i.gtin : null, loja: typeof i.loja === "string" ? i.loja : null, precoCentavos: preco, fotos,
    }];
  });
}

const cortar = (t: string, maximo: number) => (t.length <= maximo ? t : `${t.slice(0, maximo - 1).trimEnd()}…`);
/** O título: o nome da variação quando ele já traz o do produto (como na página do produto); senão, os dois. */
export function tituloDoItem(i: ItemDoFeed, maximo: number): string {
  const v = i.variacao;
  const titulo = !v || v.toLowerCase() === i.nome.toLowerCase() ? i.nome : v.toLowerCase().includes(i.nome.toLowerCase()) ? v : `${i.nome} ${v}`;
  return cortar(titulo, maximo);
}
/** A descrição do cadastro; sem ela, o que se sabe do produto (o título, a marca, a cor e a capacidade). */
export function descricaoDoItem(i: ItemDoFeed, maximo: number): string {
  if (i.descricao) return cortar(i.descricao, maximo);
  const partes = [tituloDoItem(i, 150), i.marca && `Marca: ${i.marca}`, i.cor && `Cor: ${i.cor}`, i.capacidade && `Capacidade: ${i.capacidade}`];
  return cortar(`${partes.filter(Boolean).join(". ")}.`, maximo);
}
export const precoDoFeed = (centavos: number): string => `${(centavos / 100).toFixed(2)} BRL`;
export function linkDoProduto(site: string, i: ItemDoFeed): string {
  const parametros = new URLSearchParams({ variante: i.id });
  if (i.loja) parametros.set("loja", i.loja);
  return `${site}/loja/${i.produto}?${parametros}`;
}
export const linkDaFoto = (site: string, caminho: string): string => `${site}/loja/foto/${caminho}`;
const CATEGORIA_DO_CELULAR = "267";
const MAXIMO_DE_FOTOS = 11;

const xml = (t: string) => t.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f￾￿]/g, "")
  .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;");

/** O feed do Google Merchant Center: RSS 2.0 com o namespace g; atributo sem valor não sai. */
export function feedDoGoogle(itens: readonly ItemDoFeed[], site: string): string {
  const linhas = ['<?xml version="1.0" encoding="UTF-8"?>', '<rss xmlns:g="http://base.google.com/ns/1.0" version="2.0">', "<channel>",
    "<title>Ora 5G: loja online</title>", `<link>${xml(`${site}/loja`)}</link>`, "<description>Celulares e acessórios com retirada nas lojas Ora 5G.</description>"];
  for (const i of itens) {
    if (i.fotos.length === 0) continue;
    const campo = (nome: string, valor: string | null) => (valor ? [`<g:${nome}>${xml(valor)}</g:${nome}>`] : []);
    linhas.push("<item>", ...[
      ...campo("id", i.id), ...campo("title", tituloDoItem(i, 150)), ...campo("description", descricaoDoItem(i, 5000)),
      ...campo("link", linkDoProduto(site, i)), ...campo("image_link", linkDaFoto(site, i.fotos[0] as string)),
      ...i.fotos.slice(1, MAXIMO_DE_FOTOS).flatMap((f) => campo("additional_image_link", linkDaFoto(site, f))),
      ...campo("availability", "in_stock"), ...campo("price", precoDoFeed(i.precoCentavos)), ...campo("condition", "new"),
      ...campo("brand", i.marca && cortar(i.marca, 70)), ...campo("gtin", i.gtin), ...campo("item_group_id", i.produto),
      ...campo("color", i.cor && cortar(i.cor, 100)), ...campo("google_product_category", i.tipo === "aparelho" ? CATEGORIA_DO_CELULAR : null),
      ...campo("product_type", i.categoria && cortar(i.categoria, 750)),
    ], "</item>");
  }
  linhas.push("</channel>", "</rss>", "");
  return linhas.join("\n");
}

const COLUNAS_DA_META = [
  "id", "title", "description", "availability", "condition", "price", "link", "image_link", "additional_image_link", "brand", "gtin",
  "identifier_exists", "item_group_id", "color", "google_product_category", "product_type",
] as const;
const csv = (t: string | null) => `"${(t ?? "").replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/"/g, '""')}"`;

/** O feed do catálogo da Meta: CSV com a linha dos cabeçalhos; todo campo entre aspas. */
export function feedDaMeta(itens: readonly ItemDoFeed[], site: string): string {
  const linhas = [COLUNAS_DA_META.join(",")];
  for (const i of itens) {
    if (i.fotos.length === 0) continue;
    const valores: Record<(typeof COLUNAS_DA_META)[number], string | null> = {
      id: i.id, title: tituloDoItem(i, 200), description: descricaoDoItem(i, 9999), availability: "in stock", condition: "new",
      price: precoDoFeed(i.precoCentavos), link: linkDoProduto(site, i), image_link: linkDaFoto(site, i.fotos[0] as string),
      additional_image_link: i.fotos.slice(1, MAXIMO_DE_FOTOS).map((f) => linkDaFoto(site, f)).join(",") || null,
      brand: i.marca && cortar(i.marca, 100), gtin: i.gtin, identifier_exists: !i.gtin && !i.marca ? "no" : null, item_group_id: i.produto,
      color: i.cor && cortar(i.cor, 200), google_product_category: i.tipo === "aparelho" ? CATEGORIA_DO_CELULAR : null,
      product_type: i.categoria && cortar(i.categoria, 1000),
    };
    linhas.push(COLUNAS_DA_META.map((c) => csv(valores[c])).join(","));
  }
  return `${linhas.join("\r\n")}\r\n`;
}

/** A senha da autenticação básica do HTTP (o usuário não importa: o dono põe o que quiser no Merchant Center e na Meta). */
export function senhaDoPedido(autorizacao: string | null): string | null {
  const m = autorizacao ? /^Basic\s+([A-Za-z0-9+/]{4,800}={0,2})$/i.exec(autorizacao.trim()) : null;
  if (!m) return null;
  const par = Buffer.from(m[1] as string, "base64").toString("utf8");
  const dois = par.indexOf(":");
  return dois >= 0 ? par.slice(dois + 1) : null;
}
/** A senha confere com a configurada, comparada em tempo constante. */
export function senhaConfere(recebida: string | null, esperada: string): boolean {
  if (recebida === null) return false;
  const resumo = (t: string) => createHash("sha256").update(t, "utf8").digest();
  return timingSafeEqual(resumo(recebida), resumo(esperada));
}
