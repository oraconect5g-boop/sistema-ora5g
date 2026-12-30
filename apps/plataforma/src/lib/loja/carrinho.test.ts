// O carrinho do site (lote ONLINE-d; ADR-023): o cookie lido com rigor, uma loja só, até 3 unidades. Identificadores FICTÍCIOS.
import { describe, expect, it } from "vitest";

import {
  CARRINHO_VAZIO, codigoDoPedido, comOItem, erroDoPedido, ERROS_DO_PEDIDO, escreverCarrinho, FOLGA_DA_PICPAY_MS, formasDePagarPeloSite, lerCarrinho,
  lerPedidoDoSite, nomeDoItem, podePagarPeloSite, SEM_PAGAMENTO, semOItem, type PedidoDoSite,
} from "./carrinho";

const LOJA_A = "00000000-0000-4000-8000-0000000000a1";
const LOJA_B = "00000000-0000-4000-8000-0000000000a2";
const P = "00000000-0000-4000-8000-0000000000b1";
const CAPA = "00000000-0000-4000-8000-0000000000c1";
const GALAXY = "00000000-0000-4000-8000-0000000000c2";

describe("o carrinho", () => {
  it("vai e volta pelo cookie; forma estranha vira carrinho vazio", () => {
    const c = { loja: LOJA_A, itens: [{ produto: P, variante: CAPA }, { produto: P, variante: GALAXY }] };
    expect(lerCarrinho(escreverCarrinho(c))).toEqual(c);
    for (const ruim of [undefined, "", "{", "[]", JSON.stringify({ l: "x", i: [[P, CAPA]] }), JSON.stringify({ l: LOJA_A, i: [] }),
      JSON.stringify({ l: LOJA_A, i: [[P, CAPA], [P, CAPA], [P, CAPA], [P, CAPA]] }), JSON.stringify({ l: LOJA_A, i: [[P, "1 or 1=1"]] }), "x".repeat(601)]) {
      expect(lerCarrinho(ruim), String(ruim).slice(0, 40)).toEqual(CARRINHO_VAZIO);
    }
  });

  it("uma loja só e até 3 unidades: o item de outra loja pede a troca; cheio, nada muda", () => {
    let c = comOItem(CARRINHO_VAZIO, LOJA_A, { produto: P, variante: CAPA }).carrinho;
    c = comOItem(c, LOJA_A, { produto: P, variante: CAPA }).carrinho;
    expect(comOItem(c, LOJA_B, { produto: P, variante: GALAXY })).toEqual({ carrinho: c, problema: "outra_loja" });
    expect(comOItem(c, LOJA_B, { produto: P, variante: GALAXY }, true)).toEqual({ carrinho: { loja: LOJA_B, itens: [{ produto: P, variante: GALAXY }] }, problema: null });
    c = comOItem(c, LOJA_A, { produto: P, variante: GALAXY }).carrinho;
    expect(c.itens).toHaveLength(3);
    expect(comOItem(c, LOJA_A, { produto: P, variante: CAPA })).toEqual({ carrinho: c, problema: "cheio" });
    expect(semOItem(c, 1).itens.map((i) => i.variante)).toEqual([CAPA, GALAXY]);
    expect(semOItem(semOItem(semOItem(c, 0), 0), 0)).toEqual(CARRINHO_VAZIO);
    expect(semOItem(c, 9)).toBe(c);
  });
});

