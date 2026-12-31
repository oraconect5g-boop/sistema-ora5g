// A desistência do pedido pago pelo site na página do pedido (ORA-ONLINE-005; ADR-032), com o Supabase SIMULADO (dados
// fictícios). Quem decide (o par código e WhatsApp, o prazo, a trava de dois cliques) é o banco:
// packages/banco/src/devolucao-do-site.test.ts e devolucao-do-site-concorrencia.test.ts.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const ORGANIZACAO = "00000000-0000-4000-8000-000000000001";
const cenario = vi.hoisted(() => ({
  respostas: {} as Record<string, { data: unknown; error: null | { code: string } }>,
  chamadas: [] as { nome: string; argumentos: Record<string, unknown> }[],
  ip: "200.1.1.1",
}));
vi.mock("next/headers", () => ({ headers: async () => ({ get: (n: string) => (n === "x-forwarded-for" ? cenario.ip : null) }) }));
vi.mock("../../../lib/supabase/servidor", () => ({
  clienteSupabaseServidor: async () => ({
    rpc: async (nome: string, argumentos: Record<string, unknown>) => { cenario.chamadas.push({ nome, argumentos }); return cenario.respostas[nome] ?? { data: null, error: { code: "PGRST202" } }; },
  }),
}));

import { lerPedidoDoSite, type PedidoDoSite } from "../../../lib/loja/carrinho";
import { acaoDaDesistencia, type EstadoDaDesistencia } from "./acoes";
import { TelaDaDesistencia } from "./DesistenciaDoPedido";

const formulario = (campos: Record<string, string>) => { const f = new FormData(); for (const [k, v] of Object.entries(campos)) f.set(k, v); return f; };
const INICIO: EstadoDaDesistencia = { situacao: "inicio" };
const DEVOLUCAO = {
  numero: 41, situacao: "pedida", pedida_em: "2026-12-04T13:00:00Z", recebida_em: null, aprovada_em: null, reembolsada_em: null, recusada_em: null,
  motivo_recusa: null, explicacao_recusa: null, valor_centavos: 15_800, provedor: "asaas", retirado: true,
};
const ARREPENDIMENTO = {
  codigo: "PED234", pago_pelo_site: true, provedor: "asaas", valor_centavos: 15_800, retirado_em: "2026-12-01T15:00:00Z",
  prazo_ate: "2026-12-09T03:00:00Z", ultimo_dia: "2026-12-08", motivo: null,
  loja: { nome: "Santa Cândida (teste)", endereco: null, cidade: "Curitiba" }, devolucao: null, repetida: null,
};
const PEDIDO = {
  codigo: "PED234", situacao: "atendido", expira_em: "2026-12-02T03:00:00Z", total_centavos: 15_800, unidades: 1,
  itens: [{ produto: "Capa", variacao: "Azul", preco_centavos: 15_800 }], loja: { nome: "Santa Cândida (teste)", endereco: null, cidade: "Curitiba" },
};
const pedidoCom = (situacaoDoPagamento: string | null, mais: Record<string, unknown> = {}) => lerPedidoDoSite({
  ...PEDIDO, ...mais,
  pagamento: { disponivel: true, situacao: situacaoDoPagamento, link: null, valor_centavos: situacaoDoPagamento ? 15_800 : null, pago_em: null, provedor: "asaas" },
}) as PedidoDoSite;
const tela = (pedido: PedidoDoSite, estado: EstadoDaDesistencia, retiradaVerificada = false, enviando = false) =>
  renderToStaticMarkup(createElement(TelaDaDesistencia, { pedido, whatsapp: "41987650001", estado, enviar: () => undefined, enviando, retiradaVerificada }))
    .replace(/<!-- -->/g, "").replace(/[\u00a0\u202f]/g, " ");
const pronto = (mais: Record<string, unknown> = {}, pedida = false): EstadoDaDesistencia =>
  ({ situacao: "pronto", arrependimento: { ...ARREPENDIMENTO, ...mais, repetida: mais.repetida === true } as never, pedida });

