// O recebido pelo site no financeiro (PicPay, 03/12/2026): a leitura estrita da soma do banco, cada provedor à parte.
// A soma está provada no banco (packages/banco/src/picpay-cobranca-online.test.ts). Números fictícios.
import { describe, expect, it } from "vitest";

import { lerRecebidoPeloSite } from "./pagamentos-do-site";

const linha = (mais: Record<string, unknown> = {}) => ({
  provedor: "picpay", pagos: 2, recebido: 15_800, com_liquido: 0, liquido: 0, estornados: 1, estornado: 7_900, aguardando: 1, em_conferencia: 0,
  conferido_em: "2026-12-03T12:00:00Z", ...mais,
});

describe("o recebido pelo site (PicPay)", () => {
  it("lê cada provedor com os números do banco", () => {
    expect(lerRecebidoPeloSite({ unidade: null, provedores: [linha({ provedor: "asaas", com_liquido: 2, liquido: 15_602 }), linha()] })).toEqual([
      { provedor: "asaas", pagos: 2, recebido: 15_800, comLiquido: 2, liquido: 15_602, estornados: 1, estornado: 7_900, aguardando: 1, emConferencia: 0, conferidoEm: "2026-12-03T12:00:00Z" },
      { provedor: "picpay", pagos: 2, recebido: 15_800, comLiquido: 0, liquido: 0, estornados: 1, estornado: 7_900, aguardando: 1, emConferencia: 0, conferidoEm: "2026-12-03T12:00:00Z" },
    ]);
    expect(lerRecebidoPeloSite({ unidade: null, provedores: [] })).toEqual([]);
  });

  it("forma estranha é falha, nunca zero: o provedor desconhecido, número ausente ou em texto, a conta que não fecha", () => {
    for (const ruim of [
      null, [], { provedores: null }, { provedores: [linha({ provedor: "outro" })] }, { provedores: [linha({ pagos: "2" })] }, { provedores: [linha({ recebido: undefined })] },
      { provedores: [linha({ com_liquido: 3 })] }, { provedores: [linha({ liquido: 20_000, com_liquido: 1 })] }, { provedores: [linha({ estornado: -1 })] },
      { provedores: [linha({ conferido_em: "ontem" })] }, { provedores: [linha({ aguardando: 1.5 })] },
    ]) {
      expect(() => lerRecebidoPeloSite(ruim), JSON.stringify(ruim)?.slice(0, 80)).toThrow();
    }
  });
});
