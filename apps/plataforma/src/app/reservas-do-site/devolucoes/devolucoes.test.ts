// A fila "Devoluções do site" e as ações da loja (ORA-ONLINE-005; ADR-032), com a sessão e o Supabase SIMULADOS (dados
// fictícios). Quem decide (a loja do turno, quem vende nela, o gerente, a senha recente, o Dono, a conferência antes do
// estoque e o reembolso uma vez só) é o banco: packages/banco/src/devolucao-do-site.test.ts.
import { isValidElement, type ReactElement } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const DEVOLUCAO = "00000000-0000-4000-8000-0000000000d1";
const UNIDADE = "00000000-0000-4000-8000-0000000000e1";
const UNIDADE_2 = "00000000-0000-4000-8000-0000000000e2";
const cenario = vi.hoisted(() => ({
  vende: true,
  respostas: {} as Record<string, { data: unknown; error: null | { code: string; message?: string } }>,
  chamadas: [] as { nome: string; argumentos: Record<string, unknown> }[],
}));
vi.mock("next/navigation", () => ({ redirect: (destino: string) => { throw new Error(`redirecionou para ${destino}`); } }));
const supabase = {
  rpc: async (nome: string, argumentos: Record<string, unknown> = {}) => {
    cenario.chamadas.push({ nome, argumentos });
    return cenario.respostas[nome] ?? { data: null, error: { code: "PGRST202" } };
  },
};
vi.mock("../../../lib/acesso/sessao", () => ({
  FalhaDoServico: class FalhaDoServico extends Error {},
  obterSessao: async () => ({ molde: { permissoes: { has: () => Boolean(cenario.vende) }, nome: null, vinculos: [], pendencias: { aprovacoes: 0, notas: 0 } }, usuario: { id: "u1" }, situacao: { usuario_ativo: true, sessao_no_turno: true, unidade_id: "00000000-0000-4000-8000-0000000000c1", unidade_nome: "Santa Cândida (teste)" }, supabase }),
}));

import { erroDaDevolucaoDoSite, lerDevolucoesDoSite, textoDoEstorno, type DevolucaoDoSite } from "../../../lib/loja/devolucoes-do-site";
import { aprovarReembolso, conferirUnidade, pedirEstornoDeNovo, recusarDevolucao } from "./acoes";
import DevolucoesDoSite from "./page";

// Os componentes de desenho sem estado são abertos aqui (a fila e o cartão de cada devolução).
const ABERTOS = new Set(["FilaDeDevolucoes", "CartaoDaDevolucao"]);
const aberto = (x: unknown): unknown =>
  isValidElement<Record<string, unknown>>(x) && typeof x.type === "function" && ABERTOS.has(x.type.name) ? aberto((x.type as (p: Record<string, unknown>) => unknown)(x.props)) : x;
function texto(v: unknown): string {
  const pedacos: string[] = [];
  const andar = (y: unknown): void => {
    const x = aberto(y);
    if (Array.isArray(x)) x.forEach(andar);
    else if (typeof x === "string" || typeof x === "number") pedacos.push(String(x));
    else if (isValidElement<Record<string, unknown>>(x)) andar(typeof x.type === "string" ? x.props.children : [x.props.titulo, x.props.subtitulo, x.props.acao, x.props.children]);
  };
  andar(v);
  return pedacos.join(" ").replace(/\s+/g, " ");
}
function elementos(y: unknown, criterio: (p: Record<string, unknown>) => boolean, achados: Record<string, unknown>[] = []): Record<string, unknown>[] {
  const v = aberto(y);
  if (Array.isArray(v)) for (const x of v) elementos(x, criterio, achados);
  else if (isValidElement<Record<string, unknown>>(v)) {
    if (criterio(v.props)) achados.push(v.props);
    for (const filho of Object.values(v.props)) elementos(filho, criterio, achados);
  }
  return achados;
}
const tela = async (parametros: Record<string, string> = {}) => (await DevolucoesDoSite({ searchParams: Promise.resolve(parametros) })) as ReactElement;
const formulario = (campos: Record<string, string>) => { const f = new FormData(); for (const [k, v] of Object.entries(campos)) f.set(k, v); return f; };
const destino = async (acao: Promise<unknown>) => { try { await acao; return "sem redirecionar"; } catch (e) { return (e as Error).message.replace("redirecionou para ", ""); } };

