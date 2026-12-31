// O Pix do pedido na tela do visitante (lote PAY-014a; ADR-025), renderizado no servidor (o useEffect da espera não roda
// aqui): cada situação do pagamento mostra o que deve. Dados fictícios; o link é do sandbox, de mentira.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import { lerPedidoDoSite, type PagamentoDoPedido as Pagamento, type PedidoDoSite } from "../../../lib/loja/carrinho";
import type { ErroDoPagamento } from "./acoes";
import { PedidoDoSiteNaTela, TelaDoPedido } from "./FormularioDoPedido";
import { acompanharRelogio, PagamentoDoPedido, prazoDoPedido, TelaDoPagamento } from "./PagamentoDoPedido";

const AGORA = Date.parse("2026-12-03T23:00:00Z");
const BASE = {
  convites_verificados: true, codigo: "PED234", situacao: "reservado", expira_em: "2099-11-19T03:00:00Z", total_centavos: 15_800, unidades: 2,
  itens: [{ produto: "Capa", variacao: "Azul", preco_centavos: 7_900 }, { produto: "Capa", variacao: "Azul", preco_centavos: 7_900 }],
  loja: { nome: "Santa Cândida", endereco: null, cidade: "Curitiba" },
};
const pedidoCom = (pagamento: Partial<Pagamento>, mais: Record<string, unknown> = {}) =>
  lerPedidoDoSite({ ...BASE, ...mais, pagamento: { disponivel: true, situacao: null, link: null, valor_centavos: null, pago_em: null, ...pagamento } }) as PedidoDoSite;
const props = (pedido: PedidoDoSite, whatsapp: string | null = "41987650001", erro: ErroDoPagamento | null = null, instante = AGORA, enviando = false) =>
  ({ pedido, whatsapp, erro, enviar: () => undefined, enviando, instante });
const tela = (pedido: PedidoDoSite, whatsapp: string | null = "41987650001", erro: ErroDoPagamento | null = null, instante = AGORA, enviando = false) =>
  renderToStaticMarkup(createElement(TelaDoPagamento, { ...props(pedido, whatsapp, erro, instante, enviando), hidratado: true, vezes: 0 })).replace(/<!-- -->/g, "");
const telaPedido = (pedido: PedidoDoSite, feito = false, instante = AGORA, whatsapp: string | null = null) =>
  renderToStaticMarkup(createElement(TelaDoPedido, { pedido, feito, whatsapp,
    prazo: prazoDoPedido(pedido, instante),
    pix: createElement(TelaDoPagamento, { ...props(pedido, whatsapp, null, instante), hidratado: true, vezes: 0 })
  })).replace(/<!-- -->/g, "");

describe("o Pix do pedido na tela (PAY-014a)", () => {
  it("ligado e sem pagamento começado: o botão de pagar com o total, os campos escondidos e a loja como alternativa", () => {
    const html = tela(pedidoCom({}));
    expect(html).toContain("Pagar agora com Pix (R$ 158,00)");
    for (const campo of ['name="codigo" value="PED234"', 'name="whatsapp" value="41987650001"', 'name="acao" value="pagar"']) expect(html, campo).toContain(campo);
    expect(html).toContain("Ou pague na loja, na retirada.");
    expect(html).not.toMatch(/<button[^>]*disabled=""[^>]*>Pagar agora com Pix/);
  });

  it("desligado ou sem o WhatsApp: só o texto da loja, sem botão", () => {
    for (const html of [tela(pedidoCom({ disponivel: false })), tela(pedidoCom({}), null)]) {
      expect(html).toContain("O pagamento é feito na loja, na retirada.");
      expect(html).not.toContain("Pagar agora");
    }
    expect(tela(pedidoCom({}, { situacao: "atendido" }))).not.toContain("O pagamento é feito na loja");
  });

  it("preparando, aguardando com o link (abre em outra aba, sem passar o endereço de volta), pago, estornado e o que não deu certo", () => {
    expect(tela(pedidoCom({ situacao: "criando", valor_centavos: 15_800 }))).toContain("Preparando o Pix...");
    const aguardando = tela(pedidoCom({ situacao: "aguardando", link: "https://sandbox.asaas.com/c/1", valor_centavos: 15_800 }));
    expect(aguardando).toContain('href="https://sandbox.asaas.com/c/1" target="_blank" rel="noopener noreferrer"');
    for (const trecho of ["Pagar R$ 158,00 com Pix", "Já paguei: conferir", 'name="acao" value="ver"']) expect(aguardando, trecho).toContain(trecho);
    const pago = tela(pedidoCom({ situacao: "pago", valor_centavos: 15_800, pago_em: "2026-11-24T15:00:00Z" }));
    for (const trecho of ["Pago pelo site", "R$ 158,00 pagos com Pix em 24/11, 12:00", "Confira a situação do pedido e da desistência antes de combinar a retirada."]) expect(pago.replace(/ /g, " "), trecho).toContain(trecho.replace(/ /g, " "));
    expect(pago).not.toContain("<form");
    expect(tela(pedidoCom({ situacao: "estornado" }))).toContain("O pagamento pelo site foi devolvido (estornado).");
    expect(tela(pedidoCom({ situacao: "falhou" }))).toContain("O pedido precisa de conferência com a loja.");
    expect(tela(pedidoCom({ situacao: "cancelado" }))).toContain("O pedido precisa de conferência com a loja.");
  });

  it("a recusa volta como aviso: a do pagamento desligado e a do pedido que não se paga mais, sem tom de erro", () => {
    expect(tela(pedidoCom({}), "41987650001", "indisponivel")).toContain("O pagamento pelo site não está disponível agora.");
    expect(tela(pedidoCom({}), "41987650001", "nao_pagavel")).toContain("Este pedido não pode mais ser pago pelo site");
    expect(tela(pedidoCom({}), "41987650001", "falha")).toContain("Não deu para falar com o pagamento agora.");
  });
});

