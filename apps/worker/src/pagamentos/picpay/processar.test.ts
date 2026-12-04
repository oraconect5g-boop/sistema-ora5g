// O worker da PicPay (03/12/2026), com o banco e a PicPay SIMULADOS: cada passo e cada caminho. Quem decide a situação é o
// banco: packages/banco/src/picpay-cobranca-online.test.ts. Dados fictícios.
import { describe, expect, it } from "vitest";

import type { ConsultaDaPicPay, ResultadoDaCriacao, ResultadoDaDevolucao } from "./cliente.ts";
import {
  cancelarCobrancas, conferirCobrancas, criarCobrancas, fazerEstornos, impressaoDo, ligar, paraOBanco, RESUMO_DA_PICPAY_VAZIO,
  type BancoDaPicPay, type CobrancaACancelar, type CobrancaAConferir, type CobrancaACriar, type EstornoAFazer, type PicPay,
} from "./processar.ts";

type Chamada = [string, ...unknown[]];
const COBRANCA = "5f0c7a12-0000-4000-8000-00000000c0b1";
const QR = "00020101021226940014COM.PICPAY.P2B0172FICTICIO-SEM-VALOR-DE-VERDADE";
const consulta = (mudar: Partial<ConsultaDaPicPay> = {}): ConsultaDaPicPay => ({
  cobranca: COBRANCA, id_no_provedor: "pp-ficticio-1", valor_centavos: 7_900, estornado_centavos: 0, situacao: "pendente", status: "PRE_AUTHORIZED",
  copiaECola: QR, ...mudar,
});
const PAGA = consulta({ situacao: "pago", status: "PAID" });
function simulados(estado: {
  aCriar?: CobrancaACriar[]; aConferir?: CobrancaAConferir[]; aCancelar?: CobrancaACancelar[]; estornos?: EstornoAFazer[];
  credenciais?: "ok" | { falha: string }; criar?: ResultadoDaCriacao; consultas?: (ConsultaDaPicPay | "nao_encontrada" | "falha")[];
  devolver?: ResultadoDaDevolucao; aplicar?: string; enviando?: boolean;
}) {
  const chamadas: Chamada[] = [];
  const banco: BancoDaPicPay = {
    ligar: async (...a) => { chamadas.push(["ligar", ...a]); return true; },
    situacao: async (...a) => { chamadas.push(["situacao", ...a]); return true; },
    aCriar: async () => estado.aCriar ?? [],
    cobrancaRegistrar: async (...a) => { chamadas.push(["cobrancaRegistrar", ...a]); return "registrado"; },
    criacaoFalhou: async (...a) => { chamadas.push(["criacaoFalhou", ...a]); return "criando"; },
    aConferir: async () => estado.aConferir ?? [],
    consultaAplicar: async (...a) => { chamadas.push(["consultaAplicar", ...a]); return estado.aplicar ?? "confirmado"; },
    aCancelar: async () => estado.aCancelar ?? [],
    cancelamentoFalhou: async (...a) => { chamadas.push(["cancelamentoFalhou", ...a]); return "aguardando"; },
    estornosAFazer: async () => estado.estornos ?? [],
    estornoEnviando: async (...a) => { chamadas.push(["estornoEnviando", ...a]); return estado.enviando ?? true; },
    estornoResultado: async (...a) => { chamadas.push(["estornoResultado", ...a]); return String(a[1]); },
  };
  const consultas = [...(estado.consultas ?? [])];
  const picpay: PicPay = {
    conferirCredenciais: async () => { chamadas.push(["conferirCredenciais"]); return estado.credenciais ?? "ok"; },
    criarCobrancaPix: async (p) => { chamadas.push(["criarCobrancaPix", p]); return estado.criar ?? { tipo: "criada", cobranca: { ...consulta(), copiaECola: QR } }; },
    consultarCobranca: async (c) => { chamadas.push(["consultarCobranca", c]); return consultas.shift() ?? "falha"; },
    devolver: async (c, v) => { chamadas.push(["devolver", c, v]); return estado.devolver ?? { tipo: "feita", cobranca: consulta({ situacao: "estornado", status: "REFUNDED", estornado_centavos: 7_900 }) }; },
  };
  return { banco, picpay, chamadas };
}
const ITEM: CobrancaACriar = { id: COBRANCA, cobranca: COBRANCA, valor_centavos: 7_900, tentativa: 1, codigo: "ABC234", validade_segundos: 86_400 };
const PAGAMENTO = { id: COBRANCA, cobranca: COBRANCA, valor_centavos: 7_900 };