const devolucao = (mais: Record<string, unknown> = {}) => ({
  id: DEVOLUCAO, numero: 41, situacao: "pedida", provedor: "asaas", valor_centavos: 159_900, pedida_em: "2026-12-04T13:00:00Z",
  retirado_em: "2026-12-01T15:00:00Z", prazo_ate: "2026-12-09T03:00:00Z", recebida_em: null, aprovada_em: null, reembolsada_em: null, recusada_em: null,
  motivo_recusa: null, explicacao_recusa: null,
  pedido: { codigo: "PED234", nome: "Maria Cliente", whatsapp_mascarado: "(41) 9****-0001", situacao: "atendido" },
  venda: { numero: 812, situacao: "concluida" },
  unidades: [
    { id: UNIDADE, tipo: "aparelho", quantidade: 1, situacao: "aguardando", condicao: null, conferida_em: null, produto: "Galaxy A16", variacao: "128 GB", final_do_identificador: "0001" },
    { id: UNIDADE_2, tipo: "acessorio", quantidade: 2, situacao: "conferida", condicao: "novo", conferida_em: "2026-12-04T14:00:00Z", produto: "Capa", variacao: "Capa", final_do_identificador: null },
  ],
  estorno: { pagamento: "pago", situacao: null, falha: null, divergencia: null },
  contratos: [{ tipo: "chip", descricao: "Chip Ora 5G" }, { tipo: "ora_connect", descricao: "Ora Connect nº 7: ativacao · Plano 20 GB (concluida)" }],
  pode_decidir: true, pode_pedir_de_novo: false, ...mais,
});

beforeEach(() => {
  cenario.vende = true;
  cenario.respostas = {};
  cenario.chamadas = [];
});