describe("a PicPay no pedido (03/12/2026): só aparece ligada", () => {
  const PIX = "00020101021226ficticio-do-teste-5204000053039865802BR6304ABCD";
  it("sem a PicPay ligada (sem as variáveis no servidor), nenhuma palavra dela: nem botão, nem texto", () => {
    for (const html of [tela(pedidoCom({})), tela(pedidoCom({ disponivel: false })), tela(pedidoCom({ disponivel: false, picpay_disponivel: false } as Partial<Pagamento>))]) {
      expect(html).not.toContain("PicPay");
      expect(html).not.toContain("pagar_picpay");
    }
  });

  it("só a PicPay ligada: o botão de sempre, que pede pela PicPay, e o aviso de que o QR aparece aqui", () => {
    const html = tela(pedidoCom({ disponivel: false, picpay_disponivel: true } as Partial<Pagamento>));
    expect(html).toContain("Pagar agora com Pix (R$ 158,00)");
    expect(html).toContain('name="acao" value="pagar_picpay"');
    expect(html).not.toContain('name="acao" value="pagar"');
    expect(html).toContain("O QR Code do Pix aparece aqui mesmo (cobrança feita pela PicPay).");
    // Com 5 minutos ou menos de prazo, o banco recusaria: o botão não aparece.
    expect(tela(pedidoCom({ disponivel: false, picpay_disponivel: true } as Partial<Pagamento>, { expira_em: new Date(AGORA + 4 * 60_000).toISOString() })))
      .not.toContain("pagar_picpay");
  });

  it("as duas ligadas: dois botões, a Asaas primeiro, cada um dizendo onde o Pix aparece", () => {
    const html = tela(pedidoCom({ picpay_disponivel: true } as Partial<Pagamento>));
    const asaas = html.indexOf("Pix pela Asaas, em outra página (R$ 158,00)");
    const picpay = html.indexOf("Pix pela PicPay, aqui mesmo (R$ 158,00)");
    expect(asaas).toBeGreaterThan(-1);
    expect(picpay).toBeGreaterThan(asaas);
    for (const campo of ['name="acao" value="pagar"', 'name="acao" value="pagar_picpay"']) expect(html, campo).toContain(campo);
  });

  it("aguardando pela PicPay: o QR Code desenhado aqui, o copia e cola, o copiar, a validade e o conferir; vencido o QR, confira sem pagar novamente", () => {
    const html = tela(pedidoCom({ provedor: "picpay", situacao: "aguardando", valor_centavos: 15_800, pix: PIX, pix_expira_em: "2026-12-03T23:30:00Z" } as Partial<Pagamento>));
    for (const trecho of ["Pague R$ 158,00 com Pix", 'aria-label="QR Code do Pix do pedido PED234"', "<path d=\"M", PIX, "Copiar o código do Pix",
      "Vale até 03/12, 20:30", "Cobrança feita pela PicPay", "Já paguei: conferir", 'name="acao" value="ver"']) {
      expect(html, trecho).toContain(trecho);
    }
    expect(html).not.toContain("target=\"_blank\"");
    expect(html).not.toMatch(/<button[^>]*disabled=""[^>]*>.*Copiar o código do Pix/);
    const vencido = tela(pedidoCom({ provedor: "picpay", situacao: "aguardando", valor_centavos: 15_800, pix: null, pix_expira_em: null } as Partial<Pagamento>));
    expect(vencido).toContain("O Pix deste pedido não está disponível neste momento.");
    expect(vencido).toContain("não pague novamente");
    expect(vencido).toContain('name="acao" value="ver"');
    expect(vencido).not.toContain("<svg");
    expect(tela(pedidoCom({ provedor: "picpay", situacao: "criando" } as Partial<Pagamento>))).toContain("Preparando o Pix...");
    expect(tela(pedidoCom({ provedor: "picpay", situacao: "pago", valor_centavos: 15_800 } as Partial<Pagamento>))).toContain("Pago pelo site");
  });
});

