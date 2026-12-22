// A caixa de entrada do WhatsApp oficial (lote WHATS-b; ORA-WHATS-001 a 006) com a sessão e o Supabase SIMULADOS: nenhuma
// credencial, nenhuma rede, dados fictícios. Confere quem vê o quê, o que as ações mandam ao banco e como os erros voltam.
// As regras do banco (loja do turno, janela de 24 horas, consentimento, limites, história) estão provadas em
// packages/banco/src/whatsapp-caixa.test.ts; a rota do aviso da Meta, em app/api/whatsapp/aviso/route.test.ts.
import { isValidElement, type ReactElement } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const LOJA = "00000000-0000-4000-8000-0000000000cc";
const OUTRA_LOJA = "00000000-0000-4000-8000-0000000000cd";
const EU = "00000000-0000-4000-8000-0000000000ab";
const COLEGA = "00000000-0000-4000-8000-0000000000ac";
const CONVERSA = "00000000-0000-4000-9000-0000000000b1";
const CLIENTE = "00000000-0000-4000-9000-0000000000b2";
const MODELO = "00000000-0000-4000-9000-0000000000b3";
const ETIQUETA = "00000000-0000-4000-9000-0000000000b4";
const RESPOSTA = "00000000-0000-4000-9000-0000000000b5";
const OPORTUNIDADE = "00000000-0000-4000-9000-0000000000b6";
const CHAVE = "form:00000000-0000-4000-8000-00000000c001";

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
  get molde() { return { permissoes: { has: (p: string) => cenario.permissoes.has(p) }, nome: null, vinculos: [], pendencias: { aprovacoes: 0, notas: 0 } }; },
  usuario: { id: EU },
  situacao: { usuario_ativo: true, sessao_no_turno: true, unidade_id: LOJA, unidade_nome: "Santa Cândida (teste)", turno_termina_em: "2026-12-03T23:00:00Z" },
  supabase: {
    from: (nome: string) => { throw new Error(`a caixa de entrada não lê tabelas (${nome})`); },
    rpc: async (nome: string, argumentos: Record<string, unknown> = {}) => {
      cenario.chamadas.push({ nome, argumentos });
      return cenario.respostas[nome] ?? { data: null, error: null };
    },
  },
};
vi.mock("../../lib/acesso/sessao", () => ({ FalhaDoServico: class extends Error {}, obterSessao: async () => sessaoFicticia }));

import {
  ajustesDoFormulario, campanhaDoAnuncio, camposDoModelo, erroDoAtendimento, haQuanto, textoDaResposta,
} from "../../lib/atendimento/regras";
import { SugestaoDaIa } from "../ia/SugestaoDaIa";
import Conversa from "./[id]/page";
import {
  ajustar, atribuir, definirFinalidade, encerrar, enviarModelo, etiquetar, iniciarConversa, registrarOportunidade, responder, salvarEtiqueta,
  salvarResposta, transferir, vincularCliente,
} from "./acoes";
import Ajustes from "./ajustes/page";
import Caixa from "./page";

function texto(v: unknown): string {
  if (Array.isArray(v)) return v.map(texto).join(" ");
  if (typeof v === "string" || typeof v === "number") return String(v);
  if (isValidElement<Record<string, unknown>>(v)) return Object.values(v.props).map(texto).join(" ");
  if (v && typeof v === "object") return Object.values(v).map(texto).join(" ");
  return "";
}
const limpar = (v: unknown) => texto(v).replace(/\s+/g, " ");
/** As ações dos formulários da tela (o que cada pessoa pode mandar ao banco por ela). */
function formularios(v: unknown, saida: unknown[] = []): unknown[] {
  if (Array.isArray(v)) for (const x of v) formularios(x, saida);
  else if (isValidElement<Record<string, unknown>>(v)) {
    if (v.type === "form") saida.push(v.props.action);
    for (const p of Object.values(v.props)) formularios(p, saida);
  }
  return saida;
}
/** Os elementos da tela que passam no filtro (os componentes não são abertos: vê-se só o que a tela passa a eles). */
function elementos(v: unknown, filtro: (e: ReactElement<Record<string, unknown>>) => boolean, saida: ReactElement<Record<string, unknown>>[] = []) {
  if (Array.isArray(v)) for (const x of v) elementos(x, filtro, saida);
  else if (isValidElement<Record<string, unknown>>(v)) {
    if (filtro(v)) saida.push(v);
    for (const p of Object.values(v.props)) elementos(p, filtro, saida);
  }
  return saida;
}
const destinoDe = async (acao: Promise<unknown>) => {
  try { await acao; } catch (e) { return (e as Error).message.replace("redirecionou para ", ""); }
  throw new Error("a ação não redirecionou");
};
const formulario = (campos: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(campos)) f.set(k, v);
  return f;
};
const busca = (parametros: Record<string, string> = {}) => ({ searchParams: Promise.resolve(parametros) });
const ultima = () => cenario.chamadas.at(-1);