describe("ligar a PicPay", () => {
  it("as credenciais valem: grava o ambiente e só a impressão do token do aviso; não valem: desliga com o motivo", async () => {
    let s = simulados({});
    const token = "a45c2dee-0000-4000-8000-00000000ffff";
    expect(await ligar(s.banco, s.picpay, { ambiente: "sandbox", tokenDoAviso: token })).toBe("ligada");
    expect(s.chamadas).toEqual([["conferirCredenciais"], ["ligar", "sandbox", impressaoDo(token)]]);
    expect(impressaoDo(token)).toMatch(/^[0-9a-f]{64}$/);
    s = simulados({ credenciais: { falha: "a PicPay recusou as credenciais (401)" } });
    expect(await ligar(s.banco, s.picpay, { ambiente: "producao", tokenDoAviso: token })).toEqual({ falha: "a PicPay recusou as credenciais (401)" });
    expect(s.chamadas).toEqual([["conferirCredenciais"], ["situacao", false, "a PicPay recusou as credenciais (401)"]]);
  });
});

describe("criar as cobranças", () => {
  it("na primeira tentativa, cria com a cobrança, o valor e a validade; criada, registra o id e o QR", async () => {
    const s = simulados({ aCriar: [ITEM] });
    const resumo = { ...RESUMO_DA_PICPAY_VAZIO };
    await criarCobrancas(s.banco, s.picpay, resumo);
    expect(s.chamadas).toEqual([
      ["criarCobrancaPix", { cobranca: COBRANCA, valorCentavos: 7_900, validadeSegundos: 86_400 }],
      ["cobrancaRegistrar", COBRANCA, "pp-ficticio-1", QR],
    ]);
    expect(resumo.criadas).toBe(1);
  });

  it("da segunda tentativa em diante, consulta antes: achada, registra sem criar; sem resposta, volta à fila; achada sem QR, volta; não achada, cria", async () => {
    let s = simulados({ aCriar: [{ ...ITEM, tentativa: 2 }], consultas: [consulta()] });
    await criarCobrancas(s.banco, s.picpay, { ...RESUMO_DA_PICPAY_VAZIO });
    expect(s.chamadas).toEqual([["consultarCobranca", COBRANCA], ["cobrancaRegistrar", COBRANCA, "pp-ficticio-1", QR]]);
    s = simulados({ aCriar: [{ ...ITEM, tentativa: 3 }], consultas: ["falha"] });
    await criarCobrancas(s.banco, s.picpay, { ...RESUMO_DA_PICPAY_VAZIO });
    expect(s.chamadas).toEqual([["consultarCobranca", COBRANCA], ["criacaoFalhou", COBRANCA, "a PicPay não respondeu a consulta da cobrança", false]]);
    s = simulados({ aCriar: [{ ...ITEM, tentativa: 2 }], consultas: [consulta({ copiaECola: null })] });
    await criarCobrancas(s.banco, s.picpay, { ...RESUMO_DA_PICPAY_VAZIO });
    expect(s.chamadas.map((c) => c[0])).toEqual(["consultarCobranca", "criacaoFalhou"]);
    s = simulados({ aCriar: [{ ...ITEM, tentativa: 2 }], consultas: ["nao_encontrada"] });
    await criarCobrancas(s.banco, s.picpay, { ...RESUMO_DA_PICPAY_VAZIO });
    expect(s.chamadas.map((c) => c[0])).toEqual(["consultarCobranca", "criarCobrancaPix", "cobrancaRegistrar"]);
  });

  it("recusada: para de vez; falha e desconhecido: voltam à fila (a próxima tentativa consulta antes)", async () => {
    for (const [criar, definitiva] of [[{ tipo: "recusada", motivo: "a PicPay respondeu 422" }, true], [{ tipo: "falha", motivo: "a PicPay respondeu 429" }, false],
      [{ tipo: "desconhecido", motivo: "a PicPay respondeu 502" }, false]] as const) {
      const s = simulados({ aCriar: [ITEM], criar });
      await criarCobrancas(s.banco, s.picpay, { ...RESUMO_DA_PICPAY_VAZIO });
      expect(s.chamadas[1]).toEqual(["criacaoFalhou", COBRANCA, criar.motivo, definitiva]);
    }
  });
});

