import { ERROS_DA_ENTRADA, validarEntrada, type LinhaDoFormulario } from "../../../lib/estoque/entrada";
import type { Planilha } from "../../../lib/importacao/csv";

export type Resumo = { numero: number; sku: string; detalhe: string; erro: boolean };
export function conferirCompra(planilha: Planilha, catalogo: {id: string; sku: string; tipo: string; saldo: number}[], campos: Record<string,string>) {
  const colunas = planilha.cabecalho.map(c => c.trim().toLowerCase());
  const valor = (l: string[], c: string) => l[colunas.indexOf(c)]?.trim() ?? "";
  const itens: LinhaDoFormulario[] = [];
  const repetidas = new Set<string>();
  const projecoes = new Map<string, number>();
  const linhas = planilha.linhas.map((l, i): Resumo => {
    const sku = valor(l, "sku");
    const linha = { numero: planilha.numeros[i] ?? i + 2, sku };
    const falha = (detalhe: string) => ({ ...linha, detalhe, erro: true });
    if (l.length > colunas.length) return falha("Há valores sem cabeçalho nesta linha.");
    const item = catalogo.find(c => c.sku === sku);
    if (!item) return falha("SKU desconhecido ou inativo.");
    const quantidade = valor(l, "quantidade");
    const imei = valor(l, "imei1"), imei2 = valor(l, "imei2"), iccid = valor(l, "iccid");
    if (item.tipo === "aparelho" && (!/^\d{15}$/.test(imei) || (imei2 && !/^\d{15}$/.test(imei2)) || iccid || quantidade !== "1") || item.tipo === "chip" && (!/^\d+$/.test(iccid) || imei || imei2 || quantidade !== "1") || item.tipo === "acessorio" && (imei || imei2 || iccid)) return falha("Confira a quantidade e os identificadores do tipo de item.");
    const novo = { variante: item.id, tipo: item.tipo, quantidade, identificadores: item.tipo === "chip" ? iccid : [imei, imei2].filter(Boolean).join("/"), custo: valor(l, "custo") };
    const chaveLinha = JSON.stringify(novo);
    if (repetidas.has(chaveLinha)) return falha("Linha repetida no arquivo.");
    repetidas.add(chaveLinha);
    const lote = { ...campos, itens: JSON.stringify([...itens, novo]) };
    const validacao = validarEntrada(n => lote[n as keyof typeof lote]);
    if (!validacao.ok) return falha(ERROS_DA_ENTRADA[validacao.erro]);
    itens.push(novo);
    const antes = projecoes.get(sku) ?? item.saldo;
    const depois = antes + Number(quantidade);
    projecoes.set(sku, depois);
    return { ...linha, erro: false, detalhe: [`${antes} + ${quantidade} = ${depois} previstas`, novo.custo && `custo R$ ${novo.custo}`, novo.identificadores].filter(Boolean).join(" · ") };
  });
  return { linhas, itens };
}
