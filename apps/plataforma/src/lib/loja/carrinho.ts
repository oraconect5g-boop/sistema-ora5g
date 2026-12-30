// O carrinho do site (lote ONLINE-d: ORA-ONLINE-002; ADR-023). Fica no aparelho do visitante, num cookie sem dado pessoal
// (o produto, a variação e a loja de retirada): até 3 unidades de uma loja só. Nada vai ao banco até "Reservar o pedido";
// aí o banco (public.loja_pedir) confere tudo de novo e reserva tudo de uma vez ou nada.
import { ehUuidDaVitrine } from "./vitrine";

export const COOKIE_DO_CARRINHO = "ora_carrinho";
export const UNIDADES_NO_CARRINHO = 3;

export type ItemDoCarrinho = { produto: string; variante: string };
// chave (27/12, achado 4 da auditoria Codex de c6393a16): a chave do pedido, sorteada no servidor a cada vez que o carrinho
// é gravado. Duas abas com o mesmo carrinho mandam a mesma chave, e o banco devolve o mesmo pedido (não dois).
export type Carrinho = { loja: string | null; itens: ItemDoCarrinho[]; chave?: string };
export const CARRINHO_VAZIO: Carrinho = { loja: null, itens: [] };

/** Lê o cookie com rigor: forma estranha, loja ou item que não é identificador, mais de 3 unidades: carrinho vazio. */
export function lerCarrinho(valor: string | undefined): Carrinho {
  if (!valor || valor.length > 600) return CARRINHO_VAZIO;
  let dado: unknown;
  try {
    dado = JSON.parse(valor);
  } catch {
    return CARRINHO_VAZIO;
  }
  if (!dado || typeof dado !== "object" || Array.isArray(dado)) return CARRINHO_VAZIO;
  const { l, i, k } = dado as { l?: unknown; i?: unknown; k?: unknown };
  if (k !== undefined && !ehUuidDaVitrine(k)) return CARRINHO_VAZIO;
  if (!ehUuidDaVitrine(l) || !Array.isArray(i) || i.length === 0 || i.length > UNIDADES_NO_CARRINHO) return CARRINHO_VAZIO;
  const itens: ItemDoCarrinho[] = [];
  for (const par of i) {
    if (!Array.isArray(par) || par.length !== 2 || !ehUuidDaVitrine(par[0]) || !ehUuidDaVitrine(par[1])) return CARRINHO_VAZIO;
    itens.push({ produto: par[0], variante: par[1] });
  }
  return k === undefined ? { loja: l, itens } : { loja: l, itens, chave: k };
}

/** O valor do cookie (curto: só os identificadores). */
export const escreverCarrinho = (c: Carrinho) =>
  JSON.stringify({ l: c.loja, i: c.itens.map((x) => [x.produto, x.variante]), ...(c.chave ? { k: c.chave } : {}) });

export type ProblemaDoCarrinho = "outra_loja" | "cheio";
/**
 * Põe uma unidade no carrinho. O carrinho é de uma loja só: com item de outra loja, a pessoa decide trocar (o carrinho
 * recomeça nesta loja) ou não. Cheio (3 unidades), nada muda.
 */
export function comOItem(c: Carrinho, loja: string, item: ItemDoCarrinho, trocarDeLoja = false): { carrinho: Carrinho; problema: ProblemaDoCarrinho | null } {
  if (c.itens.length > 0 && c.loja !== loja) {
    if (!trocarDeLoja) return { carrinho: c, problema: "outra_loja" };
    return { carrinho: { loja, itens: [item] }, problema: null };
  }
  if (c.itens.length >= UNIDADES_NO_CARRINHO) return { carrinho: c, problema: "cheio" };
  return { carrinho: { loja, itens: [...c.itens, item] }, problema: null };
}

/** Tira a unidade da posição dada; sem itens, o carrinho volta a ficar sem loja. */
export function semOItem(c: Carrinho, indice: number): Carrinho {
  if (!Number.isInteger(indice) || indice < 0 || indice >= c.itens.length) return c;
  const itens = c.itens.filter((_, i) => i !== indice);
  return itens.length === 0 ? CARRINHO_VAZIO : { loja: c.loja, itens };
}