describe("conferir (o aviso nunca confirma)", () => {
  it("consulta a PicPay e manda ao banco sem o QR; sem resposta ou não achada, nada muda (volta depois)", async () => {
    let s = simulados({ aConferir: [{ ...PAGAMENTO, situacao: "aguardando" }], consultas: [PAGA] });
    const resumo = { ...RESUMO_DA_PICPAY_VAZIO };
    await conferirCobrancas(s.banco, s.picpay, resumo);
    expect(s.chamadas).toEqual([["consultarCobranca", COBRANCA], ["consultaAplicar", COBRANCA, {
      cobranca: COBRANCA, id_no_provedor: "pp-ficticio-1", valor_centavos: 7_900, estornado_centavos: 0, situacao: "pago", status: "PAID" }]]);
    expect(resumo).toMatchObject({ conferidas: 1, confirmadas: 1 });
    expect(paraOBanco(consulta({ situacao: "desconhecida", motivo: "contestacao" }))).toMatchObject({ motivo: "contestacao" });
    for (const r of ["falha", "nao_encontrada"] as const) {
      s = simulados({ aConferir: [{ ...PAGAMENTO, situacao: "aguardando" }], consultas: [r] });
      await conferirCobrancas(s.banco, s.picpay, { ...RESUMO_DA_PICPAY_VAZIO });
      expect(s.chamadas).toEqual([["consultarCobranca", COBRANCA]]);
    }
  });
});

describe("cancelar as cobranças dos pedidos que não valem mais", () => {
  it("consulta antes: a que espera o pagamento se cancela com o valor da PicPay; a que já mudou (paga) vai para o banco decidir, sem cancelar", async () => {
    let s = simulados({ aCancelar: [PAGAMENTO], consultas: [consulta()], devolver: { tipo: "feita", cobranca: consulta({ situacao: "cancelado", status: "CANCELED" }) }, aplicar: "cancelado" });
    const resumo = { ...RESUMO_DA_PICPAY_VAZIO };
    await cancelarCobrancas(s.banco, s.picpay, resumo);
    expect(s.chamadas.map((c) => c[0])).toEqual(["consultarCobranca", "devolver", "consultaAplicar"]);
    expect(s.chamadas[1]).toEqual(["devolver", COBRANCA, 7_900]);
    expect(resumo.canceladas).toBe(1);
    s = simulados({ aCancelar: [PAGAMENTO], consultas: [PAGA], aplicar: "confirmado" });
    await cancelarCobrancas(s.banco, s.picpay, { ...RESUMO_DA_PICPAY_VAZIO });
    expect(s.chamadas.map((c) => c[0])).toEqual(["consultarCobranca", "consultaAplicar"]);
  });

  it("sem resposta, não achada, recusada ou respondida sem cancelar: o cancelamento falhou (o banco espera 3 minutos)", async () => {
    const casos: [ConsultaDaPicPay | "falha" | "nao_encontrada", ResultadoDaDevolucao | undefined, string][] = [
      ["falha", undefined, "a PicPay não respondeu a consulta antes de cancelar"],
      ["nao_encontrada", undefined, "a PicPay não achou a cobrança para cancelar"],
      [consulta(), { tipo: "recusada", motivo: "a PicPay respondeu 400" }, "a PicPay respondeu 400"],
      [consulta(), { tipo: "desconhecido", motivo: "a PicPay respondeu 502" }, "a PicPay respondeu 502"],
      [consulta(), { tipo: "feita", cobranca: consulta() }, "a PicPay respondeu sem cancelar a cobrança"],
    ];
    for (const [antes, devolver, motivo] of casos) {
      const s = simulados({ aCancelar: [PAGAMENTO], consultas: [antes], devolver });
      await cancelarCobrancas(s.banco, s.picpay, { ...RESUMO_DA_PICPAY_VAZIO });
      expect(s.chamadas.at(-1), motivo).toEqual(["cancelamentoFalhou", COBRANCA, motivo]);
    }
  });
});

