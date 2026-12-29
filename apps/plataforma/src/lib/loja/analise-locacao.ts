import { centavosDoBanco } from "../dinheiro";
import { ehDisponibilidade, ehUuidDaVitrine, type DetalheDoProduto } from "./vitrine";

export function enderecoDaAnalise(produto: unknown, variante: unknown, loja: unknown): string | null {
  if (!ehUuidDaVitrine(produto) || !ehUuidDaVitrine(variante) || !ehUuidDaVitrine(loja)) return null;
  return `/loja/${produto}/analise?variante=${variante}&loja=${loja}`;
}
export function entradaSugerida(preco: number): number {
  if (!Number.isSafeInteger(preco) || preco <= 0) throw new Error("Preço inválido");
  return Number((BigInt(preco) * 3n + 5n) / 10n);
}
export function entradaEmCentavos(texto: string, preco: number): number | null {
  if (!/^\d{1,14}(,\d{1,2})?$/.test(texto)) return null;
  const [reais, fracao = ""] = texto.split(",");
  const n = Number(BigInt(reais!) * 100n + BigInt(fracao.padEnd(2, "0")));
  return Number.isSafeInteger(n) && n >= 0 && n <= preco ? n : null;
}
export function selecionarOfertaAnalise(dados: DetalheDoProduto | null, produto: unknown, variante: unknown, loja: unknown) {
  if (!enderecoDaAnalise(produto, variante, loja) || !dados || dados.id !== produto || dados.tipo !== "aparelho") return null;
  if (typeof dados.nome !== "string" || !Array.isArray(dados.variantes)) return null;
  const vs = dados.variantes.filter(v => v?.id === variante);
  if (vs.length !== 1) return null;
  const v = vs[0]!;
  if (typeof v.nome !== "string" || !Array.isArray(v.lojas)) return null;
  const ls = v.lojas.filter(l => l?.id === loja);
  if (ls.length !== 1) return null;
  const l = ls[0]!;
  if (typeof l.nome !== "string" || !ehDisponibilidade(l.disponibilidade) || typeof v.plano_locacao_ativo !== "boolean") return null;
  try {
    const preco = centavosDoBanco(l.preco_centavos);
    return { produto: dados.nome, variante: v.nome, loja: l.nome, preco, entrada: entradaSugerida(preco),
      planoAtivo: v.plano_locacao_ativo, disponibilidade: l.disponibilidade };
  } catch { return null; }
}
