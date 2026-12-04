// O aviso do Mercado Livre lido pelo site (lote MKTPL-b; ORA-MKTPL-005; ADR-028), pelo exemplo da documentação oficial
// (https://developers.mercadolivre.com.br/pt_br/produto-receba-notificacoes, lida em 03/12/2026): resource, user_id,
// topic, application_id, attempts, sent e received. O id do app e as datas são FICTÍCIOS; o pedido e o vendedor são os
// do exemplo da documentação.
import { describe, expect, it } from "vitest";

import { avisoDoMercadoLivre, TOPICO_DOS_PEDIDOS } from "./aviso";

const APP = "1234567890123456"; // fictício
const ligado = (app = APP) => (nome: string) => ({
  MERCADOLIVRE_APP_ID: app, MERCADOLIVRE_CLIENT_SECRET: "segredo-ficticio-do-app-0001",
  MERCADOLIVRE_REDIRECT_URI: "https://ora5g.com.br/api/marketplaces/mercadolivre/retorno",
} as Record<string, string>)[nome] ?? "";
const EXEMPLO = {
  resource: "/orders/2195160686", user_id: 207035636, topic: "orders_v2", application_id: 1234567890123456,
  attempts: 1, sent: "2026-12-03T14:00:00.000Z", received: "2026-12-03T14:00:00.000Z",
};
const ler = (corpo: unknown, app = APP) => avisoDoMercadoLivre(typeof corpo === "string" ? corpo : JSON.stringify(corpo), ligado(app));

describe("o aviso do Mercado Livre (MKTPL-b)", () => {
  it("o exemplo da documentação vai para a fila com a chave do pedido e a conta do vendedor", () => {
    expect(TOPICO_DOS_PEDIDOS).toBe("orders_v2");
    expect(ler(EXEMPLO)).toEqual({ tipo: "fila", aviso: { chave: "orders_v2:/orders/2195160686", conta: "207035636", recurso: "/orders/2195160686", topico: "orders_v2" } });
    // O mesmo pedido avisado de novo (outra tentativa) tem a mesma chave: o banco não cria linha nova.
    expect(ler({ ...EXEMPLO, attempts: 3, sent: "2026-12-03T14:05:00.000Z" })).toEqual(ler(EXEMPLO));
    // Os ids podem vir como texto; um campo novo do canal não atrapalha.
    expect(ler({ ...EXEMPLO, user_id: "207035636", application_id: APP, campo_novo: { qualquer: true } })).toMatchObject({ tipo: "fila" });
  });

  it("o id do app maior que o inteiro exato do JavaScript é lido do texto cru", () => {
    const grande = "9123456789012345678";
    const bruto = JSON.stringify({ ...EXEMPLO, application_id: 0 }).replace('"application_id":0', `"application_id":${grande}`);
    expect(ler(bruto, grande)).toMatchObject({ tipo: "fila" });
    expect(ler(bruto, "9123456789012345670")).toEqual({ tipo: "assinatura" });
  });

  it("o aviso de outro app é recusado (401); outro tópico recebe 200 sem entrar na fila; o fora do formato é 400", () => {
    expect(ler({ ...EXEMPLO, application_id: 1111111111111111 })).toEqual({ tipo: "assinatura" });
    expect(ler({ ...EXEMPLO, application_id: undefined })).toEqual({ tipo: "assinatura" });
    expect(ler({ ...EXEMPLO, topic: "items", resource: "/items/MLB12345678" })).toEqual({ tipo: "ignorar" });
    for (const ruim of ["", "nada", "[]", "null", { ...EXEMPLO, topic: "Orders V2" }, { ...EXEMPLO, resource: "/orders/abc" },
      { ...EXEMPLO, resource: "/orders/2195160686/../x" }, { ...EXEMPLO, user_id: -5 }, { ...EXEMPLO, user_id: "12a" }]) {
      expect(ler(ruim), JSON.stringify(ruim)).toEqual({ tipo: "invalido" });
    }
  });

  it("o canal desligado (sem as variáveis) não lê o aviso", () => {
    expect(avisoDoMercadoLivre(JSON.stringify(EXEMPLO), () => "")).toEqual({ tipo: "invalido" });
  });
});
