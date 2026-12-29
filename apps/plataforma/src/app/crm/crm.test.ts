// Funil e agenda (L5b) com a sessão e o Supabase SIMULADOS: nenhuma credencial, nenhuma rede, dados fictícios.
// Confere quem vê o quê, o que as ações mandam ao banco e como os erros voltam. As regras do banco estão
// provadas em packages/banco/src/crm.test.ts.
import { isValidElement, type ReactElement } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const LOJA = "00000000-0000-4000-8000-0000000000cc";
const EU = "00000000-0000-4000-8000-0000000000ab";
const COLEGA = "00000000-0000-4000-8000-0000000000ac";
const OP = "00000000-0000-4000-9000-0000000000a1";
const CLIENTE = "00000000-0000-4000-9000-0000000000a2";
const ATIV = "00000000-0000-4000-9000-0000000000a3";
const VENDA = "00000000-0000-4000-9000-0000000000a4";

const cenario = vi.hoisted(() => ({
  permissoes: new Set<string>(),
  chamadas: [] as { nome: string; argumentos: Record<string, unknown> }[],
  respostas: {} as Record<string, { data: unknown; error: null | { code: string; message?: string } }>,
}));

vi.mock("next/headers", () => ({ cookies: async () => ({ getAll: () => [], set: () => undefined }) }));
vi.mock("next/navigation", () => ({
  redirect: (destino: string) => { throw new Error(`redirecionou para ${destino}`); },
  notFound: () => { throw new Error("não encontrado"); },
}));

const sessaoFicticia = {
  // VEL-b: as permissões vêm no molde da sessão, pela mesma regra do rpc simulado.
  get molde() { return { permissoes: { has: (p: string) => Boolean(cenario.permissoes.has(p)) }, nome: null, vinculos: [], pendencias: { aprovacoes: 0, notas: 0 } }; },
  usuario: { id: EU },
  situacao: { usuario_ativo: true, sessao_no_turno: true, unidade_id: LOJA, unidade_nome: "Santa Cândida (teste)", turno_termina_em: "2026-11-11T23:00:00Z" },
  supabase: {
    rpc: async (nome: string, argumentos: Record<string, unknown> = {}) => {
      if (nome === "tem_permissao") return { data: cenario.permissoes.has(String(argumentos.p_permissao)), error: null };
      cenario.chamadas.push({ nome, argumentos });
      return cenario.respostas[nome] ?? { data: null, error: null };
    },
  },
};
vi.mock("../../lib/acesso/sessao", () => ({ FalhaDoServico: class extends Error {}, obterSessao: async () => sessaoFicticia }));

import Oportunidade from "./[id]/page";
import { anotarOportunidade, atribuirOportunidade, criarAtividade, encerrarAtividade, moverOportunidade, registrarOportunidade } from "./acoes";
import { atenderEncomenda, encerrarEncomenda, registrarEncomenda, reservarEncomenda } from "./encomendas/acoes";
import Agenda from "./agenda/page";
import Encomendas from "./encomendas/page";
import Funil from "./page";

function texto(v: unknown): string {
  if (Array.isArray(v)) return v.map(texto).join(" ");
  if (typeof v === "string" || typeof v === "number") return String(v);
  if (isValidElement<Record<string, unknown>>(v)) return Object.values(v.props).map(texto).join(" ");
  if (v && typeof v === "object") return Object.values(v).map(texto).join(" ");
  return "";
}
const limpar = (v: unknown) => texto(v).replace(/\s+/g, " ");
const destinoDe = async (acao: Promise<unknown>) => {
  try { await acao; } catch (e) { return (e as Error).message.replace("redirecionou para ", ""); }
  throw new Error("a ação não redirecionou");
};
const formulario = (campos: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(campos)) f.set(k, v);
  return f;
};
const oportunidade = (mudancas: Record<string, unknown> = {}) => ({
  id: OP, numero: 9, cliente: "Maria Teste", cliente_id: CLIENTE, interesse: "Galaxy A15", origem: "whatsapp", etapa: "proposta", responsavel: "Ana",
  responsavel_id: EU, proximo_passo: "Ligar", proximo_passo_em: "2026-11-10T13:00:00Z", atrasada: true, valor_estimado: 149_900, motivo_perda: null,
  criado_em: "2026-11-01T13:00:00Z", encerrado_em: null, ...mudancas,
});

