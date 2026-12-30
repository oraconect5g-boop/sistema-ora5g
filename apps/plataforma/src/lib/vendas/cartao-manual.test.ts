import { describe, expect, it } from "vitest";
import { politicaDoCartao } from "./cartao-manual";
import { ERROS_DA_VENDA, erroDoPagamento, lerPagamentos } from "./regras";

const terminal = "00000000-0000-4000-8000-000000000101";
function ler(dados: Record<string, string | null>) {
  const form = new Map(Object.entries({ meio: "cartao_mercado_pago", maquininha_manual: "sim", valor: "50,00", terminal,
    modalidade_cartao: "credito", bandeira_cartao: "visa", comprovante: "NSU-TESTE", ...dados }).map(([k, v]) => [`pagamento_1_${k}`, v]));
  return lerPagamentos({ get: (chave) => form.get(chave) });
}

describe("cartão manual no formulário do PDV", () => {
  it("utiliza a mesma política para limitar as opções da tela", () => {
    expect(politicaDoCartao("picpay", "credito", "visa")).toEqual({ maximo: 18, jurosApartirDe: 13 });
    expect(politicaDoCartao("mercado_pago", "credito", "simp")).toEqual({ maximo: 6, jurosApartirDe: null });
    expect(politicaDoCartao("picpay", "credito", "simp").maximo).toBe(0);
    expect(politicaDoCartao("picpay", "debito", "visa").maximo).toBe(1);
  });
  it("recusa soma bruta acima do limite técnico mesmo com principal dentro", () => {
    const form = new Map<string,string>();
    for (const n of [1,2]) for (const [k,v] of Object.entries({
      meio:"cartao_picpay", maquininha_manual:"sim", valor:"4999999999999,99", comprovante:"NSU-TESTE",
      modalidade_cartao:"credito", bandeira_cartao:"visa", parcelas:"13", total_maquininha:"5000000000000,00",
    })) form.set(`pagamento_${n}_${k}`,v);
    expect(lerPagamentos({get:k=>form.get(k)})).toEqual({ok:false,erro:"limite_tecnico"});
    form.set("pagamento_2_valor","4999999999999,98");
    form.set("pagamento_2_total_maquininha","4999999999999,99");
    expect(lerPagamentos({get:k=>form.get(k)})).toMatchObject({ok:true});
  });
  it("separa da venda o acréscimo informado no terminal", () => {
    expect(ler({ parcelas: "13", total_maquininha: "52,50" })).toEqual({
      ok: true, pagamentos: [{ meio: "cartao_mercado_pago", valor: 5000, comprovante: "NSU-TESTE", terminal,
        parcelas: 13, modalidade_cartao: "credito", bandeira_cartao: "visa", acrescimo_cliente_centavos: 250 }],
    });
    expect(ler({ parcelas: "18", total_maquininha: "51" })).toMatchObject({ ok: true });
    expect(ler({ parcelas: "12" })).toMatchObject({ ok: true });
    expect(ler({ parcelas: "12", total_maquininha: "52,50" })).toEqual({ ok: false, erro: "acrescimo" });
    expect(ler({ parcelas: "13" })).toEqual({ ok: false, erro: "acrescimo" });
    expect(ler({ parcelas: "13", total_maquininha: "49,99" })).toEqual({ ok: false, erro: "acrescimo" });
    expect(ler({ parcelas: "19" })).toEqual({ ok: false, erro: "parcelas" });
  });
  it("Simp até 6x, bandeira e terminal opcionais", () => {
    expect(ler({ bandeira_cartao: "simp", parcelas: "6" })).toMatchObject({ ok: true });
    expect(ler({ bandeira_cartao: "simp", parcelas: "6", total_maquininha: "50,13" })).toMatchObject({ ok: true });
    expect(ler({ bandeira_cartao: "simp", parcelas: "7" })).toEqual({ ok: false, erro: "parcelas" });
    expect(ler({ bandeira_cartao: "simp", parcelas: "6", meio: "cartao_picpay" })).toEqual({ ok: false, erro: "bandeira" });
    expect(ler({ terminal: "" })).toEqual({ok:true,pagamentos:[{meio:"cartao_mercado_pago",valor:5000,comprovante:"NSU-TESTE",modalidade_cartao:"credito",bandeira_cartao:"visa"}]});
    expect(ler({ terminal: "invalido" })).toEqual({ ok: false, erro: "maquininha" });
    expect(ler({ terminal: "------------------------------------" })).toEqual({ ok: false, erro: "maquininha" });
    expect(erroDoPagamento("Pix na maquininha: somente Mercado Pago; Pix direto é outra forma")).toBe("pix_picpay_legado");
    expect(ERROS_DA_VENDA.pix_picpay_legado).toContain("não lance novamente");
    expect(ler({ meio:"pix_mercado_pago",terminal:"",modalidade_cartao:null,bandeira_cartao:null })).toMatchObject({ok:true,pagamentos:[{meio:"pix_mercado_pago"}]});
    expect(ler({ meio:"pix_direto",maquininha_manual:null,modalidade_cartao:null,bandeira_cartao:null })).toEqual({ok:false,erro:"maquininha"});
    expect(ler({ bandeira_cartao: null })).toMatchObject({ok:true});
    expect(ler({meio:"cartao_indeterminado",terminal:"",bandeira_cartao:null,comprovante:"",parcelas:"1"})).toEqual({ok:true,pagamentos:[{meio:"cartao_indeterminado",valor:5000,modalidade_cartao:"credito",parcelas:1}]});
    expect(ler({meio:"cartao_indeterminado",terminal:"",bandeira_cartao:null,comprovante:"",parcelas:null})).toEqual({ok:false,erro:"parcelas"});
  });
  it("29/12: na maquininha PicPay a forma e o valor bastam (sem NSU, bandeira nem terminal)", () => {
    const so = { terminal: null, bandeira_cartao: null, comprovante: null };
    expect(ler({ ...so, meio: "pix_picpay", modalidade_cartao: null })).toEqual({ ok: true, pagamentos: [{ meio: "pix_picpay", valor: 5000 }] });
    expect(ler({ ...so, meio: "cartao_picpay", parcelas: "3" })).toEqual({ ok: true, pagamentos: [{ meio: "cartao_picpay", valor: 5000, parcelas: 3, modalidade_cartao: "credito" }] });
    expect(ler({ ...so, meio: "cartao_picpay", modalidade_cartao: "debito", parcelas: "1" })).toEqual({ ok: true, pagamentos: [{ meio: "cartao_picpay", valor: 5000, parcelas: 1, modalidade_cartao: "debito" }] });
    expect(ler({ ...so, meio: "cartao_picpay", parcelas: "13" })).toEqual({ ok: false, erro: "acrescimo" });
    expect(ler({ ...so, meio: "cartao_picpay", modalidade_cartao: null, parcelas: "1" })).toEqual({ ok: false, erro: "bandeira" });
    expect(ler({ ...so, meio: "pix_picpay", modalidade_cartao: null, comprovante: "123" })).toEqual({ ok: false, erro: "pagamento" });
  });
});