const conversaDaCaixa = (mudancas: Record<string, unknown> = {}) => ({
  id: CONVERSA, numero: 12, nome: "Carla (teste)", telefone: "(41) 9****-0001", cliente_id: CLIENTE, atendente: null, atendente_id: null, minha: false,
  loja: "Santa Cândida (teste)", situacao: "aberta", modo: "humano", pede_humano: false, aguardando_desde: "2026-12-03T12:00:00Z", atrasada: false,
  janela_aberta: true, origem: "cliente", ultima_mensagem_em: "2026-12-03T12:00:00Z", encerrada_em: null,
  ultima: { direcao: "entrada", tipo: "texto", texto: "Oi, o meu pedido chegou?", situacao: "recebida" }, etiquetas: [{ nome: "Troca", cor: "amarelo" }], ...mudancas,
});
const modelo = (mudancas: Record<string, unknown> = {}) => ({ id: MODELO, nome: "pedido_pronto", finalidade: "pedido", corpo: "Olá, {{1}}! O pedido {{2}} está pronto.", parametros: ["1", "2"], ...mudancas });
const caixa = (mudancas: Record<string, unknown> = {}) => ({
  gerencia: false, rede: false, ligado: true, sla_minutos: 15, cliente: null, modelos: [],
  contagens: { minhas: 1, sem_dono: 2, loja: 3, sem_loja: 0, atrasadas: 1, pedem_humano: 1 }, conversas: [conversaDaCaixa()], ...mudancas,
});
const conversa = (mudancas: Record<string, unknown> = {}) => ({
  id: CONVERSA, numero: 12, situacao: "aberta", modo: "humano", pede_humano: false, aguardando_desde: null, sla_minutos: 15, atrasada: false,
  janela_aberta_ate: "2026-12-04T12:00:00Z", aberta_em: "2026-12-03T11:00:00Z", encerrada_em: null, origem: "cliente", campanha: null,
  loja: { id: LOJA, nome: "Santa Cândida (teste)" }, atendente: { id: EU, nome: "Ana (teste)" }, eu: EU, gerencia: false, rede: false,
  contato: { nome: "Carla (perfil)", telefone: "(41) 9****-0001", so_identificador: false },
  cliente: { id: CLIENTE, numero: 31, nome: "Carla (teste)", telefone: "(41) 9****-0001", ativo: true, servico: true, pos_venda: false, numero_confere: true },
  oportunidades: [], eventos: [{ tipo: "aberta", detalhe: null, de: null, para: null, quem: null, quando: "2026-12-03T11:00:00Z" }], anteriores: [],
  mensagens: [
    { id: 1, direcao: "entrada", tipo: "texto", texto: "Oi, o meu pedido chegou?", situacao: "recebida", erro: null, autor: null, ocorrido_em: "2026-12-03T11:00:00Z", modelo: null },
    { id: 2, direcao: "saida", tipo: "texto", texto: "Chegou, pode vir buscar.", situacao: "entregue", erro: null, autor: "Ana (teste)", ocorrido_em: "2026-12-03T11:05:00Z", modelo: null },
  ],
  etiquetas: [{ id: ETIQUETA, nome: "Troca", cor: "amarelo", posta: true }], respostas: [{ atalho: "horario", texto: "Abrimos das 9h às 19h." }],
  modelos: [modelo()], atendentes: [{ id: EU, nome: "Ana (teste)" }, { id: COLEGA, nome: "Bia (teste)" }], lojas: [{ id: LOJA, nome: "Santa Cândida (teste)" }],
  ...mudancas,
});
const ajustes = (mudancas: Record<string, unknown> = {}) => ({
  rede: true, loja: { id: LOJA, nome: "Santa Cândida (teste)" },
  ajustes: { sla_minutos: 15, modelos_por_cliente_dia: 2, modelos_por_atendente_hora: 20, palavras_humano: ["atendente", "pessoa"], unidade_padrao_id: null, retencao_dias: null },
  numero: null, numeros_livres: [{ phone_number_id: "109876543210", numero_exibicao: "+55 41 3000-0000", registrado_em: "2026-12-03T10:00:00Z" }],
  modelos: [
    { id: MODELO, nome: "pedido_pronto", idioma: "pt_BR", categoria: "UTILITY", situacao: "APPROVED", finalidade: null, parametros: 2, cabecalho: "nenhum", extras_com_variavel: false, corpo: "Olá, {{1}}!", sincronizado_em: "2026-12-03T10:00:00Z" },
    { id: "00000000-0000-4000-9000-0000000000b7", nome: "promocao_natal", idioma: "pt_BR", categoria: "MARKETING", situacao: "APPROVED", finalidade: null, parametros: 0, cabecalho: "nenhum", extras_com_variavel: false, corpo: "Promoção", sincronizado_em: "2026-12-03T10:00:00Z" },
  ],
  etiquetas: [{ id: ETIQUETA, nome: "Troca", cor: "amarelo", ativa: true, em_uso: 1 }], respostas: [{ id: RESPOSTA, atalho: "horario", texto: "Abrimos das 9h às 19h.", ativa: true, rede: true }],
  lojas: [{ id: LOJA, nome: "Santa Cândida (teste)" }, { id: OUTRA_LOJA, nome: "Butiatuvinha (teste)" }], pos_venda: { enviados: 4, responderam: 1 }, avisos: { na_fila: 0, recusados_7_dias: 0 },
  ...mudancas,
});

beforeEach(() => {
  cenario.permissoes = new Set(["crm.atender", "cliente.buscar"]);
  cenario.chamadas = [];
  cenario.respostas = {};
});