// T4 (J09, ORA-ONLINE-002): só o pedido reservado convida a retirar ou a pagar; retirado, cancelado ou vencido mostra o
// histórico (código, loja, total) sem convite. Pago ou não pago, nas quatro situações. Dados fictícios, nenhum provedor.
describe("T4: o convite a retirar ou pagar só no pedido reservado", () => {
  const naTela = (pedido: PedidoDoSite, feito = false) =>
    telaPedido(pedido, feito);
  const AGUARDANDO = { situacao: "aguardando", link: "https://sandbox.asaas.com/c/1", valor_centavos: 15_800 } as Partial<Pagamento>;
  const PAGO = { situacao: "pago", valor_centavos: 15_800, pago_em: "2026-11-24T15:00:00Z" } as Partial<Pagamento>;

  it("reservado: sem Pix iniciado mantém a orientação; pago não convida antes de consultar desistência", () => {
    const t = naTela(pedidoCom(PAGO));
    for (const trecho of ["Código do pedido", "Loja do pedido", "Total, pago pelo site", "Pago pelo site"]) expect(t, trecho).toContain(trecho);
    expect(t).not.toMatch(/Mostre este código no balcão|Retire em|mostre o código e retire/i);
    expect(t).toContain("PED234");
    // O estado do Pix (de useActionState) pertence ao pedido. A troca de código remonta a árvore.
    const a = PedidoDoSiteNaTela({ pedido: pedidoCom(PAGO), feito: false, whatsapp: "41987650001" });
    const b = PedidoDoSiteNaTela({ pedido: pedidoCom(PAGO, { codigo: "PED235" }), feito: false, whatsapp: "41987650001" });
    expect(a.key).toBe("PED234");
    expect(b.key).toBe("PED235");
    const semPagamento = naTela(pedidoCom({}));
    for (const trecho of ["Total na loja", "Mostre este código no balcão", "Retire em"]) expect(semPagamento, trecho).toContain(trecho);
  });

  it("retirado, cancelado ou vencido: código e loja ficam, sem convite a retirar nem a pagar", () => {
    for (const situacao of ["atendido", "cancelado", "vencido"]) {
      for (const pagamento of [{}, PAGO, AGUARDANDO, { situacao: "criando" } as Partial<Pagamento>]) {
        for (const feito of [true, false]) {
          const t = naTela(pedidoCom(pagamento, { situacao }), feito);
          expect(t).toContain(`Pedido: ${{atendido: "Retirado na loja", cancelado: "Cancelado", vencido: "Vencido"}[situacao as "atendido" | "cancelado" | "vencido"]}`);
          expect(t).not.toContain("Pedido reservado");
          expect(t).not.toContain("Preparando o Pix");
          expect(t, `${situacao} ${JSON.stringify(pagamento)}`).toContain("PED234");
          expect(t).toContain("Loja do pedido");
          expect(t).toContain("Santa Cândida");
          expect(t).not.toMatch(/Mostre este código no balcão|Retire em|retire\.|Pagar R\$|Pagar agora|Total na loja|Já paguei/);
        }
      }
      expect(naTela(pedidoCom({}, { situacao }))).toContain("Total do pedido");
    }
    expect(naTela(pedidoCom(PAGO, { situacao: "atendido" }))).toContain("Pedido já retirado na loja.");
    expect(naTela(pedidoCom(PAGO, { situacao: "cancelado" }))).toContain("Total, pago pelo site");
  });
});

