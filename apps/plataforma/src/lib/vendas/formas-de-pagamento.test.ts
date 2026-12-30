// PDV-c (pedido do proprietário de 18/11): as regras puras das formas de pagamento por botão (o componente do navegador
// usa; o servidor e o banco conferem tudo de novo).
import { describe, expect, it } from "vitest";

import { centavosDoTexto, resumoDosPagamentos, textoDosCentavos, valorSugerido, type LinhaNaTela, type OpcaoDeMeio } from "./formas-de-pagamento";

const opcao = (meio: string, extra: Partial<OpcaoDeMeio> = {}): OpcaoDeMeio => ({
  meio, nome: meio, financeira: false, comprovante: false, maximoDeParcelas: null, provedor: null, aceitaTroco: meio === "dinheiro", podeSerEntrada: true, ...extra,
});
const OPCOES = [opcao("dinheiro"), opcao("pix_direto", { comprovante: true }), opcao("payjoy", { financeira: true, maximoDeParcelas: 48, podeSerEntrada: false })];
const linha = (meio: string, valor: string, chave = 1): LinhaNaTela => ({ chave, meio, valor, parcelas: "", comprovante: "", provedor: "picpay", terminal: "", entrada: false });

describe("as formas de pagamento por botão", () => {
  it("lê o valor como o servidor: milhar com ponto, centavos com vírgula; o resto não vale", () => {
    expect(centavosDoTexto("1.299,90")).toBe(129_990);
    expect(centavosDoTexto("1299,9")).toBe(129_990);
    expect(centavosDoTexto("1299")).toBe(129_900);
    expect(centavosDoTexto(" 10,5 ")).toBe(1_050);
    for (const ruim of ["", "1,999", "12.34", "abc", "-5", "1.29,90"]) expect(centavosDoTexto(ruim), ruim).toBeNull();
    expect(textoDosCentavos(129_990)).toBe("1299,90");
  });

  it("o resumo: o lançado, o que falta, o troco só do dinheiro e o que passa sem troco", () => {
    expect(resumoDosPagamentos(10_000, [linha("dinheiro", "50,00")], OPCOES)).toMatchObject({ lancado: 5_000, falta: 5_000, troco: 0, sobraSemTroco: 0 });
    expect(resumoDosPagamentos(10_000, [linha("dinheiro", "120,00")], OPCOES)).toMatchObject({ falta: 0, troco: 2_000, sobraSemTroco: 0 });
    expect(resumoDosPagamentos(10_000, [linha("pix_direto", "120,00")], OPCOES)).toMatchObject({ troco: 0, sobraSemTroco: 2_000 });
    expect(resumoDosPagamentos(10_000, [linha("payjoy", "80,00"), linha("dinheiro", "x", 2)], OPCOES)).toMatchObject({ financiado: 8_000, invalidas: 1 });
  });

  it("limite de bruto inclui juros e confirmado, mas falta e lançado são nominais", () => {
    const l = {...linha("credito_manual","4999999999999,99"), parcelas:"13", bandeira:"visa" as const,totalNaMaquininha:"5000000000000,00"};
    const opcoes = [...OPCOES,opcao("credito_manual")];
    expect(resumoDosPagamentos(999999999999998,[l,{...l,chave:2}],opcoes)).toMatchObject({limiteExcedido:true,lancado:999999999999998,falta:0,troco:0});
    expect(resumoDosPagamentos(999999999999997,[l,{...l,chave:2,valor:"4999999999999,98",totalNaMaquininha:"4999999999999,99"}],opcoes)).toMatchObject({lancado:999999999999997,falta:0,troco:0});
    expect(resumoDosPagamentos(499999999999999,[l],opcoes,500000000000000)).toMatchObject({limiteExcedido:true});
  });
  it("Simp MP: total opcional entra no bruto, não no principal; limite e valor inválido", () => {
    const l={...linha("credito_manual","4999999999999,99"),provedor:"mercado_pago" as const,parcelas:"6",bandeira:"simp" as const,totalNaMaquininha:"5000000000000,00"};
    const opcoes=[...OPCOES,opcao("credito_manual")];
    expect(resumoDosPagamentos(999999999999998,[l,{...l,chave:2}],opcoes)).toMatchObject({limiteExcedido:true,lancado:999999999999998,falta:0,troco:0});
    const noLimite=resumoDosPagamentos(999999999999998,[l,{...l,chave:2,totalNaMaquininha:l.valor}],opcoes);
    expect(noLimite).not.toHaveProperty("limiteExcedido");
    expect(noLimite).toMatchObject({lancado:999999999999998,falta:0,troco:0,invalidas:0});
    for(const v of ["","  ",l.valor]) expect(resumoDosPagamentos(499999999999999,[{...l,totalNaMaquininha:v}],opcoes)).toMatchObject({lancado:499999999999999,invalidas:0});
    for(const v of ["abc","4999999999999,98"]) expect(resumoDosPagamentos(499999999999999,[{...l,totalNaMaquininha:v}],opcoes)).toMatchObject({lancado:499999999999999,invalidas:1});
    expect(resumoDosPagamentos(499999999999999,[l],opcoes,500000000000000)).toMatchObject({limiteExcedido:true});
  });
  it("o valor sugerido: o que falta; na PayJoy e na Aiva, no máximo o valor dos celulares ainda não financiado", () => {
    // Venda de 1.509,00: o celular de 1.499,00 e o chip de 10,00.
    expect(valorSugerido(OPCOES[0] as OpcaoDeMeio, 150_900, 149_900, [], OPCOES)).toBe(150_900);
    expect(valorSugerido(OPCOES[2] as OpcaoDeMeio, 150_900, 149_900, [], OPCOES)).toBe(149_900);
    expect(valorSugerido(OPCOES[2] as OpcaoDeMeio, 150_900, 149_900, [linha("dinheiro", "300,00")], OPCOES)).toBe(120_900);
    expect(valorSugerido(OPCOES[2] as OpcaoDeMeio, 150_900, 149_900, [linha("payjoy", "1.499,00")], OPCOES)).toBe(0);
    expect(valorSugerido(OPCOES[0] as OpcaoDeMeio, 150_900, 149_900, [linha("payjoy", "1.199,00"), linha("dinheiro", "300,00", 2)], OPCOES)).toBe(1_000);
  });
});