describe("/atendimento (a caixa de entrada)", () => {
  it("sem crm.atender: o aviso, sem ir ao banco", async () => {
    cenario.permissoes = new Set();
    expect(limpar(await Caixa(busca()) as ReactElement)).toContain("Seu papel não atende clientes nesta loja");
    expect(cenario.chamadas).toEqual([]);
  });

  it("sem a atualização do banco (PGRST202): diz que a caixa não está instalada, sem quebrar a tela", async () => {
    cenario.respostas.atendimento_caixa = { data: null, error: { code: "PGRST202" } };
    expect(limpar(await Caixa(busca()) as ReactElement)).toContain("ainda não está instalada neste servidor");
  });

  it("quem atende vê os números, a lista e os filtros dele; a loja e as sem loja são da gerência e da rede", async () => {
    cenario.respostas.atendimento_caixa = { data: caixa(), error: null };
    const tela = limpar(await Caixa(busca()) as ReactElement);
    expect(ultima()).toEqual({ nome: "atendimento_caixa", argumentos: { p_filtro: null, p_cliente: null } });
    for (const t of ["Conversas do WhatsApp", "Minhas", "Sem dono", "Fora do SLA", "Pedem uma pessoa", "Carla (teste)", "Oi, o meu pedido chegou?", "SLA de 15 min", "Nada de envio em massa"]) {
      expect(tela).toContain(t);
    }
    expect(tela).not.toContain("Da loja");
    expect(tela).not.toContain("Sem loja ");
    expect(tela).not.toContain("WhatsApp oficial desligado");
    expect(tela).not.toContain("Ajustes");

    cenario.respostas.atendimento_caixa = { data: caixa({ gerencia: true, rede: true, ligado: false }), error: null };
    const daGerencia = limpar(await Caixa(busca({ ver: "sem_loja" })) as ReactElement);
    expect(ultima()?.argumentos).toEqual({ p_filtro: "sem_loja", p_cliente: null });
    for (const t of ["Da loja", "Sem loja", "Ajustes", "WhatsApp oficial desligado", "Aguardando as chaves da Meta"]) expect(daGerencia).toContain(t);
  });

  it("somente leitura na outra loja, sem formulários ou envio e sem consulta global pelo vendedor", async () => {
    cenario.respostas.atendimento_caixa = { data: caixa(), error: null };
    await Caixa(busca({ ver: "rede" }));
    expect(ultima()?.nome).toBe("atendimento_caixa");
    cenario.respostas.atendimento_caixa = { data: caixa({ rede: true }), error: null };
    cenario.respostas.atendimento_rede = { data: [{ id: CONVERSA, loja: "Outra", turno: false, numero: 5, aberta: true, mensagens: [] }], error: null };
    const tela = await Caixa(busca({ ver: "rede", conversa: CONVERSA })) as ReactElement;
    expect(ultima()?.nome).toBe("atendimento_rede");
    expect(limpar(tela)).toContain("Outra · nº 5");
    expect(limpar(tela)).not.toContain("Abrir na loja do turno");
    expect(formularios(tela)).toEqual([]);
  });

  it("filtro desconhecido vira o padrão; o erro volta em português", async () => {
    cenario.respostas.atendimento_caixa = { data: caixa(), error: null };
    expect(limpar(await Caixa(busca({ ver: "todas", erro: "janela" })) as ReactElement)).toContain("A janela de 24 horas está fechada");
    expect(ultima()?.argumentos).toEqual({ p_filtro: null, p_cliente: null });
  });

  it("com ?cliente=: a história do cliente, o consentimento e o começo da conversa por modelo (um cliente de cada vez)", async () => {
    cenario.respostas.atendimento_caixa = { data: caixa({
      cliente: { id: CLIENTE, numero: 31, nome: "Carla (teste)", telefone: "(41) 9****-0001", ativo: true, servico: true, pos_venda: false }, modelos: [modelo()],
    }), error: null };
    const elemento = await Caixa(busca({ cliente: CLIENTE })) as ReactElement;
    const tela = limpar(elemento);
    expect(ultima()?.argumentos).toEqual({ p_filtro: "cliente", p_cliente: CLIENTE });
    for (const t of ["Conversas de Carla (teste)", "Cliente nº 31", "Autorizou os avisos do pedido e da nota", "Sem consentimento para o pós-venda", "Aviso do pedido", "pedido_pronto"]) {
      expect(tela).toContain(t);
    }
    expect(formularios(elemento)).toEqual([iniciarConversa]);

    cenario.respostas.atendimento_caixa = { data: caixa({
      cliente: { id: CLIENTE, numero: 31, nome: "Carla (teste)", telefone: null, ativo: true, servico: true, pos_venda: false }, modelos: [modelo()],
    }), error: null };
    const semTelefone = await Caixa(busca({ cliente: CLIENTE })) as ReactElement;
    expect(limpar(semTelefone)).toContain("Confirme o WhatsApp na ficha");
    expect(formularios(semTelefone)).toEqual([]);

    cenario.respostas.atendimento_caixa = { data: caixa({
      ligado: false, cliente: { id: CLIENTE, numero: 31, nome: "Carla (teste)", telefone: null, ativo: true, servico: false, pos_venda: false }, modelos: [modelo()],
    }), error: null };
    expect(formularios(await Caixa(busca({ cliente: CLIENTE })) as ReactElement)).toEqual([]);
  });
});