beforeEach(() => {
  vi.stubEnv("LOJA_ONLINE_ORGANIZACAO", ORGANIZACAO);
  cenario.respostas = {};
  cenario.chamadas = [];
  cenario.ip = `200.9.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}`;
});
afterEach(() => { vi.unstubAllEnvs(); });

describe("a ação da desistência (ONLINE-005): o mesmo par do \"Meu pedido\"", () => {
  it("ver chama a consulta; desistir, o pedido, sempre com a organização da loja, o código e o WhatsApp só em números", async () => {
    cenario.respostas.loja_arrependimento_consultar = { data: ARREPENDIMENTO, error: null };
    const visto = await acaoDaDesistencia(INICIO, formulario({ codigo: "ped234", whatsapp: "(41) 98765-0001", acao: "ver" }));
    expect(visto).toMatchObject({ situacao: "pronto", pedida: false, arrependimento: { codigo: "PED234", ultimo_dia: "2026-12-08", devolucao: null, repetida: false } });
    expect(cenario.chamadas).toEqual([{ nome: "loja_arrependimento_consultar", argumentos: { p_organizacao: ORGANIZACAO, p_codigo: "PED234", p_whatsapp: "41987650001" } }]);

    cenario.respostas.loja_arrependimento_pedir = { data: { ...ARREPENDIMENTO, devolucao: DEVOLUCAO, repetida: false }, error: null };
    const pedido = await acaoDaDesistencia(visto, formulario({ codigo: "PED234", whatsapp: "41987650001", acao: "desistir", confirmo: "sim" }));
    expect(pedido).toMatchObject({ situacao: "pronto", pedida: true, arrependimento: { devolucao: { numero: 41, situacao: "pedida", retirado: true } } });
    expect(cenario.chamadas.at(-1)?.nome).toBe("loja_arrependimento_pedir");
  });

  it("sem o par certo, sem confirmar ou com a ação estranha: nada vai ao banco; o par que o banco não acha é \"não achado\"", async () => {
    for (const campos of [{ codigo: "PED234", whatsapp: "123", acao: "ver" }, { codigo: "X", whatsapp: "41987650001", acao: "ver" }, { codigo: "PED234", whatsapp: "41987650001", acao: "apagar" }]) {
      expect(await acaoDaDesistencia(INICIO, formulario(campos))).toEqual({ situacao: "erro", erro: "dados", arrependimento: null });
    }
    expect(await acaoDaDesistencia(INICIO, formulario({ codigo: "PED234", whatsapp: "41987650001", acao: "desistir" })))
      .toEqual({ situacao: "erro", erro: "confirmar", arrependimento: null });
    expect(cenario.chamadas).toEqual([]);
    cenario.respostas.loja_arrependimento_consultar = { data: null, error: null };
    expect(await acaoDaDesistencia(INICIO, formulario({ codigo: "PED234", whatsapp: "41987650001", acao: "ver" }))).toMatchObject({ erro: "nao_achado" });
  });

  it("o erro guarda o que a tela já mostrava; o banco sem a migration é \"indisponível\"; a forma estranha é falha; o limite por aparelho vale", async () => {
    const antes = pronto();
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    cenario.respostas.loja_arrependimento_pedir = { data: null, error: { code: "57014" } };
    expect(await acaoDaDesistencia(antes, formulario({ codigo: "PED234", whatsapp: "41987650001", acao: "desistir", confirmo: "sim" })))
      .toMatchObject({ situacao: "erro", erro: "falha", arrependimento: { codigo: "PED234" } });
    expect(await acaoDaDesistencia(INICIO, formulario({ codigo: "PED234", whatsapp: "41987650001", acao: "ver" }))).toMatchObject({ erro: "indisponivel" });
    cenario.respostas.loja_arrependimento_consultar = { data: { ...ARREPENDIMENTO, motivo: "outro_motivo" }, error: null };
    expect(await acaoDaDesistencia(INICIO, formulario({ codigo: "PED234", whatsapp: "41987650001", acao: "ver" }))).toMatchObject({ erro: "falha" });
    cenario.respostas.loja_arrependimento_consultar = { data: ARREPENDIMENTO, error: null };
    cenario.ip = "200.250.250.250";
    const vezes = await Promise.all(Array.from({ length: 31 }, () => acaoDaDesistencia(INICIO, formulario({ codigo: "PED234", whatsapp: "41987650001", acao: "ver" }))));
    expect(vezes.filter((v) => v.situacao === "erro" && v.erro === "limite")).toHaveLength(1);
  });
});