describe("a fila \"Devoluções do site\" (ONLINE-005)", () => {
  it("só para quem vende na loja do turno; o banco sem a migration avisa; a resposta estranha é falha (nada some em silêncio)", async () => {
    cenario.vende = false;
    expect(texto(await tela())).toContain("Só quem vende nesta loja vê as devoluções do site.");
    expect(cenario.chamadas).toEqual([]);
    cenario.vende = true;
    expect(texto(await tela())).toContain("As devoluções do site ainda não estão disponíveis neste ambiente.");
    cenario.respostas.loja_devolucoes_da_loja = { data: null, error: { code: "57014" } };
    await expect(tela()).rejects.toThrow();
    cenario.respostas.loja_devolucoes_da_loja = { data: [devolucao(), { ...devolucao(), situacao: "sumida" }], error: null };
    await expect(tela()).rejects.toThrow();
    cenario.respostas.loja_devolucoes_da_loja = { data: [], error: null };
    const vazia = texto(await tela());
    for (const trecho of ["Nenhuma devolução esperando", "art. 49 do Código de Defesa do Consumidor", "O pedido pago no balcão não entra aqui: a troca dele segue a política da loja."]) {
      expect(vazia, trecho).toContain(trecho);
    }
  });

  it("pedida depois da retirada: as unidades a conferir (o IMEI digitado e a condição), os contratos a cancelar e a recusa do gerente; aprovar, só depois de conferir tudo", async () => {
    cenario.respostas.loja_devolucoes_da_loja = { data: [devolucao()], error: null };
    const t = await tela();
    const lido = texto(t);
    for (const trecho of ["Desistência nº 41", "Pedido PED234", "Maria Cliente", "R$ 1.599,00", "Unidades a conferir (1 de 2)", "Galaxy A16 · 128 GB · IMEI/ICCID com final 0001",
      "aguardando a conferência", "Capa · × 2", "conferida · Novo (lacrado)", "Contratos vendidos junto: cancele", "Chip: Chip Ora 5G",
      "Ora Connect: Ora Connect nº 7", "Decreto 7.962/2013, art. 5º, § 2º", "Recusar: a unidade trazida não é a vendida", "A unidade só volta ao estoque quando o gerente aprova o reembolso."]) {
      expect(lido, trecho).toContain(trecho);
    }
    expect(lido).not.toContain("Aprovar o reembolso");
    const conferir = elementos(t, (p) => p.action === conferirUnidade);
    expect(conferir).toHaveLength(1);
    expect(elementos(conferir[0]?.children, (p) => p.name === "unidade").map((p) => p.value)).toEqual([UNIDADE]);
    expect(elementos(conferir[0]?.children, (p) => p.name === "identificador" && p.required === true)).toHaveLength(1);
    expect(elementos(t, (p) => p.action === recusarDevolucao)).toHaveLength(1);
    expect(elementos(t, (p) => p.action === aprovarReembolso)).toHaveLength(0);
  });

  it("recebida: o gerente aprova (sem mais conferência); antes da retirada, aprova direto e não há o que recusar; sem o gerente, só o aviso", async () => {
    const conferidas = devolucao().unidades.map((u) => ({ ...u, situacao: "conferida", condicao: "novo" }));
    cenario.respostas.loja_devolucoes_da_loja = { data: [devolucao({ situacao: "recebida", unidades: conferidas }),
      devolucao({ id: "00000000-0000-4000-8000-0000000000d2", numero: 42, retirado_em: null, prazo_ate: null, venda: null, unidades: [], contratos: [] })], error: null };
    const t = await tela();
    expect(texto(t)).toContain("Aprovar o reembolso de R$ 1.599,00");
    expect(texto(t)).toContain("Ainda não retirado: a aprovação cancela o pedido");
    expect(elementos(t, (p) => p.action === aprovarReembolso)).toHaveLength(2);
    expect(elementos(t, (p) => p.action === conferirUnidade)).toHaveLength(0);
    expect(elementos(t, (p) => p.action === recusarDevolucao)).toHaveLength(1);
    cenario.respostas.loja_devolucoes_da_loja = { data: [devolucao({ situacao: "recebida", unidades: conferidas, pode_decidir: false })], error: null };
    const vendedor = await tela();
    expect(texto(vendedor)).toContain("O gerente da loja aprova o reembolso.");
    expect(elementos(vendedor, (p) => p.action === aprovarReembolso || p.action === recusarDevolucao)).toHaveLength(0);
  });

  it("o estorno a caminho, o incerto na conciliação com a nova tentativa só do Dono, e as fechadas dos últimos 30 dias", async () => {
    cenario.respostas.loja_devolucoes_da_loja = { data: [
      devolucao({ situacao: "reembolso_aprovado", estorno: { pagamento: "pago", situacao: "incerto", falha: null, divergencia: "estorno da desistência sem resposta da Asaas: confira no painel antes de pedir de novo" }, pode_pedir_de_novo: true }),
      devolucao({ id: "00000000-0000-4000-8000-0000000000d3", numero: 43, situacao: "recusada", motivo_recusa: "unidade_divergente", explicacao_recusa: "O IMEI trazido não é o vendido" }),
      devolucao({ id: "00000000-0000-4000-8000-0000000000d4", numero: 44, situacao: "reembolsada", estorno: { pagamento: "estornado", situacao: "feito", falha: null, divergencia: null } }),
    ], error: null };
    const t = await tela();
    const lido = texto(t);
    for (const trecho of ["Estorno sem resposta da Asaas: confira no painel da Asaas antes de pedir de novo (só o Dono).", "Conciliação: estorno da desistência sem resposta da Asaas",
      "Pedir o estorno de novo pela Asaas (só o Dono)", "O servidor consulta antes de enviar: o estorno feito não sai duas vezes.",
      "Fechadas nos últimos 30 dias", "Nº 43", "O IMEI trazido não é o vendido", "Recusada", "Nº 44", "Reembolsada"]) {
      expect(lido, trecho).toContain(trecho);
    }
    expect(elementos(t, (p) => p.action === pedirEstornoDeNovo)).toHaveLength(1);
  });

  it("as mensagens do resultado e do erro vêm só do catálogo (o endereço não injeta texto)", async () => {
    cenario.respostas.loja_devolucoes_da_loja = { data: [], error: null };
    expect(texto(await tela({ ok: "aprovada" }))).toContain("Reembolso aprovado: as unidades voltaram ao estoque");
    expect(texto(await tela({ erro: "identificador" }))).toContain("Confira o IMEI/ICCID: a unidade trazida precisa ser a que foi vendida.");
    const estranho = texto(await tela({ ok: "<script>", erro: "toString" }));
    expect(estranho).not.toContain("<script>");
    expect(estranho).not.toContain("toString");
  });
});