describe("/atendimento/[id] (a conversa)", () => {
  it("endereço inválido ou conversa de outra loja: o aviso, sem os dados", async () => {
    expect(limpar(await Conversa({ params: Promise.resolve({ id: "123" }), ...busca() }) as ReactElement)).toContain("não encontrado");
    expect(cenario.chamadas).toEqual([]);
    cenario.respostas.atendimento_conversa = { data: null, error: { code: "42501", message: "Conversa de outra loja" } };
    const tela = limpar(await Conversa({ params: Promise.resolve({ id: CONVERSA }), ...busca() }) as ReactElement);
    expect(tela).toContain("não encontrado");
    expect(tela).not.toContain("Carla");
  });

  it("com a janela aberta, quem atende responde (com as respostas rápidas), manda modelo, etiqueta, passa e encerra", async () => {
    cenario.respostas.atendimento_conversa = { data: conversa(), error: null };
    const elemento = await Conversa({ params: Promise.resolve({ id: CONVERSA }), ...busca({ ok: "respondida" }) }) as ReactElement;
    const tela = limpar(elemento);
    expect(ultima()).toEqual({ nome: "atendimento_conversa", argumentos: { p_conversa: CONVERSA } });
    for (const t of ["Carla (teste)", "Conversa nº 12", "com você", "Janela aberta até", "Oi, o meu pedido chegou?", "Chegou, pode vir buscar.", "Resposta na fila",
      "horario", "Abrimos das 9h às 19h.", "Avisos autorizados", "Pós-venda sem consentimento", "Conversa aberta"]) {
      expect(tela).toContain(t);
    }
    const acoes = formularios(elemento);
    expect(acoes).toContain(responder);
    expect(acoes).toContain(enviarModelo);
    expect(acoes).toContain(etiquetar);
    expect(acoes).toContain(atribuir);
    expect(acoes).toContain(encerrar);
    expect(acoes).not.toContain(registrarOportunidade);
    expect(acoes).not.toContain(transferir);
  });

  it("com a janela fechada, nada de texto livre: só o modelo aprovado", async () => {
    cenario.respostas.atendimento_conversa = { data: conversa({ janela_aberta_ate: null }), error: null };
    const elemento = await Conversa({ params: Promise.resolve({ id: CONVERSA }), ...busca() }) as ReactElement;
    expect(limpar(elemento)).toContain("só aceita um modelo aprovado");
    expect(formularios(elemento)).not.toContain(responder);
    expect(formularios(elemento)).toContain(enviarModelo);
  });

  it("nada de modelo sem o consentimento: o pós-venda pede o do pós-venda; o pedido, o dos avisos; e o número tem de ser o do cadastro", async () => {
    const posVenda = modelo({ id: "00000000-0000-4000-9000-0000000000b8", nome: "pos_venda_obrigado", finalidade: "pos_venda", parametros: ["nome"] });
    cenario.respostas.atendimento_conversa = { data: conversa({ janela_aberta_ate: null, modelos: [modelo(), posVenda] }), error: null };
    let elemento = await Conversa({ params: Promise.resolve({ id: CONVERSA }), ...busca() }) as ReactElement;
    expect(limpar(elemento)).toContain("pedido_pronto");
    expect(limpar(elemento)).not.toContain("pos_venda_obrigado");
    cenario.respostas.atendimento_conversa = { data: conversa({ janela_aberta_ate: null, modelos: [modelo(), posVenda],
      cliente: { id: CLIENTE, numero: 31, nome: "Carla (teste)", telefone: null, ativo: true, servico: false, pos_venda: false, numero_confere: true } }), error: null };
    elemento = await Conversa({ params: Promise.resolve({ id: CONVERSA }), ...busca() }) as ReactElement;
    expect(formularios(elemento)).not.toContain(enviarModelo);
    expect(limpar(elemento)).toContain("Sem o consentimento do cliente para os modelos aprovados");
    cenario.respostas.atendimento_conversa = { data: conversa({ janela_aberta_ate: null,
      cliente: { id: CLIENTE, numero: 31, nome: "Carla (teste)", telefone: null, ativo: true, servico: true, pos_venda: true, numero_confere: false } }), error: null };
    expect(formularios(await Conversa({ params: Promise.resolve({ id: CONVERSA }), ...busca() }) as ReactElement)).not.toContain(enviarModelo);

    cenario.respostas.atendimento_caixa = { data: caixa({
      cliente: { id: CLIENTE, numero: 31, nome: "Carla (teste)", telefone: "(41) 9****-0001", ativo: true, servico: false, pos_venda: true }, modelos: [modelo(), posVenda],
    }), error: null };
    const daCaixa = await Caixa(busca({ cliente: CLIENTE })) as ReactElement;
    expect(formularios(daCaixa)).toEqual([iniciarConversa]);
    expect(limpar(daCaixa)).toContain("pos_venda_obrigado");
    expect(limpar(daCaixa)).not.toContain("pedido_pronto");
  });

  it("a conversa de outra pessoa, para quem não é da gerência: só leitura", async () => {
    cenario.respostas.atendimento_conversa = { data: conversa({ atendente: { id: COLEGA, nome: "Bia (teste)" } }), error: null };
    const acoes = formularios(await Conversa({ params: Promise.resolve({ id: CONVERSA }), ...busca() }) as ReactElement);
    for (const acao of [responder, enviarModelo, atribuir, transferir, encerrar]) expect(acoes).not.toContain(acao);
  });

  it("a gerência passa para outra pessoa e transfere de loja; a que chegou sem loja espera a loja antes da resposta", async () => {
    cenario.respostas.atendimento_conversa = { data: conversa({ gerencia: true, atendente: { id: COLEGA, nome: "Bia (teste)" },
      lojas: [{ id: LOJA, nome: "Santa Cândida (teste)" }, { id: OUTRA_LOJA, nome: "Butiatuvinha (teste)" }] }), error: null };
    const acoes = formularios(await Conversa({ params: Promise.resolve({ id: CONVERSA }), ...busca() }) as ReactElement);
    expect(acoes).toContain(transferir);
    expect(acoes).toContain(responder);

    cenario.respostas.atendimento_conversa = { data: conversa({ loja: null, atendente: null, cliente: null }), error: null };
    const semLoja = await Conversa({ params: Promise.resolve({ id: CONVERSA }), ...busca() }) as ReactElement;
    expect(limpar(semLoja)).toContain("chegou sem loja");
    expect(formularios(semLoja)).not.toContain(responder);
    expect(formularios(semLoja)).not.toContain(vincularCliente);
  });

  it("a sugestão da IA (ORA-WHATS-007): só com ia.sugerir e para quem responde, com a última mensagem de texto do cliente", async () => {
    const longa = `Tem capinha para o A15? ${"a".repeat(4_100)}`;
    const mensagens = [...conversa().mensagens,
      { id: 3, direcao: "entrada", tipo: "texto", texto: longa, situacao: "recebida", erro: null, autor: null, ocorrido_em: "2026-12-03T11:10:00Z", modelo: null },
      { id: 4, direcao: "entrada", tipo: "imagem", texto: null, situacao: "recebida", erro: null, autor: null, ocorrido_em: "2026-12-03T11:11:00Z", modelo: null }];
    const tela = async (mudancas: Record<string, unknown> = {}) => {
      cenario.respostas.atendimento_conversa = { data: conversa({ mensagens, ...mudancas }), error: null };
      return await Conversa({ params: Promise.resolve({ id: CONVERSA }), ...busca() }) as ReactElement;
    };
    const sugestoes = (v: unknown) => elementos(v, (e) => e.type === SugestaoDaIa);
    expect(sugestoes(await tela())).toEqual([]);

    cenario.permissoes.add("ia.sugerir");
    const comIa = await tela();
    // A última de texto do cliente (a imagem depois dela não conta), cortada no limite do pedido.
    expect(sugestoes(comIa).map((e) => e.props)).toEqual([{ mensagem: longa.slice(0, 4_000), campoDaResposta: "resposta-da-conversa", ancoraDePassar: "quem-atende" }]);
    expect(elementos(comIa, (e) => e.type === "textarea" && e.props.id === "resposta-da-conversa")).toHaveLength(1);
    expect(elementos(comIa, (e) => e.props.id === "quem-atende")).toHaveLength(1);
    expect(sugestoes(await tela({ janela_aberta_ate: null }))).toEqual([]);
    expect(sugestoes(await tela({ atendente: { id: COLEGA, nome: "Bia (teste)" } }))).toEqual([]);
    expect(sugestoes(await tela({ mensagens: mensagens.filter((m) => m.direcao === "saida") })).map((e) => e.props.mensagem)).toEqual([""]);
  });
});