describe("J09: prazos locais limitam ações mas não inventam situação", () => {
  const pix = "00020101021226ficticio-do-teste-5204000053039865802BR6304ABCD";
  const aguardando = pedidoCom({ provedor: "picpay", situacao: "aguardando", pix, pix_expira_em: "2026-12-03T23:30:00Z" });
  const semPagamentoNovo = (html: string) => {
    expect(html).not.toMatch(/name="acao" value="pagar|Pagar agora|Pague R\$|Pagar R\$|QR Code do Pix|Copiar o código do Pix|pague na loja, na retirada/i);
    expect(html).toContain('name="acao" value="ver"');
  };
  it("oculta QR, cópia e novo pagamento no instante do fim do QR, mesmo com a reserva ainda válida", () => {
    const limite = Date.parse("2026-12-03T23:30:00Z");
    expect(tela(aguardando, "41987650001", null, limite - 1)).toContain(pix);
    for (const instante of [limite, limite + 1, NaN]) {
      const html = tela(aguardando, "41987650001", null, instante);
      semPagamentoNovo(html);
      expect(html).not.toContain(pix);
      expect(html).toContain("não pague novamente");
    }
    expect(prazoDoPedido(aguardando, limite)).toMatchObject({ reserva: true, pix: false, retirar: false });
  });
  it("oculta link Asaas, preparação e retirada quando passa o prazo da reserva; não declara cancelado", () => {
    const limite = Date.parse("2026-12-03T23:30:00Z");
    for (const pagamento of [{ situacao: "aguardando", link: "https://sandbox.asaas.com/c/1" }, { situacao: "criando" }, {}] as Partial<Pagamento>[]) {
      const pedido = pedidoCom(pagamento, { expira_em: new Date(limite).toISOString() });
      const html = tela(pedido, "41987650001", null, limite);
      semPagamentoNovo(html);
      expect(html).not.toContain("Preparando o Pix...");
      expect(html).not.toContain("sandbox.asaas.com");
      expect(html).toContain("O prazo informado do pedido passou.");
      expect(prazoDoPedido(pedido, limite - 1).reserva).toBe(true);
      expect(prazoDoPedido(pedido, limite).reserva).toBe(false);
    }
  });
  it("enquanto prepara ou espera pagamento, mostra total do pedido e não induz retirada na loja", () => {
    for (const pagamento of [{ situacao: "criando" }, { situacao: "aguardando", link: "https://sandbox.asaas.com/c/1" }] as Partial<Pagamento>[]) {
      for (const feito of [false, true]) {
        const html = telaPedido(pedidoCom(pagamento), feito);
        expect(html).toContain("Total do pedido");
        expect(html).not.toMatch(/Total na loja|Retire em|Mostre este código no balcão|pague na loja, na retirada/i);
      }
    }
    const enviando = tela(pedidoCom({}), "41987650001", null, AGORA, true);
    expect(enviando).toContain("Conferindo situação...");
    expect(enviando).not.toMatch(/Pagar agora|pague na loja, na retirada/i);
  });
  it("preserva pagamento tardio e status efetivo; sem título verde ou convite a retirada/novo pagamento", () => {
    for (const situacao of ["reservado", "vencido", "cancelado"]) {
      const pedido = pedidoCom({ situacao: "pago", pago_em: "2026-12-03T23:30:00Z" }, { situacao, expira_em: "2020-01-01T00:00:00Z" });
      for (const feito of [true, false]) {
        const html = telaPedido(pedido, feito);
        expect(html).toContain("Pago pelo site");
        expect(html).toContain("Total, pago pelo site");
        expect(html).not.toMatch(/Pedido reservado|Retire em|Mostre este código no balcão|Pagar agora|estornado/i);
        expect(html).toContain(situacao === "reservado" ? "Pedido: Reservado (última situação consultada)" : situacao === "vencido" ? "Pedido: Vencido" : "Pedido: Cancelado");
      }
    }
  });
  it("em caso de data inválida, exibe informação e não quebra; erro de ação conserva consulta segura", () => {
    const pedido = pedidoCom({}, { expira_em: "inválida" });
    const html = telaPedido(pedido, true);
    expect(html).toContain("Prazo não disponível");
    expect(html).not.toContain("Retire em");
    semPagamentoNovo(tela(pedido));
    semPagamentoNovo(tela(pedidoCom({}), "41987650001", "falha"));
    expect(prazoDoPedido(pedidoCom({}), AGORA, false).retirar).toBe(false);
  });
  it("atualiza relógio por tick, foco, pageshow e visibilidade, e remove todos ao desmontar", () => {
    vi.useFakeTimers();
    const janela = Object.assign(new EventTarget(), { setInterval, clearInterval });
    const documento = new EventTarget();
    vi.stubGlobal("window", janela);
    vi.stubGlobal("document", documento);
    try {
      vi.setSystemTime(AGORA);
      const lidos: boolean[] = [];
      const parar = acompanharRelogio(() => lidos.push(prazoDoPedido(aguardando, Date.now()).pix));
      vi.advanceTimersByTime(1_000);
      expect(lidos).toEqual([true]);
      vi.setSystemTime(Date.parse("2026-12-03T23:30:00Z"));
      janela.dispatchEvent(new Event("focus"));
      janela.dispatchEvent(new Event("pageshow"));
      documento.dispatchEvent(new Event("visibilitychange"));
      expect(lidos).toEqual([true, false, false, false]);
      parar();
      vi.advanceTimersByTime(2_000);
      janela.dispatchEvent(new Event("focus"));
      janela.dispatchEvent(new Event("pageshow"));
      documento.dispatchEvent(new Event("visibilitychange"));
      expect(lidos).toHaveLength(4);
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.unstubAllGlobals();
      vi.useRealTimers();
    }
  });
});

describe("J09 revisão: sem convite sem prova e sem ação de pagamento antes da hidratação", () => {
  const pix = "00020101021226ficticio-do-teste-5204000053039865802BR6304ABCD";
  const semConvite = (html: string) => {
    expect(html).not.toMatch(/Pagar agora|Pagar R\$|Pague R\$|name="acao" value="pagar|Mostre este código no balcão|Retire em|Total na loja|QR Code do Pix|Copiar o código do Pix|pague na loja, na retirada|mostre o código e retire/i);
  };
  it("não oferece segundo pagamento nem retirada quando o pagamento falhou/cancelou, mesmo com reserva ativa", () => {
    for (const situacao of ["falhou", "cancelado"] as const) {
      for (const convites_verificados of [false, true]) {
        const pedido = pedidoCom({ situacao }, { convites_verificados });
        expect(prazoDoPedido(pedido, AGORA).retirar).toBe(false);
        const html = telaPedido(pedido, true, AGORA, "41987650001");
        semConvite(html);
        expect(html).toContain("não pague novamente");
        expect(html).toContain('name="acao" value="ver"');
      }
    }
  });
  it("reserva sem prova ou divergência conserva pagamento confirmado mas não convida a retirar/pagar", () => {
    for (const flag of [undefined, null, "true", 1, false]) {
      for (const pagamento of [{}, { situacao: "pago" }, { situacao: "aguardando", provedor: "picpay", pix, pix_expira_em: "2026-12-03T23:30:00Z" }] as Partial<Pagamento>[]) {
        const pedido = pedidoCom(pagamento, { convites_verificados: flag });
        expect(pedido.convites_verificados).toBe(false);
        const html = telaPedido(pedido, true, AGORA, "41987650001");
        semConvite(html);
        expect(html).not.toContain(pix);
        expect(html).toContain('name="acao" value="ver"');
        if (pagamento.situacao === "pago") expect(html).toContain("Pago pelo site");
      }
    }
    const semPagamento = telaPedido(pedidoCom({}), true);
    expect(semPagamento).toContain("Retire em");
    expect(semPagamento).toContain("Mostre este código no balcão");
    const pago = telaPedido(pedidoCom({ situacao: "pago" }), true);
    semConvite(pago);
    for (const trecho of ["PED234", "Código do pedido", "Loja do pedido", "Total, pago pelo site", "Pago pelo site",
      "Confira a situação do pedido e da desistência antes de combinar a retirada."]) expect(pago, trecho).toContain(trecho);
  });
  it("SSR real sem JS nunca gera href, SVG/QR, texto Pix/textarea, copiar ou form de nova cobrança; após hidratação só prazo válido", () => {
    const link = "https://sandbox.asaas.com/c/1";
    for (const pagamento of [{}, { situacao: "aguardando", link } as const,
      { situacao: "aguardando", provedor: "picpay", pix, pix_expira_em: "2026-12-03T23:30:00Z" } as const]) {
      const pedido = pedidoCom(pagamento);
      for (const html of [
        renderToStaticMarkup(createElement(PagamentoDoPedido, props(pedido))),
        renderToStaticMarkup(createElement(PedidoDoSiteNaTela, { pedido, feito: true, whatsapp: "41987650001" }))
      ]) {
        expect(html).not.toContain(link);
        expect(html).not.toContain(pix);
        expect(html).not.toContain("<textarea");
        expect(html).not.toMatch(/name="acao" value="pagar|QR Code do Pix|Copiar o código do Pix/);
      }
      const apos = tela(pedido);
      if ("link" in pagamento) expect(apos).toContain(link);
      if ("pix" in pagamento) expect(apos).toContain(pix);
      const expirado = tela(pedido, "41987650001", null, NaN);
      expect(expirado).not.toContain(link);
      expect(expirado).not.toContain(pix);
      semConvite(expirado);
    }
  });
});
