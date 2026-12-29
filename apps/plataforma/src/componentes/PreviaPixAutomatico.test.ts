import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, expect, it, vi } from "vitest";
import { PreviaPixAutomatico } from "./PreviaPixAutomatico";

type Props = Parameters<typeof PreviaPixAutomatico>[0];
const parcela = { id: "parcela-2", numero: 2, vencimento: "2026-12-21", centavos: 9900, situacao: "aberta", tipo: "credito" };
const base = { parcela: parcela.id, vencimento: parcela.vencimento, data_instrucao: parcela.vencimento, retentativa: null, motivo_recusa: null };
const consulta = (data: unknown) => ({ data, error: null });
afterEach(() => vi.unstubAllEnvs());

async function abrir(resultado: unknown, carteira: Props["carteira"] = "credito", ambiente = "homologacao") {
  vi.stubEnv("APP_ENV", ambiente);
  vi.stubEnv("ORA_PIX_AUTOMATICO_TESTE", "0");
  const rpc = vi.fn<(funcao: string, params: Record<string, string>) => Promise<unknown>>()
    .mockImplementation(async funcao => funcao === "pix_instrucoes_da_loja" ? resultado : consulta([]));
  const tela = await PreviaPixAutomatico({
    carteira, parcelas: [parcela], hoje: parcela.vencimento, contrato: "contrato-1", unidade: "loja-1",
    supabase: { rpc } as unknown as Props["supabase"],
  });
  return { html: renderToStaticMarkup(tela), rpc };
}

it.each(["credito", "locacao"] as const)("mostra a instrução e a retentativa na parcela original em %s", async carteira => {
  const { html, rpc } = await abrir(consulta([
    { ...base, estado: "REFUSED", motivo_recusa: "detalhe reservado do provedor" },
    { ...base, estado: "DONE", retentativa: 1, data_instrucao: "2026-12-23" },
  ]), carteira);
  expect(rpc).toHaveBeenCalledWith("pix_instrucoes_da_loja", { p_carteira: carteira, p_contrato: "contrato-1" });
  expect(html).toContain("Parcela 2");
  expect(html).toContain("21/12/2026");
  expect(html).toContain("Débito recusado");
  expect(html).toContain("Retentativa 1");
  expect(html).toContain("23/12/2026");
  expect(html).toContain("Instrução concluída. Confira o recebimento da cobrança.");
  expect(html).not.toContain("detalhe reservado");
  expect(html).not.toContain("Recebimento informado");
});

it("distingue solicitação, agendamento, cancelamento e estado desconhecido", async () => {
  const { html } = await abrir(consulta(["AWAITING_REQUEST", "SCHEDULED", "CANCELLED", "REFUSED", "NOVO"].map(estado => ({ ...base, estado }))));
  for (const texto of ["Aguardando solicitação", "Débito agendado", "Instrução cancelada", "Consulte o motivo na Asaas.", "Situação da instrução em conferência"]) {
    expect(html).toContain(texto);
  }
});

it("mostra a suspensão por contrato sem atribuir parcela, vencimento ou recebimento", async () => {
  const itens = ["INSTRUCAO_EM_CONFERENCIA", "AUTORIZACAO_EM_CONFERENCIA"].map(estado => ({
    estado, parcela: null, data_instrucao: null, vencimento: null, retentativa: null, motivo_recusa: null,
  }));
  const { html } = await abrir(consulta(itens));
  expect(html).toContain("aviso de instrução deste contrato em conferência");
  expect(html).toContain("aviso de autorização deste contrato em conferência");
  expect(html).toContain("suspensa após 20 tentativas");
  expect(html).not.toContain("Vencimento em");
  expect(html).not.toContain("Recebimento informado");
});

it("separa consulta indisponível de contrato sem instrução", async () => {
  const falha = await abrir({ data: null, error: { code: "PGRST202" } });
  expect(falha.html).toContain("Consulta de instruções indisponível.");
  expect(falha.html).not.toContain("Nenhuma instrução registrada");
  expect((await abrir(consulta([]))).html).toContain("Nenhuma instrução registrada para este contrato.");
});

it("preserva a consulta de pagamentos sem exibir instruções de homologação em produção", async () => {
  const { html, rpc } = await abrir(consulta([{ ...base, estado: "SCHEDULED" }]), "credito", "producao");
  expect(rpc.mock.calls.map(([nome]) => nome)).toEqual(["pix_carteira_da_loja"]);
  expect(html).not.toContain("Instruções de débito");
});