export type PedidoDoSite = {
  codigo: string; situacao: "reservado" | "vencido" | "atendido" | "cancelado"; expira_em: string; total_centavos: number; unidades: number;
  itens: { produto: string; variacao: string; preco_centavos: number }[];
  loja: { nome: string; endereco: string | null; cidade: string | null };
  pagamento: PagamentoDoPedido;
  /** Projeção positiva do banco; ausente, malformada ou inconclusiva não autoriza convites. */
  convites_verificados: boolean;
};

// O pagamento pelo site (lote PAY-014a; ADR-025): a situação do Pix do pedido, como o banco diz. PicPay (03/12/2026): o
// provedor do pagamento começado (a Asaas, pelo link da página dela; a PicPay, pelo QR Code na própria página do pedido),
// se a PicPay está ligada e o QR dela. Um pedido tem um pagamento só, de um provedor só: as duas nunca se misturam.
export const SITUACOES_DO_PAGAMENTO = ["criando", "aguardando", "pago", "cancelado", "estornado", "falhou"] as const;
export type SituacaoDoPagamento = (typeof SITUACOES_DO_PAGAMENTO)[number];
export const PROVEDORES_DO_SITE = ["asaas", "picpay"] as const;
export type ProvedorDoSite = (typeof PROVEDORES_DO_SITE)[number];
export type PagamentoDoPedido = {
  /** A Asaas está ligada (o nome é o de antes da PicPay). */
  disponivel: boolean; situacao: SituacaoDoPagamento | null; link: string | null; valor_centavos: number | null; pago_em: string | null;
  /** O provedor do pagamento começado (nulo: nenhum começado, ou o banco sem a migration da PicPay). */
  provedor: ProvedorDoSite | null;
  /** A PicPay está ligada (o worker falou com ela nos últimos 5 minutos). */
  picpay_disponivel: boolean;
  /** O Pix copia e cola da PicPay e até quando vale: só com o pagamento aguardando e o QR no prazo. */
  pix: string | null; pix_expira_em: string | null;
};
export const SEM_PAGAMENTO: PagamentoDoPedido = {
  disponivel: false, situacao: null, link: null, valor_centavos: null, pago_em: null, provedor: null, picpay_disponivel: false, pix: null, pix_expira_em: null,
};
const dataOuNula = (v: unknown) => (typeof v === "string" && !Number.isNaN(Date.parse(v)) ? v : null);
/**
 * O bloco do pagamento na visão do pedido, com rigor: forma estranha (ou o banco ainda sem a migration) é "não disponível".
 * O link (da Asaas) só vale com https e com o pagamento aguardando; o QR da PicPay, só aguardando, com o copia e cola em
 * texto visível (de 20 a 600 caracteres, como o banco guarda) e a validade.
 */
export function lerPagamentoDoPedido(v: unknown): PagamentoDoPedido {
  if (!v || typeof v !== "object" || Array.isArray(v)) return SEM_PAGAMENTO;
  const p = v as Record<string, unknown>;
  const situacao = (SITUACOES_DO_PAGAMENTO as readonly unknown[]).includes(p.situacao) ? p.situacao as SituacaoDoPagamento : null;
  const provedor = (PROVEDORES_DO_SITE as readonly unknown[]).includes(p.provedor) ? p.provedor as ProvedorDoSite : null;
  const qr = provedor === "picpay" && situacao === "aguardando" && typeof p.pix === "string" && /^[ -~]{20,600}$/.test(p.pix)
    && dataOuNula(p.pix_expira_em) !== null;
  return {
    disponivel: p.disponivel === true, situacao,
    link: provedor !== "picpay" && situacao === "aguardando" && typeof p.link === "string" && /^https:\/\/\S{1,490}$/.test(p.link) ? p.link : null,
    valor_centavos: Number.isSafeInteger(p.valor_centavos) && (p.valor_centavos as number) > 0 ? p.valor_centavos as number : null,
    pago_em: dataOuNula(p.pago_em),
    provedor, picpay_disponivel: p.picpay_disponivel === true,
    pix: qr ? p.pix as string : null, pix_expira_em: qr ? p.pix_expira_em as string : null,
  };
}
/** O QR da PicPay vale até o pedido vencer: com menos de 5 minutos de prazo, o banco recusa (OR050) e o botão não aparece. */
export const FOLGA_DA_PICPAY_MS = 5 * 60_000;
/**
 * As formas de pagar o pedido pelo site agora, a Asaas primeiro: cada uma só ligada, com o pedido reservado e no prazo e
 * nenhum pagamento começado. Sem a PicPay ligada (sem as chaves no servidor), ela não aparece.
 */
