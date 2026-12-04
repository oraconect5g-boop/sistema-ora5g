// Os marketplaces pela API no site (lote MKTPL-b): a resposta ao canal, o catálogo dos erros, o estado de cada canal (só
// os nomes do que falta), o painel lido com rigor e o formulário do anúncio. Dados FICTÍCIOS.
import { describe, expect, it } from "vitest";

import { SHOPEE_SEM_CONTRATO } from "@ora5g/dominio/marketplaces";

import {
  centavosDoPreco, erroDasContas, lerPainelDasContas, PainelInesperado, respostaDaFila, respostaDaLeitura, situacaoDosCanais, validarAnuncio,
} from "./pela-api";

const leitor = (valores: Record<string, string>) => (nome: string) => valores[nome] ?? "";
const CONTA = "00000000-0000-4000-8000-0000000000a1";
const LOJA = "00000000-0000-4000-8000-0000000000b1";
const formulario = (campos: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(campos)) f.append(k, v);
  return f;
};

describe("os marketplaces pela API no site (MKTPL-b)", () => {
  it("a resposta ao canal: 200 só com o aviso na fila; o formato, 400; o token da fila e o banco fora do ar, 503 (o canal manda de novo)", () => {
    expect(respostaDaFila("na_fila", null)).toEqual({ status: 200, corpo: { ok: true, aviso: "na_fila" } });
    expect(respostaDaFila("repetido", null).status).toBe(200);
    expect(respostaDaFila(null, { code: "22023" }).status).toBe(400);
    for (const erro of [{ code: "42501" }, { code: "PGRST202" }, null]) expect(respostaDaFila(erro ? null : "outra", erro).status).toBe(503);
    expect(respostaDaLeitura({ tipo: "ignorar" })).toEqual({ status: 200, corpo: { ok: true, aviso: "ignorado" } });
    expect(respostaDaLeitura({ tipo: "assinatura" }).status).toBe(401);
    expect(respostaDaLeitura({ tipo: "invalido" }).status).toBe(400);
  });

  it("o erro do banco no catálogo da tela, pelo código e pela mensagem das funções", () => {
    expect(erroDasContas({ code: "42501" })).toBe("permissao");
    expect(erroDasContas({ code: "P0002", message: "Pedido de conexão não encontrado: comece de novo pelo botão Conectar" })).toBe("estado");
    expect(erroDasContas({ code: "P0002", message: "Produto não encontrado pelo SKU" })).toBe("produto");
    expect(erroDasContas({ code: "OR001", message: "Estoque insuficiente nesta loja para o anúncio" })).toBe("sem_unidades");
    expect(erroDasContas({ code: "22023", message: "Esta loja não vende pelos marketplaces (só a loja ativa liberada para vender)" })).toBe("loja");
    expect(erroDasContas({ code: "22023", message: "Este anúncio do canal já está ligado a outro produto" })).toBe("ligado");
    expect(erroDasContas({ code: "22023", message: "Para trocar a loja ou o anúncio do canal, encerre este anúncio antes" })).toBe("trocar");
    expect(erroDasContas({ code: "22023", message: "Retorno da conexão inválido" })).toBe("retorno");
    expect(erroDasContas({ code: "57014" })).toBe("falha");
  });

  it("o estado de cada canal: ligado, aguardando chave (os nomes) ou aguardando o contrato (a Shopee)", () => {
    const vazio = situacaoDosCanais(leitor({}));
    expect(vazio.map((c) => [c.canal, c.caminho, c.faltam.length > 0])).toEqual([["mercado_livre", "mercadolivre", true], ["shopee", "shopee", true], ["tiktok_shop", "tiktokshop", true]]);
    expect(vazio[0]?.faltam).toEqual(["MERCADOLIVRE_APP_ID", "MERCADOLIVRE_CLIENT_SECRET", "MERCADOLIVRE_REDIRECT_URI"]);
    expect(vazio[1]?.contrato).toBe(SHOPEE_SEM_CONTRATO);
    const ml = situacaoDosCanais(leitor({ MERCADOLIVRE_APP_ID: "1234567890123456", MERCADOLIVRE_CLIENT_SECRET: "segredo-ficticio-do-app-0001",
      MERCADOLIVRE_REDIRECT_URI: "https://ora5g.com.br/api/marketplaces/mercadolivre/retorno" }))[0];
    expect(ml).toMatchObject({ faltam: [], contrato: null, documentacao: "https://developers.mercadolivre.com.br/pt_br/autenticacao-e-autorizacao" });
  });

  it("o painel lido com rigor: o certo passa; o fora do formato não vira meio painel", () => {
    const painel = {
      contas: [{ id: CONTA, canal: "mercado_livre", conta_externa: "207035636", nome: null, situacao: "conectada", motivo: null,
        acesso_vence_em: "2026-12-03T21:00:00+00:00", conectada_em: "2026-12-03T15:00:00+00:00", consultado_ate: null }],
      anuncios: [{ id: "x", canal: "mercado_livre", conta_id: CONTA, sku: "APA-0001", produto: "Galaxy A15", loja: "Loja A", id_externo: "MLB1",
        variacao_externa: null, preco_centavos: 159_900, quantidade_desejada: 2, quantidade_publicada: null, no_anuncio: 2, em_pedidos: 0,
        situacao: "a_sincronizar", motivo: null, sincronizado_em: null }],
      autorizacoes: [], avisos: [{ canal: "mercado_livre", pendentes: 1, falhas: 0 }], eventos: [],
    };
    expect(lerPainelDasContas(painel)).toMatchObject({ contas: [{ contaExterna: "207035636", situacao: "conectada" }], anuncios: [{ precoCentavos: 159_900, quantidadePublicada: null }] });
    for (const ruim of [null, { ...painel, contas: "x" }, { ...painel, anuncios: [{ ...painel.anuncios[0], situacao: "vendido" }] },
      { ...painel, contas: [{ ...painel.contas[0], canal: "amazon" }] }, { ...painel, anuncios: [{ ...painel.anuncios[0], no_anuncio: -1 }] }]) {
      expect(() => lerPainelDasContas(ruim), JSON.stringify(ruim)).toThrow(PainelInesperado);
    }
  });

  it("o preço digitado em centavos e o formulário do anúncio conferido antes do banco", () => {
    expect(["1.599,90", "1599,90", "1599.9", "1599", "R$ 7,90", "0,01"].map(centavosDoPreco)).toEqual([159_990, 159_990, 159_990, 159_900, 790, 1]);
    for (const ruim of ["", "0", "abc", "1,999", "-5", "1.5.0"]) expect(centavosDoPreco(ruim), ruim).toBeNull();
    const certo = { conta: CONTA, unidade: LOJA, sku: "APA-0001", id_externo: "MLB1000000001", variacao_externa: "", preco: "1.599,00", quantidade: "2" };
    expect(validarAnuncio(formulario(certo))).toEqual({ ok: true, anuncio: { conta: CONTA, sku: "APA-0001", unidade: LOJA, idExterno: "MLB1000000001",
      variacaoExterna: null, precoCentavos: 159_900, quantidade: 2 } });
    expect(validarAnuncio(formulario({ ...certo, quantidade: "0" }))).toMatchObject({ ok: true });
    expect(validarAnuncio(formulario({ ...certo, conta: "x" }))).toEqual({ ok: false, erro: "produto" });
    for (const ruim of [{ id_externo: "MLB 1" }, { variacao_externa: "a/b" }, { preco: "0" }, { quantidade: "501" }, { quantidade: "" }, { quantidade: "1.5" }]) {
      expect(validarAnuncio(formulario({ ...certo, ...ruim })), JSON.stringify(ruim)).toEqual({ ok: false, erro: "anuncio" });
    }
  });
});