beforeEach(() => {
  cenario.permissoes = new Set();
  cenario.chamadas = [];
  cenario.respostas = {};
});

describe("/crm/encomendas", () => {
  it.each([CLIENTE, "invalido", undefined])("pagina a fila sem perder um cliente válido: %s", async (cliente) => {
    cenario.permissoes = new Set(["crm.atender", "cliente.buscar"]);
    cenario.respostas.encomendas_da_loja = {
      data: Array.from({ length: 31 }, (_, n) => ({ id: String(n), sku: "CAPA", cliente_id: CLIENTE, produto: "Capa" })),
      error: null,
    };
    const tela = limpar(await Encomendas({ searchParams: Promise.resolve({ pagina: "1", cliente, aviso: "criada" }) }));
    const links = tela.match(/\/crm\/encomendas\?[^ ]+/g);
    const sufixo = cliente === CLIENTE ? "&cliente=" + CLIENTE : "";
    expect(links).toEqual(["/crm/encomendas?pagina=0" + sufixo, "/crm/encomendas?pagina=2" + sufixo]);
    expect(tela.includes("Registrar encomenda")).toBe(cliente === CLIENTE);
    expect(cenario.chamadas).toEqual([{ nome: "encomendas_da_loja", argumentos: { p_pagina: 1 } }]);
  });
});

describe("/crm (funil)", () => {
  it("sem crm.atender: aviso e nada mais", async () => {
    expect(limpar(await Funil({ searchParams: Promise.resolve({}) }) as ReactElement)).toContain("Seu papel não atende clientes nesta loja");
  });

  it("quem atende vê as suas por etapa, o atraso e as encerradas; gerência filtra as próprias", async () => {
    cenario.permissoes = new Set(["crm.atender", "cliente.buscar"]);
    cenario.respostas.crm_funil = { data: { gerencia: true, oportunidades: [
      oportunidade(), oportunidade({ id: "x2", numero: 10, cliente: "João", responsavel: "Bia", responsavel_id: COLEGA, etapa: "novo", proximo_passo: null, proximo_passo_em: null, atrasada: false }),
      oportunidade({ id: "x3", numero: 11, etapa: "perdida", motivo_perda: "preco", proximo_passo: null, encerrado_em: "2026-11-09T13:00:00Z" }),
    ] }, error: null };
    const t = limpar(await Funil({ searchParams: Promise.resolve({}) }) as ReactElement);
    for (const trecho of ["2 em andamento, 1 com o próximo passo atrasado", "Maria Teste", "João", "R$ 1.499,00", "atrasado: Ligar", "Bia", "nº 11 · Maria Teste", "Preço", "A criação de oportunidades"]) {
      expect(t).toContain(trecho);
    }
    expect(t).not.toMatch(/Nova oportunidade|Registrar oportunidade/);
    const minhas = limpar(await Funil({ searchParams: Promise.resolve({ ver: "minhas" }) }) as ReactElement);
    expect(minhas).toContain("1 em andamento");
    expect(minhas).not.toContain("João");
  });
});