export function formasDePagarPeloSite(pedido: PedidoDoSite, agora: number): ProvedorDoSite[] {
  const pg = pedido.pagamento;
  if (pedido.convites_verificados !== true || pg.situacao !== null || pedido.situacao !== "reservado") return [];
  const vence = Date.parse(pedido.expira_em);
  const formas: ProvedorDoSite[] = [];
  if (pg.disponivel && vence > agora) formas.push("asaas");
  if (pg.picpay_disponivel && vence > agora + FOLGA_DA_PICPAY_MS) formas.push("picpay");
  return formas;
}
/** Dá para pedir o Pix agora, por alguma das formas ligadas. */
export const podePagarPeloSite = (pedido: PedidoDoSite, agora: number) => formasDePagarPeloSite(pedido, agora).length > 0;
const SITUACOES_DO_PEDIDO = ["reservado", "vencido", "atendido", "cancelado"] as const;
/** A resposta do banco (loja_pedir, loja_pedido_consultar) com rigor: forma estranha é nula. */
export function lerPedidoDoSite(v: unknown): PedidoDoSite | null {
  if (!v || typeof v !== "object" || Array.isArray(v)) return null;
  const p = v as Record<string, unknown>;
  const loja = p.loja as Record<string, unknown> | null | undefined;
  const itens = p.itens;
  if (typeof p.codigo !== "string" || !/^[A-HJ-NP-Z2-9]{6}$/.test(p.codigo) || !(SITUACOES_DO_PEDIDO as readonly unknown[]).includes(p.situacao)
    || typeof p.expira_em !== "string" || !Number.isSafeInteger(p.total_centavos) || !Number.isSafeInteger(p.unidades)
    || !Array.isArray(itens) || !loja || typeof loja.nome !== "string") return null;
  const lidos = itens.map((x) => {
    const i = x as Record<string, unknown>;
    return typeof i?.produto === "string" && Number.isSafeInteger(i.preco_centavos)
      ? { produto: i.produto, variacao: typeof i.variacao === "string" ? i.variacao : "", preco_centavos: i.preco_centavos as number } : null;
  });
  if (lidos.some((x) => x === null)) return null;
  const pagamento = lerPagamentoDoPedido(p.pagamento);
  const bruto = p.pagamento;
  const situacaoValida = bruto !== null && typeof bruto === "object" && !Array.isArray(bruto)
    && ((bruto as Record<string, unknown>).situacao === null || (SITUACOES_DO_PAGAMENTO as readonly unknown[]).includes((bruto as Record<string, unknown>).situacao));
  return {
    codigo: p.codigo, situacao: p.situacao as PedidoDoSite["situacao"], expira_em: p.expira_em, total_centavos: p.total_centavos as number,
    unidades: p.unidades as number, itens: lidos as PedidoDoSite["itens"],
    loja: { nome: loja.nome, endereco: typeof loja.endereco === "string" ? loja.endereco : null, cidade: typeof loja.cidade === "string" ? loja.cidade : null },
    pagamento, convites_verificados: p.convites_verificados === true && situacaoValida,
  };
}

/** O nome do item como o cliente o reconhece: o produto e, quando diz algo a mais, a variação (sem repetir o nome). */
export const nomeDoItem = (produto: string, variacao: string) => (variacao && variacao !== produto ? `${produto} · ${variacao}` : produto);

/** O código do pedido digitado (6 letras e números, sem os que se confundem), em maiúsculas; outro, nulo. */
export function codigoDoPedido(valor: unknown): string | null {
  if (typeof valor !== "string") return null;
  const v = valor.trim().toUpperCase();
  return /^[A-HJ-NP-Z2-9]{6}$/.test(v) ? v : null;
}