describe("a desistência na tela do pedido (ONLINE-005)", () => {
  it("pago pelo site e retirado: o prazo (até 23:59 do 7º dia), o art. 49, a confirmação marcada e o botão (desligado antes da hidratação)", () => {
    const html = tela(pedidoCom("pago"), pronto());
    for (const trecho of ["Desistir da compra", "até 23:59 de 08/12/2026", "art. 49 do Código de Defesa do Consumidor", "7 dias corridos depois da retirada",
      "Quero desistir desta compra e receber de volta R$ 158,00 pelo mesmo meio do pagamento.", 'name="acao" value="desistir"', 'name="confirmo" value="sim"']) {
      expect(html, trecho).toContain(trecho);
    }
    expect(html).toMatch(/<input type="checkbox" required=""[^>]*name="confirmo"/);
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Desistir da compra/);
  });

  it("a confirmação na hora, com o protocolo; o segundo clique diz que é a mesma; a situação e o próximo passo", () => {
    const pedida = tela(pedidoCom("pago"), pronto({ devolucao: DEVOLUCAO }, true));
    for (const trecho of ["Desistência nº 41", "Pedida", "Recebemos o seu pedido de desistência. Guarde o número 41: é o protocolo.",
      "Leve o produto à loja Santa Cândida (teste): a equipe confere a unidade (o IMEI) e o gerente aprova o reembolso de R$ 158,00."]) {
      expect(pedida, trecho).toContain(trecho);
    }
    expect(pedida).not.toContain('value="desistir"');
    expect(tela(pedidoCom("pago"), pronto({ devolucao: DEVOLUCAO, repetida: true }, true))).toContain("Você já tinha pedido a desistência deste pedido: é a mesma, nº 41.");
    expect(tela(pedidoCom("pago"), pronto({ devolucao: { ...DEVOLUCAO, situacao: "reembolso_aprovado" } }))).toContain("Reembolso aprovado: R$ 158,00 voltam pelo mesmo meio do pagamento (Asaas).");
    expect(tela(pedidoCom("estornado"), pronto({ devolucao: { ...DEVOLUCAO, situacao: "reembolsada", provedor: "picpay" }, motivo: "ja_estornado" })))
      .toContain("Reembolso feito: R$ 158,00 devolvidos pelo mesmo meio do pagamento (PicPay).");
    expect(tela(pedidoCom("pago", { situacao: "reservado" }), pronto({ devolucao: { ...DEVOLUCAO, retirado: false }, retirado_em: null, prazo_ate: null, ultimo_dia: null })))
      .toContain("A desistência foi solicitada antes da retirada. Sua desistência está em análise pela loja. Aguarde a orientação antes de retirar. O cancelamento e o reembolso ainda não foram confirmados.");
  });

  it("consulta fresca ou desistência imediata: só orienta retirada se não há pedido vivo e a reserva está verificada", async () => {
    const pedido = pedidoCom("pago", { situacao: "reservado", convites_verificados: true });
    const antesDaRetirada = { ...ARREPENDIMENTO, retirado_em: null, prazo_ate: null, ultimo_dia: null };
    const textoConvite = "Se quiser seguir com a compra, mostre o código na loja para retirar o pedido.";
    const consulta = formulario({ codigo: "PED234", whatsapp: "41987650001", acao: "ver" });
    cenario.respostas.loja_arrependimento_consultar = { data: antesDaRetirada, error: null };
    const visto = await acaoDaDesistencia(INICIO, consulta);
    expect(tela(pedido, visto, true)).toContain(textoConvite);
    expect(tela(pedido, visto, false)).not.toContain(textoConvite);
    expect(tela(pedido, visto, true, true)).not.toContain(textoConvite);
    expect(tela(pedido, INICIO, true)).not.toContain(textoConvite);
    for (const erro of ["falha", "indisponivel"] as const) {
      const falha = tela(pedido, { situacao: "erro", erro, arrependimento: null }, true);
      expect(falha).not.toContain(textoConvite);
      expect(falha).toContain("Se quiser retirar, confirme a situação do pedido com a loja antes de ir.");
    }
    expect(tela(pedido, { situacao: "erro", erro: "falha", arrependimento: antesDaRetirada as never }, true)).not.toContain(textoConvite);

    const pendente = { ...antesDaRetirada, devolucao: { ...DEVOLUCAO, retirado: false } };
    cenario.respostas.loja_arrependimento_pedir = { data: pendente, error: null };
    const imediata = await acaoDaDesistencia(visto, formulario({ codigo: "PED234", whatsapp: "41987650001", acao: "desistir", confirmo: "sim" }));
    cenario.respostas.loja_arrependimento_consultar = { data: pendente, error: null };
    const fresca = await acaoDaDesistencia(INICIO, consulta);
    for (const estado of [imediata, fresca]) {
      const html = tela(pedido, estado, true);
      expect(html).toContain("Desistência nº 41");
      expect(html).toContain("Sua desistência está em análise pela loja.");
      expect(html).toContain("O cancelamento e o reembolso ainda não foram confirmados.");
      expect(html).not.toContain(textoConvite);
    }
    expect(tela(pedido, imediata, true)).toContain("Recebemos o seu pedido de desistência");

    // Uma nova chave de pedido remonta ComOPix e DesistenciaDoPedido. Mesmo se receber estado anterior, o desenho não o usa.
    const outro = pedidoCom("pago", { codigo: "PED235", situacao: "reservado" });
    for (const antigo of [visto, imediata]) {
      const html = tela(outro, antigo, true);
      expect(html).not.toContain(textoConvite);
      expect(html).not.toContain("Desistência nº 41");
      expect(html).toContain('name="codigo" value="PED235"');
    }
    expect(tela(outro, pronto({ ...antesDaRetirada, codigo: "PED235" }), true)).toContain(textoConvite);
    expect(cenario.chamadas.map(c => c.nome)).toEqual(["loja_arrependimento_consultar", "loja_arrependimento_pedir", "loja_arrependimento_consultar"]);
  });

  it("recusada pela loja (unidade divergente): o motivo e, dentro do prazo, o botão de novo; fora do prazo, registra recusada uma vez só", () => {
    const recusada = { ...DEVOLUCAO, situacao: "recusada", motivo_recusa: "unidade_divergente", explicacao_recusa: "O IMEI trazido não é o vendido" };
    const html = tela(pedidoCom("pago"), pronto({ devolucao: recusada }));
    expect(html).toContain("Recusada pela loja: O IMEI trazido não é o vendido.");
    expect(html).toContain('value="desistir"');
    const fora = tela(pedidoCom("pago"), pronto({ motivo: "fora_do_prazo" }));
    for (const trecho of ["O prazo de 7 dias para desistir pelo site terminou: valia até 23:59 de 08/12/2026.", "Registrar o pedido de desistência",
      "Quero registrar o pedido de desistência mesmo fora do prazo."]) expect(fora, trecho).toContain(trecho);
    const registrada = tela(pedidoCom("pago"), pronto({ motivo: "fora_do_prazo", devolucao: { ...DEVOLUCAO, situacao: "recusada", motivo_recusa: "fora_do_prazo",
      explicacao_recusa: "Pedida depois do prazo de 7 dias da retirada (valia até 23:59 de 08/12/2026)" } }, true));
    expect(registrada).toContain("Recusada por estar fora do prazo: Pedida depois do prazo de 7 dias da retirada (valia até 23:59 de 08/12/2026).");
    expect(registrada).not.toContain('value="desistir"');
  });

  it("pago na loja (D-026): a política da loja, sem botão e sem ir ao banco; reservado sem pagamento: nada", () => {
    const naLoja = tela(pedidoCom(null), INICIO);
    expect(naLoja).toContain("Pedido pago na loja: a troca e a devolução seguem a política da loja. Fale com a loja Santa Cândida (teste).");
    expect(naLoja).not.toContain("<form");
    expect(tela(pedidoCom(null, { situacao: "reservado" }), INICIO)).toBe("");
    expect(tela(pedidoCom("aguardando", { situacao: "reservado" }), INICIO)).toBe("");
  });

  it("as recusas sem botão (já estornado, venda cancelada, devolvido no balcão) e o banco sem a migration: o texto, ou nada", () => {
    expect(tela(pedidoCom("pago"), pronto({ motivo: "venda_cancelada" }))).toContain("A venda deste pedido foi cancelada na loja.");
    expect(tela(pedidoCom("pago"), pronto({ motivo: "devolvido_no_balcao" }))).toContain("Um item deste pedido já foi devolvido na loja.");
    expect(tela(pedidoCom("estornado"), pronto({ motivo: "ja_estornado" }))).toBe("");
    const semConsulta = { situacao: "erro", erro: "indisponivel", arrependimento: null } as const;
    const aviso = tela(pedidoCom("pago"), semConsulta);
    expect(aviso).toContain("A desistência pelo site não está disponível agora. Fale com a loja.");
    expect(aviso).not.toContain("<form");
    const historicoIndisponivel = tela(pedidoCom("estornado"), semConsulta);
    expect(historicoIndisponivel).toContain("Não foi possível consultar o histórico de devolução");
    expect(historicoIndisponivel).not.toContain("<form");
    const falha = tela(pedidoCom("pago"), { situacao: "erro", erro: "falha", arrependimento: null });
    expect(falha).toContain("Não deu para falar com a loja agora.");
    expect(falha).toContain('name="acao" value="ver"');
    // Antes de a situação chegar, nada aparece (a tela a pede sozinha depois da hidratação).
    expect(tela(pedidoCom("pago"), INICIO)).toBe("");
  });
});