describe("/crm/[id]", () => {
  const detalhe = (mudancas: Record<string, unknown> = {}) => ({
    id: OP, numero: 9, origem: "whatsapp", campanha: "Black Friday", interesse: "Galaxy A15", valor_estimado: 149_900, etapa: "proposta", proximo_passo: "Ligar",
    proximo_passo_em: "2026-11-12T13:00:00Z", motivo_perda: null, observacao: null, venda_id: null, criado_em: "2026-11-01T13:00:00Z", encerrado_em: null,
    responsavel_id: EU, gerencia: false, responsavel: "Ana", atendente: "Ana", cliente: { id: CLIENTE, nome: "Maria Teste", telefone: "(41) •••••-0001" },
    eventos: [{ tipo: "responsavel", de: "Bia", para: "Ana", texto: "Folga", usuario: "Dono", em: "2026-11-02T13:00:00Z" }, { tipo: "etapa", de: "novo", para: "proposta", texto: null, usuario: "Ana", em: "2026-11-01T14:00:00Z" }],
    atividades: [{ id: ATIV, tipo: "ligacao", descricao: "Ligar sobre a proposta", vence_em: "2026-11-10T13:00:00Z", situacao: "aberta", resultado: null, atrasada: true, responsavel: "Ana" }],
    equipe: null, ...mudancas,
  });
  const abrir = () => Oportunidade({ params: Promise.resolve({ id: OP }), searchParams: Promise.resolve({ ok: "movida" }) });

  it("aberta: consulta o andamento e o histórico, anota e agenda durante a pausa", async () => {
    cenario.permissoes = new Set(["cliente.buscar"]);
    cenario.respostas.oportunidade_detalhe = { data: detalhe(), error: null };
    const t = limpar(await abrir() as ReactElement);
    for (const trecho of ["Oportunidade nº 9", "Maria Teste", "Proposta", "WhatsApp · Black Friday", "R$ 1.499,00", "A criação de oportunidades",
      "Ligar sobre a proposta", "atrasada", "Dono trocou o responsável", "Bia → Ana", "Ana mudou a etapa", "Novo → Proposta", "Anotar", "Agendar atividade"]) {
      expect(t).toContain(trecho);
    }
    expect(t).not.toMatch(/Mudar etapa ou próximo passo|Marcar como (perdida|ganha)|Reabrir|Trocar o responsável|Oportunidade atualizada/);
  });

  it("gerência agenda para a equipe e vê o motivo de perda da encerrada; sem acesso retorna 404", async () => {
    cenario.respostas.oportunidade_detalhe = { data: detalhe({ gerencia: true, equipe: [{ id: EU, nome: "Ana" }, { id: COLEGA, nome: "Bia" }] }), error: null };
    const aberta = limpar(await abrir() as ReactElement);
    expect(aberta).not.toMatch(/Trocar o responsável|Mudar etapa ou próximo passo|Marcar como (perdida|ganha)/);
    expect(aberta).toContain("Agendar atividade");
    expect(aberta).toContain("Bia");
    cenario.respostas.oportunidade_detalhe = { data: detalhe({ gerencia: true, etapa: "perdida", motivo_perda: "preco", observacao: "Mais barato", proximo_passo: null, encerrado_em: "2026-11-09T13:00:00Z" }), error: null };
    const t = limpar(await abrir() as ReactElement);
    expect(t).not.toContain("Reabrir");
    expect(t).toContain("Preço: Mais barato");
    expect(t).not.toContain("Marcar como perdida");
    cenario.respostas.oportunidade_detalhe = { data: null, error: { code: "P0002" } };
    await expect(abrir()).rejects.toThrow("não encontrado");
  });
});

describe("/crm/agenda", () => {
  it("lista as abertas com atraso, cliente e oportunidade; a gerência vê o responsável", async () => {
    cenario.permissoes = new Set(["crm.atender"]);
    cenario.respostas.crm_agenda = { data: { gerencia: true, atividades: [{ id: ATIV, tipo: "ligacao", descricao: "Ligar sobre a proposta", vence_em: "2026-11-10T13:00:00Z",
      atrasada: true, responsavel: "Bia", responsavel_id: COLEGA, cliente: "Maria Teste", cliente_id: CLIENTE, oportunidade_id: OP, oportunidade_numero: 9 }] }, error: null };
    const t = limpar(await Agenda({ searchParams: Promise.resolve({ ok: "feita" }) }) as ReactElement);
    for (const trecho of ["Agenda da loja", "1 atividade(s) em aberto, 1 atrasada(s)", "Ligar sobre a proposta", "Bia", "Maria Teste", "oportunidade nº 9", "Atividade concluída.", "Nova tarefa"]) {
      expect(t).toContain(trecho);
    }
  });
});