export const ERROS_DO_PEDIDO = {
  vazio: "O carrinho está vazio: escolha um produto e uma loja.",
  // J09 (27/12): o formulário era de outra versão do carrinho (mudou em outra aba, ou carrinho antigo sem chave).
  revisao: "Seu carrinho foi atualizado: confira os itens e toque em reservar de novo.",
  dados: "Confira o nome (de 2 a 80 letras) e o WhatsApp com DDD (11 números).",
  aceite: "Para reservar, marque que concorda com o uso do nome e do WhatsApp para este pedido.",
  limite_whatsapp: "Este WhatsApp já tem 2 reservas ou pedidos ativos. Retire um deles na loja ou espere vencer.",
  limite_loja: "Muitas reservas nesta loja agora. Tente de novo daqui a pouco.",
  limite_rede: "Muitos pedidos seguidos deste aparelho. Tente de novo mais tarde.",
  sem_estoque: "Um dos itens acabou nesta loja agora: tire-o do carrinho ou escolha outra loja. Nada ficou reservado.",
  indisponivel: "Um dos itens não está mais à venda nesta loja: tire-o do carrinho. Nada ficou reservado.",
  loja_fechada: "Esta loja não está vendendo pelo site agora: escolha outra loja. Nada ficou reservado.",
  repetido: "Este pedido já foi feito com outros dados. Recarregue a página e tente de novo.",
  sem_pedido: "O pedido pelo site ainda não está disponível. Enquanto isso, reserve um item por vez.",
  falha: "Não deu para reservar agora. Tente de novo em instantes.",
} as const;
export type ErroDoPedido = keyof typeof ERROS_DO_PEDIDO;

/** A recusa do banco (public.loja_pedir) pelo código. */
export function erroDoPedido(erro: { code?: string } | null | undefined): ErroDoPedido {
  switch (erro?.code) {
    case "22023": return "dados";
    case "OR034": return "limite_whatsapp";
    case "OR035": return "limite_loja";
    case "OR001": return "sem_estoque";
    case "OR036": return "indisponivel";
    case "OR038": case "OR043": return "loja_fechada";
    case "OR004": return "repetido";
    case "PGRST202": case "42883": return "sem_pedido";
    default: return "falha";
  }
}

/** Uma linha do carrinho, com o que o visitante vê: o produto, a variação, a loja, o preço do balcão e o estoque. */
export type LinhaDoCarrinho = { indice: number; produto: string; variante: string; nome: string; variacao: string; preco_centavos: number; disponivel: boolean };
/**
 * As linhas do carrinho pelo detalhe de cada produto (public.loja_produto). O item que saiu do site, a variação que não
 * existe mais ou a loja que não vende mais o produto não vira linha: volta em "fora", para a tela pedir que saia.
 */
export function linhasDoCarrinho(c: Carrinho, detalhes: ReadonlyMap<string, { nome: string; variantes: { id: string; nome: string; lojas: { id: string; nome: string; preco_centavos: number; disponibilidade: string }[] }[] }>):
  { linhas: LinhaDoCarrinho[]; fora: number[]; loja: string | null } {
  const linhas: LinhaDoCarrinho[] = [];
  const fora: number[] = [];
  const unidadesPorVariante = new Map<string, number>();
  let loja: string | null = null;
  c.itens.forEach((item, indice) => {
    const produto = detalhes.get(item.produto);
    const variante = produto?.variantes.find((v) => v.id === item.variante);
    const oferta = variante?.lojas.find((l) => l.id === c.loja);
    if (!produto || !variante || !oferta) {
      fora.push(indice);
      return;
    }
    loja = oferta.nome;
    const quantidade = (unidadesPorVariante.get(item.variante) ?? 0) + 1;
    unidadesPorVariante.set(item.variante, quantidade);
    // loja_produto anuncia “últimas unidades” quando restam uma ou duas. O banco confirma o saldo exato ao reservar.
    const disponivel = oferta.disponibilidade === "disponivel" || (oferta.disponibilidade === "ultimas_unidades" && quantidade <= 2);
    linhas.push({ indice, produto: item.produto, variante: item.variante, nome: produto.nome, variacao: variante.nome, preco_centavos: oferta.preco_centavos, disponivel });
  });
  return { linhas, fora, loja };
}