describe("/atendimento/ajustes", () => {
  it("quem não é da gerência: o aviso", async () => {
    cenario.respostas.atendimento_ajustes = { data: null, error: { code: "42501" } };
    expect(limpar(await Ajustes(busca()) as ReactElement)).toContain("Os ajustes do WhatsApp são da gerência");
  });

  it("o Dono liga o número registrado pelo worker, muda as regras e dá finalidade só aos modelos de utilidade aprovados", async () => {
    cenario.respostas.atendimento_ajustes = { data: ajustes(), error: null };
    const elemento = await Ajustes(busca()) as ReactElement;
    const tela = limpar(elemento);
    for (const t of ["Ajustes do WhatsApp", "A rede inteira", "desligado", "+55 41 3000-0000", "Ligar à rede", "25%", "pedido_pronto", "promocao_natal", "marketing", "nada de disparo em massa"]) {
      expect(tela).toContain(t);
    }
    const acoes = formularios(elemento);
    expect(acoes.filter((a) => a === ajustar)).toHaveLength(2);
    expect(acoes.filter((a) => a === definirFinalidade)).toHaveLength(1);
    expect(acoes).toContain(salvarEtiqueta);
    expect(acoes).toContain(salvarResposta);
  });

  it("a gerência da loja cuida das etiquetas e das respostas, sem o número, as regras e as finalidades", async () => {
    cenario.respostas.atendimento_ajustes = { data: ajustes({ rede: false }), error: null };
    const acoes = formularios(await Ajustes(busca()) as ReactElement);
    expect(acoes).not.toContain(ajustar);
    expect(acoes).not.toContain(definirFinalidade);
    expect(acoes).toContain(salvarEtiqueta);
    expect(acoes).toContain(salvarResposta);
  });
});