describe("os estornos que o Dono pediu", () => {
  it("consulta antes; pago e inteiro: marca enviando e devolve o valor; estornado: o banco registra", async () => {
    const s = simulados({ estornos: [PAGAMENTO], consultas: [PAGA], aplicar: "estorno_registrado" });
    const resumo = { ...RESUMO_DA_PICPAY_VAZIO };
    await fazerEstornos(s.banco, s.picpay, resumo);
    expect(s.chamadas.map((c) => c[0])).toEqual(["consultarCobranca", "estornoEnviando", "devolver", "consultaAplicar"]);
    expect(s.chamadas[2]).toEqual(["devolver", COBRANCA, 7_900]);
    expect(resumo).toMatchObject({ estornos_enviados: 1, estornadas: 1 });
  });

  it("o que já voltou (estornado no painel) só se registra; o que não está pago e inteiro, ou não se acha, não sai: recusado, o Dono vê", async () => {
    let s = simulados({ estornos: [PAGAMENTO], consultas: [consulta({ situacao: "estornado", status: "REFUNDED", estornado_centavos: 7_900 })], aplicar: "estorno_registrado" });
    await fazerEstornos(s.banco, s.picpay, { ...RESUMO_DA_PICPAY_VAZIO });
    expect(s.chamadas.map((c) => c[0])).toEqual(["consultarCobranca", "consultaAplicar"]);
    for (const antes of [consulta(), consulta({ situacao: "desconhecida", motivo: "estorno_parcial", estornado_centavos: 500 }), { ...PAGA, valor_centavos: 7_800 }]) {
      s = simulados({ estornos: [PAGAMENTO], consultas: [antes] });
      await fazerEstornos(s.banco, s.picpay, { ...RESUMO_DA_PICPAY_VAZIO });
      expect(s.chamadas.at(-1)).toEqual(["estornoResultado", COBRANCA, "recusado",
        "a consulta antes do estorno não mostrou o pagamento pago e inteiro: confira no painel da PicPay"]);
      expect(s.chamadas.map((c) => c[0])).not.toContain("devolver");
    }
    s = simulados({ estornos: [PAGAMENTO], consultas: ["nao_encontrada"] });
    await fazerEstornos(s.banco, s.picpay, { ...RESUMO_DA_PICPAY_VAZIO });
    expect(s.chamadas.at(-1)).toEqual(["estornoResultado", COBRANCA, "recusado", "a PicPay não achou a cobrança: confira no painel da PicPay"]);
  });

  it("a consulta sem resposta: nada sai (o pedido segue); o banco não deixou marcar enviando: nada sai", async () => {
    let s = simulados({ estornos: [PAGAMENTO], consultas: ["falha"] });
    await fazerEstornos(s.banco, s.picpay, { ...RESUMO_DA_PICPAY_VAZIO });
    expect(s.chamadas).toEqual([["consultarCobranca", COBRANCA]]);
    s = simulados({ estornos: [PAGAMENTO], consultas: [PAGA], enviando: false });
    await fazerEstornos(s.banco, s.picpay, { ...RESUMO_DA_PICPAY_VAZIO });
    expect(s.chamadas.map((c) => c[0])).toEqual(["consultarCobranca", "estornoEnviando"]);
  });

  it("depois do envio: falha (nada aconteceu) volta a pedido; recusada vai ao Dono; desconhecido e o aceito sem estornado ficam incertos (a conciliação; só o Dono pede de novo)", async () => {
    const casos: [ResultadoDaDevolucao, string, string][] = [
      [{ tipo: "falha", motivo: "a PicPay respondeu 429" }, "nao_enviado", "a PicPay respondeu 429"],
      [{ tipo: "recusada", motivo: "a PicPay respondeu 422 (DEVOLUTION_DEADLINE_EXCEEDED)" }, "recusado", "a PicPay respondeu 422 (DEVOLUTION_DEADLINE_EXCEEDED)"],
      [{ tipo: "desconhecido", motivo: "sem resposta da PicPay depois do envio" }, "incerto", "sem resposta da PicPay depois do envio"],
      [{ tipo: "feita", cobranca: PAGA }, "incerto", "a PicPay aceitou o estorno sem dizer estornado: a conciliação confere"],
    ];
    for (const [devolver, resultado, motivo] of casos) {
      const s = simulados({ estornos: [PAGAMENTO], consultas: [PAGA], devolver, aplicar: "ja_registrado" });
      await fazerEstornos(s.banco, s.picpay, { ...RESUMO_DA_PICPAY_VAZIO });
      expect(s.chamadas.at(-1), resultado).toEqual(["estornoResultado", COBRANCA, resultado, motivo]);
    }
  });
});