describe("o pedido do site", () => {
  const pedido = {
    convites_verificados: true, codigo: "ABC234", situacao: "reservado", expira_em: "2026-11-19T03:00:00Z", total_centavos: 165_700, unidades: 2,
    itens: [{ produto: "Capa", variacao: "Azul", preco_centavos: 7_900 }, { produto: "Galaxy A15", variacao: "128 GB", preco_centavos: 157_800 }],
    loja: { nome: "Santa Cândida", endereco: null, cidade: "Curitiba" },
  };
  it("lê a resposta do banco com rigor; o código digitado em maiúsculas", () => {
    expect(lerPedidoDoSite(pedido)).toMatchObject({ codigo: "ABC234", unidades: 2, loja: { nome: "Santa Cândida", endereco: null } });
    for (const ruim of [null, [], { ...pedido, codigo: "abc" }, { ...pedido, situacao: "pago" }, { ...pedido, itens: [{ produto: 1 }] }, { ...pedido, loja: null }]) {
      expect(lerPedidoDoSite(ruim), JSON.stringify(ruim)?.slice(0, 60)).toBeNull();
    }
    expect([codigoDoPedido(" abc234 "), codigoDoPedido("ABC10I"), codigoDoPedido(7)]).toEqual(["ABC234", null, null]);
    // O item no pedido: o produto e a variação, sem repetir o nome quando a variação só repete o produto.
    expect([nomeDoItem("Capa de silicone", "Azul"), nomeDoItem("Capa de proteção", "Capa de proteção"), nomeDoItem("Cabo", "")]).toEqual(["Capa de silicone · Azul", "Capa de proteção", "Cabo"]);
  });

  it("o pagamento pelo site (PAY-014a): sem o bloco (banco sem a migration), não disponível; o link só com https e aguardando; pagar só reservado, no prazo e sem pagamento começado", () => {
    expect(lerPedidoDoSite(pedido)?.pagamento).toEqual(SEM_PAGAMENTO);
    const comPix = (pg: Record<string, unknown>) =>
      lerPedidoDoSite({ ...pedido, pagamento: { disponivel: true, situacao: null, link: null, valor_centavos: null, pago_em: null, ...pg } })?.pagamento;
    expect(comPix({ situacao: "aguardando", link: "https://sandbox.asaas.com/c/1", valor_centavos: 165_700 }))
      .toEqual({ disponivel: true, situacao: "aguardando", link: "https://sandbox.asaas.com/c/1", valor_centavos: 165_700, pago_em: null,
        provedor: null, picpay_disponivel: false, pix: null, pix_expira_em: null });
    expect(comPix({ situacao: "aguardando", link: "http://inseguro.invalid/c/1" })?.link).toBeNull();
    expect(comPix({ situacao: "pago", link: "https://sandbox.asaas.com/c/1", pago_em: "2026-11-24T15:00:00Z" })).toMatchObject({ situacao: "pago", link: null, pago_em: "2026-11-24T15:00:00Z" });
    expect(comPix({ situacao: "outra", valor_centavos: -1, pago_em: "ontem" })).toMatchObject({ situacao: null, valor_centavos: null, pago_em: null });
    expect(comPix({ disponivel: "sim" })?.disponivel).toBe(false);
    const lido = lerPedidoDoSite({ ...pedido, pagamento: { disponivel: true, situacao: null } }) as PedidoDoSite;
    const antes = Date.parse(pedido.expira_em) - 1;
    expect(podePagarPeloSite(lido, antes)).toBe(true);
    for (const convites_verificados of [undefined, null, 1, "true", false]) {
      const semProva = lerPedidoDoSite({ ...pedido, convites_verificados, pagamento: { disponivel: true, situacao: null } })!;
      expect(semProva.convites_verificados).toBe(false);
      expect(formasDePagarPeloSite(semProva, antes)).toEqual([]);
    }
    expect(lerPedidoDoSite({ ...pedido, pagamento: { disponivel: true, situacao: "outra" } })?.convites_verificados).toBe(false);
    expect(podePagarPeloSite(lido, Date.parse(pedido.expira_em))).toBe(false);
    expect(podePagarPeloSite({ ...lido, situacao: "atendido" }, antes)).toBe(false);
    expect(podePagarPeloSite({ ...lido, pagamento: { ...lido.pagamento, situacao: "falhou" } }, antes)).toBe(false);
    expect(podePagarPeloSite({ ...lido, pagamento: { ...lido.pagamento, disponivel: false } }, antes)).toBe(false);
  });

  it("a PicPay (03/12/2026): ligada só com picpay_disponivel true; o QR só aguardando, com o copia e cola e a validade; o link nunca vale para ela", () => {
    const comPix = (pg: Record<string, unknown>) =>
      lerPedidoDoSite({ ...pedido, pagamento: { disponivel: false, situacao: null, link: null, valor_centavos: null, pago_em: null, ...pg } })?.pagamento;
    const PIX = "00020101021226ficticio-do-teste-5204000053039865802BR6304ABCD";
    expect(comPix({ picpay_disponivel: true })).toMatchObject({ disponivel: false, picpay_disponivel: true, provedor: null, pix: null });
    for (const ruim of ["sim", 1, null]) expect(comPix({ picpay_disponivel: ruim })?.picpay_disponivel, String(ruim)).toBe(false);
    const aguardando = { provedor: "picpay", situacao: "aguardando", valor_centavos: 165_700, pix: PIX, pix_expira_em: "2026-11-19T03:00:00Z" };
    expect(comPix(aguardando)).toMatchObject({ provedor: "picpay", situacao: "aguardando", pix: PIX, pix_expira_em: "2026-11-19T03:00:00Z", link: null });
    expect(comPix({ ...aguardando, link: "https://picpay.invalid/c/1" })?.link).toBeNull();
    for (const [campo, valor] of [["pix", "curto"], ["pix", `${PIX}\n`], ["pix", "x".repeat(601)], ["pix_expira_em", "amanhã"], ["situacao", "pago"], ["provedor", "outro"]] as const) {
      expect(comPix({ ...aguardando, [campo]: valor }), `${campo}=${valor}`).toMatchObject({ pix: null, pix_expira_em: null });
    }
    expect(comPix({ ...aguardando, provedor: "outro" })?.provedor).toBeNull();
  });

  it("as formas de pagar agora: a Asaas primeiro; a PicPay só ligada e com mais de 5 minutos de prazo; nenhuma com pagamento começado", () => {
    const lido = (pg: Record<string, unknown>, mais: Record<string, unknown> = {}) =>
      lerPedidoDoSite({ ...pedido, ...mais, pagamento: { disponivel: false, situacao: null, ...pg } }) as PedidoDoSite;
    const antes = Date.parse(pedido.expira_em) - 10 * 60_000;
    expect(formasDePagarPeloSite(lido({}), antes)).toEqual([]);
    expect(podePagarPeloSite(lido({}), antes)).toBe(false);
    expect(formasDePagarPeloSite(lido({ disponivel: true }), antes)).toEqual(["asaas"]);
    expect(formasDePagarPeloSite(lido({ picpay_disponivel: true }), antes)).toEqual(["picpay"]);
    expect(formasDePagarPeloSite(lido({ disponivel: true, picpay_disponivel: true }), antes)).toEqual(["asaas", "picpay"]);
    expect(podePagarPeloSite(lido({ picpay_disponivel: true }), antes)).toBe(true);
    // Com 5 minutos ou menos de prazo, o banco recusa a PicPay (OR050): o botão dela some; o da Asaas fica até o fim.
    const quase = Date.parse(pedido.expira_em) - FOLGA_DA_PICPAY_MS;
    expect(formasDePagarPeloSite(lido({ disponivel: true, picpay_disponivel: true }), quase)).toEqual(["asaas"]);
    expect(formasDePagarPeloSite(lido({ disponivel: true, picpay_disponivel: true, situacao: "criando", provedor: "picpay" }), antes)).toEqual([]);
    expect(formasDePagarPeloSite(lido({ disponivel: true, picpay_disponivel: true }, { situacao: "vencido" }), antes)).toEqual([]);
  });

  it("cada recusa do banco ao pedido vira uma mensagem que existe", () => {
    const casos = [["22023", "dados"], ["OR034", "limite_whatsapp"], ["OR035", "limite_loja"], ["OR001", "sem_estoque"], ["OR036", "indisponivel"],
      ["OR038", "loja_fechada"], ["OR043", "loja_fechada"], ["OR004", "repetido"], ["PGRST202", "sem_pedido"], ["42883", "sem_pedido"], ["57014", "falha"]] as const;
    for (const [code, erro] of casos) {
      expect(erroDoPedido({ code }), code).toBe(erro);
      expect(Object.hasOwn(ERROS_DO_PEDIDO, erro)).toBe(true);
    }
    expect(erroDoPedido(null)).toBe("falha");
  });
});