describe("as ações da loja (ONLINE-005)", () => {
  it("conferir: a forma antes do banco, os argumentos, o resultado e a recusa do IMEI", async () => {
    expect(await destino(conferirUnidade(formulario({ devolucao: "x", unidade: UNIDADE, condicao: "novo" })))).toBe("/reservas-do-site/devolucoes?erro=nao_encontrada");
    expect(await destino(conferirUnidade(formulario({ devolucao: DEVOLUCAO, unidade: UNIDADE, condicao: "usado" })))).toBe("/reservas-do-site/devolucoes?erro=condicao");
    expect(cenario.chamadas).toEqual([]);
    cenario.respostas.loja_devolucao_conferir = { data: "conferida", error: null };
    expect(await destino(conferirUnidade(formulario({ devolucao: DEVOLUCAO, unidade: UNIDADE, identificador: " 3520 0000 0000 0001 ", condicao: "seminovo" }))))
      .toBe("/reservas-do-site/devolucoes?ok=conferida");
    expect(cenario.chamadas.at(-1)).toEqual({ nome: "loja_devolucao_conferir", argumentos: { p_devolucao: DEVOLUCAO, p_unidade: UNIDADE, p_identificador: "3520 0000 0000 0001", p_condicao: "seminovo" } });
    cenario.respostas.loja_devolucao_conferir = { data: "recebida", error: null };
    expect(await destino(conferirUnidade(formulario({ devolucao: DEVOLUCAO, unidade: UNIDADE, condicao: "novo" })))).toBe("/reservas-do-site/devolucoes?ok=recebida");
    cenario.respostas.loja_devolucao_conferir = { data: null, error: { code: "22023", message: "Confira o IMEI/ICCID: a unidade devolvida precisa ser a que foi vendida" } };
    expect(await destino(conferirUnidade(formulario({ devolucao: DEVOLUCAO, unidade: UNIDADE, condicao: "novo" })))).toBe("/reservas-do-site/devolucoes?erro=identificador");
  });

  it("recusar: o motivo de 3 a 200 letras, a recusa repetida e a de quem não é gerente", async () => {
    expect(await destino(recusarDevolucao(formulario({ devolucao: DEVOLUCAO, motivo: "ab" })))).toBe("/reservas-do-site/devolucoes?erro=motivo");
    cenario.respostas.loja_devolucao_recusar = { data: true, error: null };
    expect(await destino(recusarDevolucao(formulario({ devolucao: DEVOLUCAO, motivo: "O IMEI trazido não é o vendido" })))).toBe("/reservas-do-site/devolucoes?ok=recusada");
    expect(cenario.chamadas.at(-1)?.argumentos).toEqual({ p_devolucao: DEVOLUCAO, p_explicacao: "O IMEI trazido não é o vendido" });
    cenario.respostas.loja_devolucao_recusar = { data: false, error: null };
    expect(await destino(recusarDevolucao(formulario({ devolucao: DEVOLUCAO, motivo: "De novo" })))).toBe("/reservas-do-site/devolucoes?ok=ja_recusada");
    cenario.respostas.loja_devolucao_recusar = { data: null, error: { code: "42501", message: "Só o gerente da loja decide a devolução pelo site" } };
    expect(await destino(recusarDevolucao(formulario({ devolucao: DEVOLUCAO, motivo: "De novo" })))).toBe("/reservas-do-site/devolucoes?erro=sem_permissao");
  });

  it("aprovar: a senha recente leva à confirmação e volta para a fila; a aprovação repetida, a já estornada, a da venda e a do pedido não retirado", async () => {
    cenario.respostas.loja_devolucao_aprovar = { data: null, error: { code: "OR033" } };
    expect(await destino(aprovarReembolso(formulario({ devolucao: DEVOLUCAO })))).toBe("/conta/confirmar?volta=%2Freservas-do-site%2Fdevolucoes");
    const casos: [Record<string, unknown>, string][] = [
      [{ situacao: "reembolso_aprovado", repetida: true }, "ja_aprovada"],
      [{ situacao: "reembolsada", repetida: false, venda_devolucao: 9 }, "reembolsada"],
      [{ situacao: "reembolso_aprovado", repetida: false, venda_devolucao: 9 }, "aprovada"],
      [{ situacao: "reembolso_aprovado", repetida: false, venda_devolucao: null }, "aprovada_pedido"],
    ];
    for (const [data, ok] of casos) {
      cenario.respostas.loja_devolucao_aprovar = { data, error: null };
      expect(await destino(aprovarReembolso(formulario({ devolucao: DEVOLUCAO }))), ok).toBe(`/reservas-do-site/devolucoes?ok=${ok}`);
    }
    cenario.respostas.loja_devolucao_aprovar = { data: null, error: { code: "22023", message: "Confira todas as unidades antes de aprovar o reembolso" } };
    expect(await destino(aprovarReembolso(formulario({ devolucao: DEVOLUCAO })))).toBe("/reservas-do-site/devolucoes?erro=conferir_antes");
  });

  it("o estorno de novo: o Dono com a senha recente, o motivo, o já pedido e o que não espera nova tentativa", async () => {
    expect(await destino(pedirEstornoDeNovo(formulario({ devolucao: DEVOLUCAO, motivo: "" })))).toBe("/reservas-do-site/devolucoes?erro=motivo");
    cenario.respostas.loja_devolucao_estorno_de_novo = { data: null, error: { code: "OR033" } };
    expect(await destino(pedirEstornoDeNovo(formulario({ devolucao: DEVOLUCAO, motivo: "Conferi no painel" })))).toBe("/conta/confirmar?volta=%2Freservas-do-site%2Fdevolucoes");
    cenario.respostas.loja_devolucao_estorno_de_novo = { data: "pedido_de_novo", error: null };
    expect(await destino(pedirEstornoDeNovo(formulario({ devolucao: DEVOLUCAO, motivo: "Conferi no painel" })))).toBe("/reservas-do-site/devolucoes?ok=estorno_de_novo");
    expect(cenario.chamadas.at(-1)?.argumentos).toEqual({ p_devolucao: DEVOLUCAO, p_motivo: "Conferi no painel" });
    cenario.respostas.loja_devolucao_estorno_de_novo = { data: "ja_pedido", error: null };
    expect(await destino(pedirEstornoDeNovo(formulario({ devolucao: DEVOLUCAO, motivo: "Conferi no painel" })))).toBe("/reservas-do-site/devolucoes?ok=estorno_ja_pedido");
    cenario.respostas.loja_devolucao_estorno_de_novo = { data: null, error: { code: "22023", message: "Este estorno não está à espera de uma nova tentativa" } };
    expect(await destino(pedirEstornoDeNovo(formulario({ devolucao: DEVOLUCAO, motivo: "Conferi no painel" })))).toBe("/reservas-do-site/devolucoes?erro=estorno");
  });
});

