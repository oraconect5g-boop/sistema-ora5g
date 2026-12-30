import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { LinhaNaTela, OpcaoDeMeio } from "../../lib/vendas/formas-de-pagamento";
import { FormasDePagamento } from "./FormasDePagamento";

const cenario = vi.hoisted(() => ({ estados: [] as unknown[] }));
vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  useState: (inicial: unknown) => [cenario.estados.shift() ?? inicial, vi.fn()],
}));

const credito: OpcaoDeMeio = { meio: "credito_manual", nome: "Crédito na maquininha", financeira: false,
  comprovante: false, maximoDeParcelas: 18, provedor: null, aceitaTroco: false, podeSerEntrada: true };
const linha: LinhaNaTela = { chave: 1, meio: "credito_manual", valor: "80,00", parcelas: "1", comprovante: "", provedor: "picpay", terminal: "", entrada: false };

function tela(mudanca: Partial<LinhaNaTela> = {}, opcao: OpcaoDeMeio = credito) {
  cenario.estados = [[{ ...linha, meio: opcao.meio, ...mudanca }], false, 2];
  return renderToStaticMarkup(FormasDePagamento({ total: 8000, valorDosCelulares: 0, opcoes: [opcao] }));
}
/** 29/12 (o proprietário): a loja só escolhe a forma e o valor; nada disto pode voltar à tela da maquininha. */
const DISPENSADOS = ["NSU", "omprovante", "Bandeira", "pagamento_1_bandeira_cartao", "Terminal", "pagamento_1_terminal", "Origem", "Mercado Pago", "PagBank"];

beforeEach(() => { cenario.estados = []; });
describe("a maquininha no PDV é só a forma de pagamento", () => {
  it("crédito: valor e parcelas até 18x, lançado na PicPay, sem NSU, bandeira nem máquina", () => {
    const html = tela();
    expect(html).toContain('name="pagamento_1_meio" value="cartao_picpay"');
    expect(html).toContain('name="pagamento_1_modalidade_cartao" value="credito"');
    expect(html).toContain('value="18"');
    expect(html).not.toContain('value="19"');
    for (const campo of DISPENSADOS) expect(html, campo).not.toContain(campo);
  });
  it("débito: só à vista; Pix: só o valor", () => {
    const debito = tela({}, { ...credito, meio: "debito_manual", nome: "Débito na maquininha", maximoDeParcelas: 1 });
    expect(debito).toContain('name="pagamento_1_modalidade_cartao" value="debito"');
    expect(debito).not.toContain('value="2"');
    const pix = tela({}, { ...credito, meio: "pix_maquininha", nome: "Pix na maquininha", maximoDeParcelas: null });
    expect(pix).toContain('name="pagamento_1_meio" value="pix_picpay"');
    expect(pix).not.toContain("pagamento_1_parcelas");
    for (const campo of DISPENSADOS) { expect(debito, campo).not.toContain(campo); expect(pix, campo).not.toContain(campo); }
  });
  it("exige o total da maquininha a partir de 13x e informa o acréscimo fora da venda", () => {
    expect(tela({ parcelas: "12" })).not.toContain("total_maquininha");
    const html = tela({ parcelas: "13", totalNaMaquininha: "84,00" });
    expect(html).toContain("com juros do cliente");
    expect(html).toMatch(/<input[^>]+required=""[^>]+name="pagamento_1_total_maquininha"|<input[^>]+name="pagamento_1_total_maquininha"[^>]+required=""/);
    expect(html).toContain("4,00 (não altera a venda)");
  });
  it("Pix direto continua separado e com o código do Pix", () => {
    const direto = tela({}, { ...credito, meio: "pix_direto", nome: "Pix direto", comprovante: true, maximoDeParcelas: null });
    expect(direto).toContain('name="pagamento_1_meio" value="pix_direto"');
    expect(direto).toContain("Comprovante (código do Pix)");
  });
});