describe("as ações da caixa de entrada", () => {
  it("responder: o texto (ou a resposta rápida) vai à fila pela função do banco, com a chave do formulário", async () => {
    expect(await destinoDe(responder(formulario({ conversa: "x", texto: "Oi" })))).toBe("/atendimento?erro=dados");
    expect(await destinoDe(responder(formulario({ conversa: CONVERSA, texto: "  " })))).toBe(`/atendimento/${CONVERSA}?erro=resposta`);
    expect(cenario.chamadas).toEqual([]);
    expect(await destinoDe(responder(formulario({ conversa: CONVERSA, texto: "Chegou,\r\npode vir.", chave: CHAVE })))).toBe(`/atendimento/${CONVERSA}?ok=respondida`);
    expect(ultima()).toEqual({ nome: "atendimento_responder", argumentos: { p_conversa: CONVERSA, p_texto: "Chegou,\npode vir.", p_chave: CHAVE } });
    await destinoDe(responder(formulario({ conversa: CONVERSA, texto: "", rapida: "Abrimos das 9h às 19h." })));
    expect(ultima()?.argumentos.p_texto).toBe("Abrimos das 9h às 19h.");
    expect(String(ultima()?.argumentos.p_chave)).toMatch(/^form:[0-9a-f-]{36}$/);
    cenario.respostas.atendimento_responder = { data: null, error: { code: "OR071", message: "A janela de 24 horas está fechada" } };
    expect(await destinoDe(responder(formulario({ conversa: CONVERSA, texto: "Oi" })))).toBe(`/atendimento/${CONVERSA}?erro=janela`);
  });

  it("modelo na conversa e no começo da conversa: todos os campos, e os erros de consentimento, limite e modelo", async () => {
    expect(await destinoDe(enviarModelo(formulario({ conversa: CONVERSA, modelo: MODELO, quantos: "2", campo_0: "Carla" })))).toBe(`/atendimento/${CONVERSA}?erro=campos`);
    expect(cenario.chamadas).toEqual([]);
    expect(await destinoDe(enviarModelo(formulario({ conversa: CONVERSA, modelo: MODELO, quantos: "2", campo_0: " Carla ", campo_1: "nº  77", chave: CHAVE }))))
      .toBe(`/atendimento/${CONVERSA}?ok=modelo`);
    expect(ultima()).toEqual({ nome: "atendimento_enviar_modelo", argumentos: { p_conversa: CONVERSA, p_modelo: MODELO, p_parametros: ["Carla", "nº 77"], p_chave: CHAVE } });
    for (const [codigo, erro] of [["OR072", "consentimento"], ["OR073", "limite"], ["OR074", "modelo"], ["OR004", "chave"]] as const) {
      cenario.respostas.atendimento_enviar_modelo = { data: null, error: { code: codigo } };
      expect(await destinoDe(enviarModelo(formulario({ conversa: CONVERSA, modelo: MODELO, quantos: "0" })))).toBe(`/atendimento/${CONVERSA}?erro=${erro}`);
    }

    expect(await destinoDe(iniciarConversa(formulario({ cliente: "x", modelo: MODELO, quantos: "0" })))).toBe("/atendimento?erro=cliente");
    cenario.respostas.atendimento_iniciar = { data: CONVERSA, error: null };
    expect(await destinoDe(iniciarConversa(formulario({ cliente: CLIENTE, modelo: MODELO, quantos: "1", campo_0: "Carla", chave: CHAVE })))).toBe(`/atendimento/${CONVERSA}?ok=modelo`);
    expect(ultima()).toEqual({ nome: "atendimento_iniciar", argumentos: { p_cliente: CLIENTE, p_modelo: MODELO, p_parametros: ["Carla"], p_chave: CHAVE } });
    cenario.respostas.atendimento_iniciar = { data: null, error: { code: "22023", message: "O cliente já está numa conversa aberta com outra pessoa ou outra loja" } };
    expect(await destinoDe(iniciarConversa(formulario({ cliente: CLIENTE, modelo: MODELO, quantos: "0" })))).toBe(`/atendimento?cliente=${CLIENTE}&erro=conversa_aberta`);
  });

  it("quem atende: assumir, devolver à fila, passar para alguém; transferir de loja pede o motivo", async () => {
    expect(await destinoDe(atribuir(formulario({ conversa: CONVERSA, atendente: "eu" })))).toBe(`/atendimento/${CONVERSA}?ok=assumida`);
    expect(ultima()?.argumentos).toEqual({ p_conversa: CONVERSA, p_atendente: EU, p_motivo: null });
    expect(await destinoDe(atribuir(formulario({ conversa: CONVERSA, atendente: "fila" })))).toBe(`/atendimento/${CONVERSA}?ok=devolvida`);
    expect(ultima()?.argumentos).toEqual({ p_conversa: CONVERSA, p_atendente: null, p_motivo: null });
    expect(await destinoDe(atribuir(formulario({ conversa: CONVERSA, atendente: COLEGA, motivo: " Cliente  dela " })))).toBe(`/atendimento/${CONVERSA}?ok=atribuida`);
    expect(ultima()?.argumentos).toEqual({ p_conversa: CONVERSA, p_atendente: COLEGA, p_motivo: "Cliente dela" });
    expect(await destinoDe(atribuir(formulario({ conversa: CONVERSA, atendente: "outra" })))).toBe(`/atendimento/${CONVERSA}?erro=atendente`);
    cenario.respostas.atendimento_atribuir = { data: null, error: { code: "22023", message: "A pessoa escolhida não atende nesta loja" } };
    expect(await destinoDe(atribuir(formulario({ conversa: CONVERSA, atendente: COLEGA })))).toBe(`/atendimento/${CONVERSA}?erro=atendente`);

    const chamadas = cenario.chamadas.length;
    expect(await destinoDe(transferir(formulario({ conversa: CONVERSA, unidade: OUTRA_LOJA, motivo: "ok" })))).toBe(`/atendimento/${CONVERSA}?erro=motivo`);
    expect(cenario.chamadas).toHaveLength(chamadas);
    expect(await destinoDe(transferir(formulario({ conversa: CONVERSA, unidade: OUTRA_LOJA, motivo: "Mora perto da outra loja" })))).toBe(`/atendimento/${CONVERSA}?ok=transferida`);
    expect(ultima()).toEqual({ nome: "atendimento_transferir", argumentos: { p_conversa: CONVERSA, p_unidade: OUTRA_LOJA, p_motivo: "Mora perto da outra loja" } });
  });

  it("etiquetas, encerrar e ligar ao cliente", async () => {
    expect(await destinoDe(etiquetar(formulario({ conversa: CONVERSA, etiqueta: ETIQUETA, ligar: "sim" })))).toBe(`/atendimento/${CONVERSA}?ok=etiqueta`);
    expect(ultima()?.argumentos).toEqual({ p_conversa: CONVERSA, p_etiqueta: ETIQUETA, p_ligar: true });
    await destinoDe(etiquetar(formulario({ conversa: CONVERSA, etiqueta: ETIQUETA, ligar: "nao" })));
    expect(ultima()?.argumentos.p_ligar).toBe(false);
    expect(await destinoDe(encerrar(formulario({ conversa: CONVERSA })))).toBe("/atendimento?ok=encerrada");
    cenario.respostas.atendimento_encerrar = { data: null, error: { code: "22023", message: "A conversa está encerrada" } };
    expect(await destinoDe(encerrar(formulario({ conversa: CONVERSA })))).toBe(`/atendimento/${CONVERSA}?erro=encerrada`);
    expect(await destinoDe(vincularCliente(formulario({ conversa: CONVERSA, cliente_id: CLIENTE })))).toBe(`/atendimento/${CONVERSA}?ok=cliente`);
    expect(ultima()?.argumentos).toEqual({ p_conversa: CONVERSA, p_cliente: CLIENTE });
    cenario.respostas.atendimento_vincular_cliente = { data: null, error: { code: "22023", message: "Este WhatsApp está ligado a outro cliente: confira os cadastros" } };
    expect(await destinoDe(vincularCliente(formulario({ conversa: CONVERSA, cliente_id: CLIENTE })))).toBe(`/atendimento/${CONVERSA}?erro=outro_cliente`);
  });

  it("o WhatsApp exibe a oportunidade histórica e a campanha; formulários antigos não criam oportunidades", async () => {
    const dados = formulario({ conversa: CONVERSA, interesse: "Galaxy A15", chave: CHAVE });
    expect(await destinoDe(registrarOportunidade(dados))).toBe(`/atendimento/${CONVERSA}?erro=funil_pausado`);
    expect(cenario.chamadas).toEqual([]);

    cenario.respostas.atendimento_conversa = { data: conversa({ origem: "anuncio", campanha: { utm_campaign: "natal-2026" },
      oportunidades: [{ id: OPORTUNIDADE, numero: 17, etapa: "proposta", interesse: "Galaxy anterior" }] }), error: null };
    const elemento = await Conversa({ params: Promise.resolve({ id: CONVERSA }), ...busca({ erro: "funil_pausado" }) }) as ReactElement;
    const tela = limpar(elemento);
    for (const trecho of ["natal-2026", "Galaxy anterior", "Proposta", `/crm/${OPORTUNIDADE}`, "A criação de oportunidades"]) expect(tela).toContain(trecho);
    expect(formularios(elemento)).not.toContain(registrarOportunidade);
    expect(tela).not.toContain("Registrar no funil");
  });

  it("os ajustes: ligar só o número no formato da Meta, desligar, e as regras dentro dos limites", async () => {
    expect(await destinoDe(ajustar(formulario({ acao: "ligar", numero: "+55 41" })))).toBe("/atendimento/ajustes?erro=numero");
    expect(cenario.chamadas).toEqual([]);
    expect(await destinoDe(ajustar(formulario({ acao: "ligar", numero: "109876543210" })))).toBe("/atendimento/ajustes?ok=ligado");
    expect(ultima()).toEqual({ nome: "atendimento_ajustar", argumentos: { p_dados: { numero: "109876543210" } } });
    expect(await destinoDe(ajustar(formulario({ acao: "desligar" })))).toBe("/atendimento/ajustes?ok=desligado");
    expect(ultima()?.argumentos).toEqual({ p_dados: { numero: null } });
    expect(await destinoDe(ajustar(formulario({ acao: "regras", sla_minutos: "30", modelos_por_cliente_dia: "2", modelos_por_atendente_hora: "20", retencao_dias: "nunca",
      palavras_humano: "Atendente, pessoa; humano", unidade_padrao: LOJA })))).toBe("/atendimento/ajustes?ok=ajustado");
    expect(ultima()?.argumentos).toEqual({ p_dados: { sla_minutos: 30, modelos_por_cliente_dia: 2, modelos_por_atendente_hora: 20, retencao_dias: null,
      palavras_humano: ["atendente", "pessoa", "humano"], unidade_padrao: LOJA } });
    const chamadas = cenario.chamadas.length;
    expect(await destinoDe(ajustar(formulario({ acao: "regras", modelos_por_cliente_dia: "50" })))).toBe("/atendimento/ajustes?erro=ajustes");
    expect(cenario.chamadas).toHaveLength(chamadas);
    cenario.respostas.atendimento_ajustar = { data: null, error: { code: "42501" } };
    expect(await destinoDe(ajustar(formulario({ acao: "desligar" })))).toBe("/atendimento/ajustes?erro=permissao");
  });

  it("finalidade do modelo, etiqueta e resposta rápida", async () => {
    expect(await destinoDe(definirFinalidade(formulario({ modelo: MODELO, finalidade: "marketing" })))).toBe("/atendimento/ajustes?erro=dados");
    expect(await destinoDe(definirFinalidade(formulario({ modelo: MODELO, finalidade: "" })))).toBe("/atendimento/ajustes?ok=modelo");
    expect(ultima()?.argumentos).toEqual({ p_modelo: MODELO, p_finalidade: null });
    await destinoDe(definirFinalidade(formulario({ modelo: MODELO, finalidade: "nota" })));
    expect(ultima()?.argumentos).toEqual({ p_modelo: MODELO, p_finalidade: "nota" });

    expect(await destinoDe(salvarEtiqueta(formulario({ etiqueta: "", nome: "Troca", cor: "laranja" })))).toBe("/atendimento/ajustes?erro=etiqueta");
    expect(await destinoDe(salvarEtiqueta(formulario({ etiqueta: "", nome: " Troca ", cor: "amarelo" })))).toBe("/atendimento/ajustes?ok=etiqueta");
    expect(ultima()?.argumentos).toEqual({ p_etiqueta: null, p_nome: "Troca", p_cor: "amarelo", p_ativa: true });
    await destinoDe(salvarEtiqueta(formulario({ etiqueta: ETIQUETA, nome: "Troca", cor: "amarelo", ativa: "nao" })));
    expect(ultima()?.argumentos).toEqual({ p_etiqueta: ETIQUETA, p_nome: "Troca", p_cor: "amarelo", p_ativa: false });

    expect(await destinoDe(salvarResposta(formulario({ resposta: "", atalho: "com espaço", texto: "Oi" })))).toBe("/atendimento/ajustes?erro=resposta_rapida");
    expect(await destinoDe(salvarResposta(formulario({ resposta: "", atalho: "Horario", texto: "Abrimos das 9h às 19h.", rede: "sim" })))).toBe("/atendimento/ajustes?ok=resposta");
    expect(ultima()?.argumentos).toEqual({ p_resposta: null, p_atalho: "horario", p_texto: "Abrimos das 9h às 19h.", p_rede: true, p_ativa: true });
    cenario.respostas.atendimento_resposta_salvar = { data: null, error: { code: "22023", message: "Já existe uma resposta rápida com este atalho" } };
    expect(await destinoDe(salvarResposta(formulario({ resposta: RESPOSTA, atalho: "horario", texto: "Outro texto" })))).toBe("/atendimento/ajustes?erro=resposta_rapida");
  });
});