describe("a leitura e as mensagens (lib/loja/devolucoes-do-site)", () => {
  it("cada recusa do banco vira a mensagem certa (pela mensagem da função, só no 22023)", () => {
    const casos: [string, string, string][] = [
      ["P0002", "Devolução não encontrada", "nao_encontrada"],
      ["42501", "Só o Dono pede o estorno de novo", "sem_permissao"],
      ["22023", "Informe a condição da unidade devolvida: novo, seminovo ou avariado", "condicao"],
      ["22023", "Informe o motivo", "motivo"],
      ["22023", "O motivo tem até 200 letras", "motivo"],
      ["22023", "Esta devolução não espera conferência (situação: recusada)", "sem_conferencia"],
      ["22023", "O pedido não foi retirado: não há unidade a conferir nem a recusar", "nao_retirado"],
      ["22023", "Esta devolução foi recusada", "recusada"],
      ["22023", "O reembolso desta devolução já foi aprovado", "aprovada"],
      ["22023", "O pagamento pelo site deste pedido não está pago: confira a conciliação", "nao_pago"],
      ["22023", "A venda deste pedido não está concluída: resolva pelo PDV", "pdv"],
      ["22023", "Um item deste pedido já foi devolvido no balcão: resolva pelo PDV", "pdv"],
      ["22023", "Só o reembolso aprovado e ainda não feito se pede de novo", "estorno"],
      ["22023", "Só o pagamento pago pela PicPay se estorna", "estorno"],
      ["57014", "canceling statement due to statement timeout", "falha"],
    ];
    for (const [code, message, esperado] of casos) expect(erroDaDevolucaoDoSite({ code, message }), message).toBe(esperado);
    expect(erroDaDevolucaoDoSite(null)).toBe("falha");
  });

  it("o estorno em uma frase, de cada provedor; nulo antes da aprovação", () => {
    const d = (provedor: string, situacao: string | null, mais: Record<string, unknown> = {}) =>
      (lerDevolucoesDoSite([devolucao({ provedor, estorno: { pagamento: "pago", situacao, falha: null, divergencia: null, ...mais } })]) as DevolucaoDoSite[])[0] as DevolucaoDoSite;
    expect(textoDoEstorno(d("asaas", null))).toBeNull();
    expect(textoDoEstorno(d("asaas", "a_enviar"))).toBe("Estorno na fila do servidor, para a Asaas.");
    expect(textoDoEstorno(d("asaas", "recusado", { falha: "a Asaas recusou (400)" }))).toBe("A Asaas não fez o estorno: a Asaas recusou (400).");
    expect(textoDoEstorno(d("picpay", "pedido"))).toBe("Estorno pedido à PicPay: o servidor envia em instantes.");
    expect(textoDoEstorno(d("picpay", "recusado"))).toBe("A PicPay não fez o estorno.");
    expect(textoDoEstorno(d("picpay", null, { pagamento: "estornado" }))).toBe("Pagamento estornado pela PicPay.");
    expect(lerDevolucoesDoSite({})).toBeNull();
    expect(lerDevolucoesDoSite([devolucao({ unidades: [{ id: "x" }] })])).toBeNull();
  });
});