describe("ações do funil e da agenda", () => {
  it("formulários antigos de criação e reatribuição voltam com o aviso de pausa e nenhuma RPC", async () => {
    expect(await destinoDe(registrarOportunidade(formulario({ cliente_id: CLIENTE, origem: "loja", interesse: "Galaxy" })))).toBe("/crm?erro=funil_pausado");
    expect(await destinoDe(atribuirOportunidade(formulario({ oportunidade: OP, responsavel: COLEGA, motivo: "Folga da Ana" })))).toBe(`/crm/${OP}?erro=funil_pausado`);
    expect(cenario.chamadas).toEqual([]);
  });

  it.each(["contato", "proposta", "negociacao", "ganha", "perdida", "novo"])("a ação antiga de etapa %s não grava nem altera o próximo passo", async (etapa) => {
    const dados = formulario({ oportunidade: OP, etapa, venda: VENDA, motivo_perda: "preco", motivo: "Cliente voltou",
      proximo_passo: "Ligar", proximo_passo_em: "2026-11-12T10:00" });
    expect(await destinoDe(moverOportunidade(dados))).toBe(`/crm/${OP}?erro=funil_pausado`);
    expect(cenario.chamadas).toEqual([]);
  });

  it("encomendas mantêm suas quatro ações independentes do funil", async () => {
    cenario.respostas.encomenda_reservar = { data: "reservada", error: null };
    cenario.respostas.encomenda_atender = { data: true, error: null };
    expect(await destinoDe(registrarEncomenda(formulario({ cliente: CLIENTE, chave: OP, sku: "SKU-TESTE" })))).toBe("/crm/encomendas?aviso=criada");
    expect(await destinoDe(reservarEncomenda(formulario({ id: OP })))).toBe("/crm/encomendas?aviso=reservada");
    expect(await destinoDe(atenderEncomenda(formulario({ id: OP })))).toBe("/vender");
    expect(await destinoDe(encerrarEncomenda(formulario({ id: OP, confirmar: "sim" })))).toBe("/crm/encomendas?aviso=encerrada");
    expect(cenario.chamadas.map((c) => c.nome)).toEqual(["encomenda_registrar", "encomenda_reservar", "encomenda_atender", "encomenda_encerrar"]);
  });

  it("anotar, agendar e encerrar validam antes e voltam para a tela de origem", async () => {
    expect(await destinoDe(anotarOportunidade(formulario({ oportunidade: OP, nota: "ok" })))).toBe(`/crm/${OP}?erro=nota`);
    expect(await destinoDe(anotarOportunidade(formulario({ oportunidade: OP, nota: "Ligar depois das 18h" })))).toBe(`/crm/${OP}?ok=anotada`);
    expect(await destinoDe(criarAtividade(formulario({ voltar: "agenda", tipo: "tarefa", descricao: "Vitrine", vence_em: "" })))).toBe("/crm/agenda?erro=atividade");
    expect(await destinoDe(criarAtividade(formulario({ oportunidade: OP, tipo: "ligacao", descricao: "Ligar", vence_em: "2026-11-12T09:00", responsavel: COLEGA })))).toBe(`/crm/${OP}?ok=agendada`);
    expect(await destinoDe(encerrarAtividade(formulario({ atividade: ATIV, voltar: "agenda", decisao: "feita", resultado: "ok" })))).toBe("/crm/agenda?erro=resultado");
    expect(await destinoDe(encerrarAtividade(formulario({ atividade: ATIV, voltar: "agenda", decisao: "cancelada", resultado: "Cliente desmarcou" })))).toBe("/crm/agenda?ok=cancelada");
    expect(cenario.chamadas.map((c) => c.nome)).toEqual(["oportunidade_anotar", "atividade_criar", "atividade_encerrar"]);
    expect(cenario.chamadas[1]?.argumentos.p_dados).toEqual({ tipo: "ligacao", descricao: "Ligar", vence_em: "2026-11-12T09:00:00-03:00", oportunidade: OP, responsavel: COLEGA });
    expect(cenario.chamadas[2]?.argumentos).toEqual({ p_atividade: ATIV, p_feita: false, p_resultado: "Cliente desmarcou" });
  });
});