describe("a leitura da desistência (lib/loja/arrependimento)", () => {
  it("com rigor: o código, o motivo e a desistência que a tela não conhece deixam a leitura nula", async () => {
    const { lerArrependimento, podeDesistir } = await import("../../../lib/loja/arrependimento");
    expect(lerArrependimento(ARREPENDIMENTO)).toMatchObject({ codigo: "PED234", motivo: null, devolucao: null, repetida: false });
    for (const estranho of [null, [], { ...ARREPENDIMENTO, codigo: "ped-1" }, { ...ARREPENDIMENTO, pago_pelo_site: "sim" }, { ...ARREPENDIMENTO, motivo: "outro" },
      { ...ARREPENDIMENTO, devolucao: { ...DEVOLUCAO, situacao: "apagada" } }, { ...ARREPENDIMENTO, devolucao: { ...DEVOLUCAO, motivo_recusa: "porque sim" } },
      { ...ARREPENDIMENTO, devolucao: { ...DEVOLUCAO, numero: 0 } }]) {
      expect(lerArrependimento(estranho), JSON.stringify(estranho)).toBeNull();
    }
    const ler = (mais: Record<string, unknown>) => lerArrependimento({ ...ARREPENDIMENTO, ...mais }) as NonNullable<ReturnType<typeof lerArrependimento>>;
    // Pode: pago pelo site, sem desistência viva; depois de recusada pela loja, de novo; fora do prazo, registra uma vez só.
    expect(podeDesistir(ler({}))).toBe(true);
    expect(podeDesistir(ler({ devolucao: DEVOLUCAO }))).toBe(false);
    expect(podeDesistir(ler({ devolucao: { ...DEVOLUCAO, situacao: "recusada", motivo_recusa: "unidade_divergente", explicacao_recusa: "Outro IMEI" } }))).toBe(true);
    expect(podeDesistir(ler({ motivo: "fora_do_prazo" }))).toBe(true);
    expect(podeDesistir(ler({ motivo: "fora_do_prazo", devolucao: { ...DEVOLUCAO, situacao: "recusada", motivo_recusa: "fora_do_prazo", explicacao_recusa: "Fora" } }))).toBe(false);
    for (const motivo of ["nao_pago_pelo_site", "ja_estornado", "venda_cancelada", "devolvido_no_balcao"]) expect(podeDesistir(ler({ motivo })), motivo).toBe(false);
    expect(podeDesistir(ler({ pago_pelo_site: false, motivo: "nao_pago_pelo_site" }))).toBe(false);
  });
});