describe("as regras da tela", () => {
  it("o erro do banco no catálogo: o código primeiro; a mensagem só desempata o 22023", () => {
    expect(erroDoAtendimento({ code: "OR071" })).toBe("janela");
    expect(erroDoAtendimento({ code: "OR072" })).toBe("consentimento");
    expect(erroDoAtendimento({ code: "PGRST202" })).toBe("desligada");
    expect(erroDoAtendimento({ code: "XX000", message: "A conversa está encerrada" })).toBe("falha");
    for (const [mensagem, erro] of [
      ["A conversa está encerrada", "encerrada"], ["Escolha a loja da conversa antes de responder", "loja"], ["Escolha uma loja ativa da rede", "loja_ativa"],
      ["Este modelo tem campo no cabeçalho ou nos botões, que o sistema não preenche", "modelo_finalidade"], ["Cada campo do modelo leva de 1 a 200 letras", "campos"],
      ["Para tomar a conversa de outra pessoa, informe o motivo", "motivo"], ["Dê um nome de 2 a 30 letras e escolha a cor", "etiqueta"],
      ["O atalho leva de 2 a 20 letras ou números (sem espaço) e o texto, de 2 a 1.000 letras", "resposta_rapida"], ["Cliente inativo não recebe mensagens", "cliente_inativo"],
      ["O cliente não tem WhatsApp no cadastro: complete o cadastro", "sem_whatsapp"], ["Este número não está disponível (já ligado, ou ainda não registrado pelo worker)", "numero"],
      ["Ajustes fora dos limites: SLA de 1 a 1.440 minutos", "ajustes"], ["Contato sem identificação", "dados"],
    ] as const) {
      expect(erroDoAtendimento({ code: "22023", message: mensagem }), mensagem).toBe(erro);
    }
  });

  it("os campos do modelo, a resposta, o tempo e a campanha", () => {
    const dados = (campos: Record<string, string>) => ({ get: (nome: string) => campos[nome] ?? null });
    expect(camposDoModelo(dados({ campo_0: "a", campo_1: "b" }), 2)).toEqual(["a", "b"]);
    expect(camposDoModelo(dados({ campo_0: "a" }), 2)).toBeNull();
    expect(camposDoModelo(dados({ campo_0: "x".repeat(201) }), 1)).toBeNull();
    expect(camposDoModelo(dados({}), 21)).toBeNull();
    expect(camposDoModelo(dados({}), 0)).toEqual([]);
    expect(textoDaResposta(dados({ texto: "x".repeat(4097) }))).toBeNull();
    expect(textoDaResposta(dados({ texto: "", rapida: "Até já" }))).toBe("Até já");
    const agoraMesmo = Date.parse("2026-12-03T12:00:00Z");
    expect(haQuanto("2026-12-03T11:59:40Z", agoraMesmo)).toBe("agora");
    expect(haQuanto("2026-12-03T11:45:00Z", agoraMesmo)).toBe("há 15 min");
    expect(haQuanto("2026-12-03T09:00:00Z", agoraMesmo)).toBe("há 3 h");
    expect(haQuanto("2026-11-30T12:00:00Z", agoraMesmo)).toBe("há 3 dias");
    expect(campanhaDoAnuncio({ headline: "Galaxy com chip", utm_campaign: "" })).toBe("Galaxy com chip");
    expect(campanhaDoAnuncio({ source_id: "1" })).toBeNull();
    expect(campanhaDoAnuncio("natal")).toBeNull();
  });

  it("os ajustes do formulário: só o que foi preenchido, dentro dos limites do banco", () => {
    const dados = (campos: Record<string, string>) => ({ get: (nome: string) => campos[nome] ?? null });
    expect(ajustesDoFormulario(dados({}))).toEqual({});
    expect(ajustesDoFormulario(dados({ retencao_dias: "89" }))).toBeNull();
    expect(ajustesDoFormulario(dados({ retencao_dias: "365", unidade_padrao: "nenhuma" }))).toEqual({ retencao_dias: 365, unidade_padrao: null });
    expect(ajustesDoFormulario(dados({ sla_minutos: "0" }))).toBeNull();
    expect(ajustesDoFormulario(dados({ palavras_humano: "ok" }))).toBeNull();
    expect(ajustesDoFormulario(dados({ palavras_humano: Array.from({ length: 11 }, (_, i) => `palavra${i}`).join(",") }))).toBeNull();
  });
});
