// A tela das transferências (ADR-007; TRF-b, 18/11: o achado F10 da auditoria do Codex de 17/11) com a sessão e o Supabase
// SIMULADOS: nenhuma credencial, lojas e números fictícios. As regras do banco estão em packages/banco/src/transferencias.test.ts
// e transferencia-remessa.test.ts; aqui, o que a tela diz de cada passo e o saldo de cada lado.
import { isValidElement, type ReactElement } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const ORIGEM = "00000000-0000-4000-8000-0000000000a1";
const DESTINO = "00000000-0000-4000-8000-0000000000a2";
const CAPA = "00000000-0000-4000-8000-0000000000c1";
type Resposta = { data: unknown; error: null | { code: string; message?: string } };
const cenario = vi.hoisted(() => ({
  permissoes: new Set<string>(),
  tabelas: {} as Record<string, Record<string, unknown>[]>,
  // VEL-g: com a função public.transferencias_tela (a leitura única) ou sem ela (as leituras de antes).
  comFuncao: false,
  leiturasSeparadas: 0,
  // TRF-d: as chamadas das ações ao banco (o nome e os argumentos) e a resposta da função que resolve a divergência.
  chamadas: [] as [string, Record<string, unknown>][],
  erroDaResolucao: null as null | { code: string },
  // TRF-f: os argumentos que a tela mandou à função e as contas que a função simulada devolve (vazio: o banco de antes).
  argumentosDaTela: {} as Record<string, unknown>,
  contas: {} as Record<string, number>,
  // A14/J04: a tabela (ou "storage") que falha na leitura das fotos do recebimento.
  falhas: new Set<string>(),
  assinados: [] as string[],
}));
vi.mock("next/headers", () => ({ cookies: async () => ({ getAll: () => [], set: () => undefined }) }));
vi.mock("next/navigation", () => ({ redirect: (destino: string) => { throw new Error(`redirecionou para ${destino}`); } }));

class Consulta {
  linhas: Record<string, unknown>[];
  nome: string;
  constructor(linhas: Record<string, unknown>[], nome = "") { this.linhas = [...linhas]; this.nome = nome; }
  select() { return this; }
  // Só em fotos_produto os dois filtros são reais (A14): vigência e escopos "variante_id.is.null,variante_id.eq.X".
  is(campo: string, valor: unknown) { if (this.nome === "fotos_produto") this.linhas = this.linhas.filter((l) => l[campo] === valor); return this; }
  or(expressao = "") {
    if (this.nome !== "fotos_produto") return this;
    const condicoes = expressao.split(",").map((c) => c.split("."));
    this.linhas = this.linhas.filter((l) => condicoes.some(([campo = "", op, valor]) => (op === "is" ? l[campo] === null : l[campo] === valor)));
    return this;
  }
  order() { return this; }
  limit() { return this; }
  eq() { return this; }
  in(campo: string, valores: unknown[]) { this.linhas = this.linhas.filter((l) => !(campo in l) || valores.includes(l[campo])); return this; }
  // TRF-f: as em andamento e o histórico em leituras separadas, pelo filtro "in" e pelo "not in" da situação.
  filter(campo: string, operador: string, valor: string) {
    if (operador === "in") { const lista = valor.replace(/^\(|\)$/g, "").split(","); this.linhas = this.linhas.filter((l) => lista.includes(String(l[campo]))); }
    return this;
  }
  not(campo: string, operador: string, valor: string) {
    if (operador === "in") { const lista = valor.replace(/^\(|\)$/g, "").split(","); this.linhas = this.linhas.filter((l) => !lista.includes(String(l[campo]))); }
    return this;
  }
  then(resolver: (r: Resposta) => unknown) {
    const falhou = cenario.falhas.has(this.nome);
    return Promise.resolve(falhou ? { data: null, error: { code: "42501" } } : { data: this.linhas, error: null, count: this.linhas.length }).then(resolver);
  }
}
const sessaoFicticia = {
  usuario: { id: "eu" },
  situacao: { usuario_ativo: true, sessao_no_turno: true, unidade_id: ORIGEM, unidade_nome: "Santa Cândida", turno_termina_em: "2026-11-18T23:00:00Z" },
  get molde() { return { permissoes: cenario.permissoes, nome: "Gerente (fictício)", vinculos: [], pendencias: { aprovacoes: 0, notas: 0 } }; },
  supabase: {
    from: (nome: string) => { cenario.leiturasSeparadas += 1; return new Consulta(cenario.tabelas[nome] ?? [], nome); },
    storage: { from: () => ({ createSignedUrls: async (caminhos: string[]) => (cenario.assinados.push(...caminhos), cenario.falhas.has("storage") ? { data: null, error: { message: "falha simulada" } }
      : { data: caminhos.map((path) => ({ path, signedUrl: `https://fotos.invalid/${path}`, error: null })), error: null }) }) },
    // pendencias_de_foto é encadeada (.in) pelo helper do catálogo; as demais funções seguem a simulação de antes.
    rpc(nome: string, argumentos: Record<string, unknown> = {}) { return nome === "pendencias_de_foto" ? new Consulta(cenario.tabelas.pendencias_de_foto ?? [], nome) : this.rpcDaTela(nome, argumentos); },
    rpcDaTela: async (nome: string, argumentos: Record<string, unknown> = {}) => {
      if (nome === "tem_permissao") return { data: cenario.permissoes.has(argumentos.p_permissao as string), error: null };
      if (nome === "transferencia_resolver_divergencia") { cenario.chamadas.push([nome, argumentos]); return { data: null, error: cenario.erroDaResolucao }; }
      if (nome === "transferencias_buscar") {
        cenario.chamadas.push([nome, argumentos]);
        return { data: cenario.tabelas.resultados ?? [], error: cenario.erroDaResolucao };
      }
      if (nome !== "transferencias_tela") return { data: null, error: null };
      if (!cenario.comFuncao) return { data: null, error: { code: "PGRST202" } };
      // A função do banco simulada: o que as tabelas do cenário têm (o RLS simulado é o próprio cenário).
      const t = cenario.tabelas;
      cenario.argumentosDaTela = argumentos;
      return { data: {
        ...cenario.contas,
        transferencias: t.transferencias ?? [],
        variantes: (t.variantes ?? []).map((v) => ({ id: v.id, nome: v.nome, sku: v.sku, tipo: (v.produtos as { tipo?: string } | null)?.tipo ?? null })),
        unidades: t.unidades ?? [], itens: t.transferencia_itens ?? [], remessas: t.transferencia_remessas ?? [], saldos: t.estoque_saldos ?? [], disponiveis: [],
        // O banco com a migration do TRF-d traz as resoluções; o cenário sem a tabela simula o banco de antes.
        ...(t.transferencia_resolucoes ? { resolucoes: t.transferencia_resolucoes } : {}),
      }, error: null };
    },
  },
};
vi.mock("../../lib/acesso/sessao", () => ({ FalhaDoServico: class extends Error {}, obterSessao: async () => sessaoFicticia }));

import { LerCodigo } from "../../componentes/LerCodigo";
import { buscarTransferencias, receberTransferencia, resolverDivergencia } from "./acoes";
import Transferencias from "./page";

function texto(v: unknown): string {
  if (Array.isArray(v)) return v.map(texto).join(" ");
  if (typeof v === "string" || typeof v === "number") return String(v);
  if (isValidElement<Record<string, unknown>>(v)) {
    if (typeof v.type === "function" && /^[A-Z]/.test((v.type as { name?: string }).name ?? "")) {
      try { return texto((v.type as (p: unknown) => unknown)(v.props)); } catch { /* componente com estado: lê as propriedades */ }
    }
    return Object.values(v.props).map(texto).join(" ");
  }
  if (v && typeof v === "object") return Object.values(v).map(texto).join(" ");
  return "";
}
const limpar = (v: unknown) => texto(v).replace(/\s+/g, " ");
/** Os endereços dos links da árvore (TRF-f: a navegação entre as páginas). */
function enderecos(v: unknown, achados: string[] = [], vistos = new Set<unknown>()): string[] {
  if (!v || typeof v !== "object" || vistos.has(v)) return achados;
  vistos.add(v);
  if (Array.isArray(v)) { for (const x of v) enderecos(x, achados, vistos); return achados; }
  if (isValidElement<Record<string, unknown>>(v)) {
    if (typeof v.props.href === "string") achados.push(v.props.href);
    for (const x of Object.values(v.props)) enderecos(x, achados, vistos);
  }
  return achados;
}
const transferencia = (numero: number, situacao: string) => ({
  id: `00000000-0000-4000-9000-${String(numero).padStart(12, "0")}`, numero, origem_id: ORIGEM, destino_id: DESTINO, variante_id: CAPA, quantidade: 2,
  motivo: "Reposição", situacao, solicitado_por: "outra", quantidade_recebida: null, observacao: null, solicitado_em: "2026-11-18T03:00:00Z", remessa_id: null,
});

beforeEach(() => {
  cenario.leiturasSeparadas = 0;
  cenario.argumentosDaTela = {};
  cenario.contas = {};
  cenario.chamadas = [];
  cenario.erroDaResolucao = null;
  cenario.falhas = new Set();
  cenario.assinados = [];
  cenario.permissoes = new Set(["estoque.transferir"]);
  cenario.tabelas = {
    transferencias: [transferencia(3, "enviada"), transferencia(2, "separada"), transferencia(1, "solicitada")],
    variantes: [{ id: CAPA, nome: "Capa de silicone", sku: "ACE-1", produtos: { tipo: "acessorio" } }],
    unidades: [{ id: ORIGEM, nome: "Santa Cândida", tipo: "loja_fisica" }, { id: DESTINO, nome: "Muffato Santa", tipo: "loja_fisica" }],
    transferencia_itens: [], transferencia_remessas: [],
    estoque_saldos: [{ unidade_id: ORIGEM, variante_id: CAPA, quantidade: 8, reservado: 2 }],
  };
});

describe.each([
  { comFuncao: true, caminho: "com a leitura única (VEL-g)" },
  { comFuncao: false, caminho: "sem a função (as leituras de antes)" },
])("a tela das transferências (TRF-b), $caminho", ({ comFuncao }) => {
  beforeEach(() => { cenario.comFuncao = comFuncao; });

  it("cada transferência diz o que o passo fez no estoque e o saldo de agora de cada lado que a pessoa vê", async () => {
    const tela = limpar(await Transferencias({ searchParams: Promise.resolve({}) }));
    for (const trecho of [
      "Pedida: reservada na origem desde o pedido. Saiu do disponível; o físico continua lá até o envio.",
      "Separada: os itens foram escolhidos e seguem reservados na origem; o físico continua lá até o envio.",
      "Em trânsito: saiu do físico da origem. Entra no destino quando a loja receber e conferir.",
      "Agora na origem (Santa Cândida): físico 8 · reservado 2 · disponível 6",
    ]) {
      expect(tela, trecho).toContain(trecho);
    }
    // O destino de outra loja não aparece pela RLS: a tela não inventa o saldo de lá.
    expect(tela).not.toContain("no destino (Muffato Santa)");
    cenario.tabelas.estoque_saldos = [...(cenario.tabelas.estoque_saldos ?? []), { unidade_id: DESTINO, variante_id: CAPA, quantidade: 1, reservado: 0 }];
    expect(limpar(await Transferencias({ searchParams: Promise.resolve({}) }))).toContain("no destino (Muffato Santa): físico 1 · reservado 0 · disponível 1");
    // Com a função, a tela não lê nenhuma tabela em separado: uma ida só, depois da sessão.
    if (comFuncao) expect(cenario.leiturasSeparadas).toBe(0);
    else expect(cenario.leiturasSeparadas).toBeGreaterThan(0);
  });
});

// TRF-d (ORA-INV-007; o achado F21-04 da auditoria do Codex de 21/11/2026): o que faltou no recebimento tem destino.
describe("a divergência do recebimento (TRF-d)", () => {
  const T = "00000000-0000-4000-9000-000000000009";
  const APARELHO = "00000000-0000-4000-8000-0000000000c2";
  const comFalta = (extra: Record<string, unknown> = {}) => ({ ...transferencia(9, "recebida_com_divergencia"), quantidade: 5, quantidade_recebida: 2,
    observacao: "A caixa chegou com três capas a menos", divergencia_resolvida_em: null, ...extra });
  const resolucao = (decisao: string, quantidade: number, motivo: string, i = 0) => ({
    transferencia_id: T, decisao, quantidade, item_serializado_id: null, motivo, criado_em: `2026-11-23T13:0${i}:00+00:00` });
  beforeEach(() => {
    cenario.comFuncao = true;
    cenario.tabelas.transferencias = [comFalta()];
    cenario.tabelas.transferencia_resolucoes = [];
  });
  const abrir = async () => limpar(await Transferencias({ searchParams: Promise.resolve({}) }));
  const formulario = (campos: Record<string, string>) => { const f = new FormData(); for (const [k, v] of Object.entries(campos)) f.set(k, v); return f; };
  const destinoDe = (acao: Promise<unknown>) => acao.then(() => "não redirecionou", (e: Error) => e.message.replace("redirecionou para ", ""));

  it("a origem vê quanto faltou e pode dizer que voltou; a baixa só aparece para quem ajusta estoque; o destino diz que chegou depois", async () => {
    let tela = await abrir();
    for (const trecho of ["A caixa chegou com três capas a menos", "Faltaram 3: 3 ainda sem destino.", "Voltou para esta loja", "Dar a entrada de volta",
      "Quantas estão aqui (até 3)", "Quem resolve: a loja de destino, se chegou depois; a de origem, se voltou para ela"]) expect(tela, trecho).toContain(trecho);
    expect(tela).not.toContain("Chegou depois nesta loja");
    expect(tela).not.toContain("Dar baixa no que não apareceu");

    cenario.permissoes = new Set(["estoque.transferir", "estoque.ajustar"]);
    tela = await abrir();
    for (const trecho of ["Dar baixa no que não apareceu", "A baixa vale para tudo o que ainda falta (3).", "Confirmar a baixa"]) expect(tela, trecho).toContain(trecho);

    // A loja do turno como destino: confirma o que chegou depois, e não o que voltou nem a baixa.
    cenario.tabelas.transferencias = [comFalta({ origem_id: DESTINO, destino_id: ORIGEM })];
    tela = await abrir();
    for (const trecho of ["Chegou depois nesta loja", "Quantas chegaram (até 3)", "Dar a entrada do que chegou"]) expect(tela, trecho).toContain(trecho);
    expect(tela).not.toContain("Voltou para esta loja");
    expect(tela).not.toContain("Dar baixa no que não apareceu");

    // Quem só consulta não resolve: lê o que faltou e quem resolve.
    cenario.permissoes = new Set();
    tela = await abrir();
    expect(tela).toContain("Faltaram 3: 3 ainda sem destino.");
    expect(tela).not.toContain("Chegou depois nesta loja");
  });

  it("cada resolução aparece com a quantidade, o destino e o motivo; com tudo resolvido, não há mais o que fazer", async () => {
    cenario.permissoes = new Set(["estoque.transferir", "estoque.ajustar"]);
    cenario.tabelas.transferencia_resolucoes = [resolucao("chegou_depois", 1, "Estava no fundo da caixa", 1), resolucao("voltou_a_origem", 1, "Ficou na prateleira da origem", 2)];
    let tela = await abrir();
    for (const trecho of ["Faltaram 3: 1 chegou depois, 1 voltou para a origem e 1 ainda sem destino.", "1 · Chegou depois no destino: Estava no fundo da caixa",
      "1 · Voltou para a origem: Ficou na prateleira da origem", "Quantas estão aqui (até 1)"]) expect(tela, trecho).toContain(trecho);

    cenario.tabelas.transferencia_resolucoes = [...(cenario.tabelas.transferencia_resolucoes ?? []), resolucao("baixada", 1, "Não apareceu em nenhuma das lojas", 3)];
    cenario.tabelas.transferencias = [comFalta({ divergencia_resolvida_em: "2026-11-23T13:03:00+00:00" })];
    tela = await abrir();
    expect(tela).toContain("Faltaram 3: 1 chegou depois, 1 voltou para a origem e 1 com baixa.");
    expect(tela).toContain("1 · Baixa (não apareceu): Não apareceu em nenhuma das lojas");
    for (const trecho of ["Voltou para esta loja", "Dar baixa no que não apareceu", "Quem resolve:"]) expect(tela, trecho).not.toContain(trecho);
  });

  it("no aparelho, o destino é dado pelo IMEI lido; o banco de antes do TRF-d mostra o que faltou sem as resoluções", async () => {
    cenario.tabelas.variantes = [...(cenario.tabelas.variantes ?? []), { id: APARELHO, nome: "Galaxy A15", sku: "APA-1", produtos: { tipo: "aparelho" } }];
    cenario.tabelas.transferencias = [comFalta({ variante_id: APARELHO, quantidade: 1, quantidade_recebida: 0, observacao: "A caixa chegou sem o aparelho" })];
    cenario.tabelas.transferencia_itens = [{ transferencia_id: T, item_serializado_id: "i1", recebido: false }];
    let tela = await abrir();
    for (const trecho of ["Faltou 1: 1 ainda sem destino.", "IMEI/ICCID lidos nos itens que estão aqui (um por linha)", "algum não chegou"]) expect(tela, trecho).toContain(trecho);
    expect(tela).not.toContain("Quantas estão aqui");
    // O banco sem a migration: a função não traz as resoluções nem o campo; a tela mostra o que faltou e segue.
    delete cenario.tabelas.transferencia_resolucoes;
    cenario.tabelas.transferencias = [{ ...transferencia(9, "recebida_com_divergencia"), quantidade: 5, quantidade_recebida: 2, observacao: "A caixa chegou com três capas a menos" }];
    tela = await abrir();
    expect(tela).toContain("Faltaram 3: 3 ainda sem destino.");
  });

  it("a ação manda ao banco a decisão, o que foi contado ou lido, o motivo e a chave; os dados errados nem chegam lá", async () => {
    const CHAVE = "11111111-1111-4111-8111-111111111111";
    const base = { transferencia: T, serializado: "nao", chave: CHAVE, motivo: "Ficou na prateleira da origem" };
    expect(await destinoDe(resolverDivergencia(formulario({ ...base, decisao: "voltou_a_origem", quantidade: "2" })))).toBe("/transferencias?ok=divergencia");
    expect(cenario.chamadas).toEqual([["transferencia_resolver_divergencia", {
      p_transferencia: T, p_decisao: "voltou_a_origem", p_identificadores: [], p_quantidade: 2, p_motivo: "Ficou na prateleira da origem", p_chave: CHAVE }]]);

    // Aparelho: os números lidos, sem a quantidade. A baixa: nem números nem quantidade (vale para tudo o que falta).
    cenario.chamadas = [];
    await destinoDe(resolverDivergencia(formulario({ ...base, serializado: "sim", decisao: "chegou_depois", identificadores: "35-209900-176148-7" })));
    await destinoDe(resolverDivergencia(formulario({ ...base, serializado: "sim", decisao: "baixada", identificadores: "352099001761487", quantidade: "9" })));
    expect(cenario.chamadas.map(([, a]) => [a.p_decisao, a.p_identificadores, a.p_quantidade])).toEqual([
      ["chegou_depois", ["352099001761487"], null], ["baixada", [], null]]);

    // Nada chega ao banco: decisão desconhecida, transferência que não é um identificador, sem quantidade, sem IMEI, motivo curto.
    cenario.chamadas = [];
    for (const [campos, esperado] of [
      [{ ...base, decisao: "sumiu", quantidade: "1" }, "dados"], [{ ...base, transferencia: "9", decisao: "voltou_a_origem", quantidade: "1" }, "dados"],
      [{ ...base, decisao: "voltou_a_origem", quantidade: "0" }, "dados"], [{ ...base, decisao: "voltou_a_origem" }, "dados"],
      [{ ...base, serializado: "sim", decisao: "chegou_depois", identificadores: "" }, "dados"],
      [{ ...base, serializado: "sim", decisao: "chegou_depois", identificadores: "1234" }, "dados"],
      [{ ...base, decisao: "voltou_a_origem", quantidade: "1", motivo: "curto" }, "explicacao"],
    ] as const) {
      expect(await destinoDe(resolverDivergencia(formulario(campos))), JSON.stringify(campos)).toBe(`/transferencias?erro=${esperado}`);
    }
    expect(cenario.chamadas).toEqual([]);

    // A recusa do banco vira a mensagem do catálogo: outro lado ou sem permissão; a chave repetida com outros dados.
    for (const [code, esperado] of [["42501", "sem_permissao"], ["OR004", "repetida"], ["22023", "dados"], ["P0002", "nao_encontrada"]] as const) {
      cenario.erroDaResolucao = { code };
      expect(await destinoDe(resolverDivergencia(formulario({ ...base, decisao: "voltou_a_origem", quantidade: "1" })))).toBe(`/transferencias?erro=${esperado}`);
    }
    const tela = limpar(await Transferencias({ searchParams: Promise.resolve({ ok: "divergencia" }) }));
    expect(tela).toContain("Registrado: o que faltou teve destino, e o estoque foi acertado pelo livro.");
    expect(limpar(await Transferencias({ searchParams: Promise.resolve({ erro: "explicacao" }) }))).toContain("Explique o que houve com o que faltou, com pelo menos 10 letras");
  });
});

// TRF-f (o achado F24-01 da revisão do Codex de 24/11, P1): as em andamento sempre aparecem, cada parte tem as suas páginas,
// e a busca pelo número acha a que não está na página. F24-04: os passos são etapas diferentes.
describe("as em andamento, o histórico e a busca pelo número (TRF-f)", () => {
  beforeEach(() => { cenario.comFuncao = true; });

  it("as duas partes, com a contagem; a página de cada uma vai ao banco e a navegação guarda a da outra parte", async () => {
    cenario.tabelas.transferencias = [{ ...transferencia(4, "cancelada"), aberta: false }, { ...transferencia(1, "solicitada"), aberta: true }];
    cenario.contas = { abertas: 51, historico: 120, pagina_abertas: 2, paginas_abertas: 2, pagina: 3, paginas: 3 };
    const arvore = await Transferencias({ searchParams: Promise.resolve({ abertas: "2", historico: "3" }) });
    const tela = limpar(arvore);
    expect(cenario.argumentosDaTela).toMatchObject({ p_pagina_abertas: 2, p_pagina: 3 });
    for (const trecho of ["Em andamento (51)", "Histórico (120)", "Página 2 de 2", "Página 3 de 3"]) expect(tela, trecho).toContain(trecho);
    const links = enderecos(arvore);
    // Voltar uma página nas em andamento mantém o histórico na página 3, e o contrário.
    expect(links).toContain("/transferencias?historico=3");
    expect(links).toContain("/transferencias?abertas=2&historico=2");
    expect(tela).toContain("Os passos: pedir (reserva na origem: sai do disponível de lá) → separar → enviar (sai do físico da origem e fica em trânsito) → receber (entra no destino, uma vez só).");
  });

  it("a busca pelo número mostra só aquela transferência, ou diz que não há; o número fora da forma é ignorado", async () => {
    cenario.tabelas.transferencias = [{ ...transferencia(2, "separada"), aberta: true }];
    const achada = limpar(await Transferencias({ searchParams: Promise.resolve({ numero: "2" }) }));
    expect(cenario.argumentosDaTela).toMatchObject({ p_numero: 2 });
    expect(achada).toContain("Transferência Nº 2");
    expect(achada).toContain("Ver todas");
    expect(achada).not.toContain("Em andamento (");
    cenario.tabelas.transferencias = [];
    expect(limpar(await Transferencias({ searchParams: Promise.resolve({ numero: "99" }) }))).toContain("Nenhuma transferência Nº 99 saindo ou chegando nesta loja.");
    await Transferencias({ searchParams: Promise.resolve({ numero: "12a" }) });
    expect(cenario.argumentosDaTela.p_numero).toBeUndefined();
  });
});

// T5d (ORA-INV-007): o IMEI/ICCID do que chegou (ou voltou) também entra pela câmera, como na remessa (LerCodigo): cada leitura
// numa linha do campo, só IMEI ou ICCID, e quem confere envia. Quem decide é o banco. O acessório vai pela quantidade contada.
describe("T5d: escanear o que chegou", () => {
  const APARELHO = "00000000-0000-4000-8000-0000000000c2";
  const idDe = (numero: number) => `00000000-0000-4000-9000-${String(numero).padStart(12, "0")}`;
  type Elemento = ReactElement<Record<string, unknown>>;
  /** Os elementos da tela, na ordem (os componentes não são executados: vale o que a página passou a cada um). */
  function elementos(v: unknown): Elemento[] {
    const achados: Elemento[] = [];
    const andar = (x: unknown): void => {
      if (Array.isArray(x)) x.forEach(andar);
      else if (isValidElement<Record<string, unknown>>(x)) {
        achados.push(x);
        andar(x.props.children);
      }
    };
    andar(v);
    return achados;
  }
  /** O cartão da transferência de um número (o título começa pelo número dela). */
  const cartaoDa = (arvore: unknown, numero: number) => elementos(arvore).find((e) => String(e.props.titulo ?? "").startsWith(`Nº ${numero} ·`));
  const campos = (de: Elemento | undefined) => elementos(de).filter((e) => e.type === "textarea" || e.type === "input" || e.type === LerCodigo)
    .map((e) => (e.type === LerCodigo ? { camera: e.props } : { campo: e.props.name, id: e.props.id ?? null, tipo: e.props.type ?? e.type }));
  beforeEach(() => {
    cenario.comFuncao = true;
    cenario.tabelas.variantes = [...(cenario.tabelas.variantes ?? []), { id: APARELHO, nome: "Galaxy A15", sku: "APA-1", produtos: { tipo: "aparelho" } }];
  });

  it("receber: ao lado do campo dos IMEI/ICCID, a câmera, que lê só IMEI ou ICCID e não envia sozinha; o acessório vai pela quantidade", async () => {
    cenario.tabelas.transferencias = [
      { ...transferencia(5, "enviada"), origem_id: DESTINO, destino_id: ORIGEM, variante_id: APARELHO, quantidade: 1 },
      { ...transferencia(6, "enviada"), origem_id: DESTINO, destino_id: ORIGEM },
    ];
    const arvore = await Transferencias({ searchParams: Promise.resolve({}) });
    const receber = (numero: number) => elementos(cartaoDa(arvore, numero)).find((e) => e.type === "form" && e.props.action === receberTransferencia);
    expect(campos(receber(5))).toEqual([
      { campo: "transferencia", id: null, tipo: "hidden" }, { campo: "serializado", id: null, tipo: "hidden" },
      { campo: "identificadores", id: `receber-${idDe(5)}`, tipo: "textarea" },
      { camera: { alvo: `receber-${idDe(5)}`, enviar: false, identificador: true } },
      { campo: "observacao", id: null, tipo: "input" },
    ]);
    expect(limpar(receber(5))).toContain("IMEI/ICCID lidos nos itens que chegaram (um por linha)");
    expect(campos(receber(6)).map((c) => ("camera" in c ? "camera" : c.campo))).toEqual(["transferencia", "serializado", "quantidade", "observacao"]);
  });

  it("o que chegou depois e o que voltou também entram pela câmera, cada campo com a sua", async () => {
    const comFalta = (numero: number, mudar: Record<string, unknown>) => ({ ...transferencia(numero, "recebida_com_divergencia"), variante_id: APARELHO, quantidade: 2,
      quantidade_recebida: 1, observacao: "Faltou um aparelho na caixa", divergencia_resolvida_em: null, ...mudar });
    cenario.tabelas.transferencias = [comFalta(7, { origem_id: DESTINO, destino_id: ORIGEM }), comFalta(8, {})];
    cenario.tabelas.transferencia_resolucoes = [];
    const arvore = await Transferencias({ searchParams: Promise.resolve({}) });
    const lidos = (numero: number) => campos(cartaoDa(arvore, numero)).filter((c) => "camera" in c || c.campo === "identificadores");
    expect(lidos(7)).toEqual([{ campo: "identificadores", id: `chegou-${idDe(7)}`, tipo: "textarea" }, { camera: { alvo: `chegou-${idDe(7)}`, enviar: false, identificador: true } }]);
    expect(lidos(8)).toEqual([{ campo: "identificadores", id: `voltou-${idDe(8)}`, tipo: "textarea" }, { camera: { alvo: `voltou-${idDe(8)}`, enviar: false, identificador: true } }]);
    // Os dois campos continuam obrigatórios (sem IMEI lido, nada a registrar).
    expect(elementos(arvore).filter((e) => e.type === "textarea").map((e) => e.props.required)).toEqual([true, true]);
  });
});

// T5d (ORA-INV-007): no Estoque, o link "na rede" virou "<M> no resto da rede" (o "na rede" só fica quando a rede não vem). O alto
// desta tela ensina o caminho de agora: o nome do produto ou o número do resto da rede, que abrem o "Onde tem".
describe("T5d: como pedir uma transferência", () => {
  it("o alto da tela manda tocar no nome do produto ou em \"no resto da rede\", o texto do Estoque de agora", async () => {
    cenario.comFuncao = true;
    const tela = limpar(await Transferencias({ searchParams: Promise.resolve({}) }));
    expect(tela).toContain("Para pedir, abra o produto no estoque: toque no nome dele ou em \"no resto da rede\", ao lado, para ver onde tem.");
    expect(tela).not.toContain("toque em \"na rede\"");
  });
});

it("a busca superior reconsulta sem alterar estoque e distingue resultado vazio, erro e limite", async () => {
  const dados = new FormData();
  const buscar = () => buscarTransferencias({ itens: [], mensagem: "" }, dados);
  dados.set("busca", "a");
  expect((await buscar()).mensagem).toContain("dois caracteres");
  expect(cenario.chamadas).toEqual([]);
  dados.set("busca", "7");
  expect((await buscar()).mensagem).toContain("Nenhuma transferência");
  expect(cenario.chamadas.pop()).toEqual(["transferencias_buscar", { p_termo: "7" }]);
  dados.set("busca", "352099 001700021");
  expect((await buscar()).mensagem).toContain("Nenhuma transferência");
  expect(cenario.chamadas).toEqual([["transferencias_buscar", { p_termo: "352099001700021" }]]);
  cenario.tabelas.resultados = Array.from({ length: 31 }, (_, n) => ({ numero: n + 1, produto: "Cabo", situacao: "enviada", remessa: 2 }));
  const lista = await buscar();
  expect(lista.itens).toHaveLength(30);
  expect(lista.mensagem).toContain("30 mais recentes");
  cenario.erroDaResolucao = { code: "PGRST202" };
  expect(await buscar()).toEqual({ itens: [], mensagem: "Busca indisponível. Tente novamente ou procure pelo número." });
});

// A14/J04 (ORA-INV-007, AD-TRANSFER-IMEIS): a foto da variante ao lado da conferência, só no que esta loja recebe agora.
// Fotos e Storage simulados; não prova câmera física nem a conferência da remessa no balcão.
describe("A14: a foto da variante no recebimento", () => {
  const PRODUTO = "00000000-0000-4000-8000-0000000000d1";
  const OUTRA = "00000000-0000-4000-8000-0000000000c9";
  const chegando = (situacao = "enviada") => ({ ...transferencia(7, situacao), origem_id: DESTINO, destino_id: ORIGEM });
  const foto = (variante: string | null, caminho: string, substituida_em: string | null = null) => ({ produto_id: PRODUTO, variante_id: variante, caminho, ilustracao: false, substituida_em });
  const abrir = async () => limpar(await Transferencias({ searchParams: Promise.resolve({}) }));
  beforeEach(() => {
    cenario.comFuncao = true;
    cenario.tabelas.transferencias = [chegando()];
    cenario.tabelas.variantes = [{ id: CAPA, produto_id: PRODUTO, ativa: true, nome: "Capa de silicone", sku: "ACE-1", produtos: { tipo: "acessorio", ativo: true } }];
    cenario.tabelas.fotos_produto = [];
  });

  it("a foto própria da variante aparece ao lado da quantidade contada", async () => {
    cenario.tabelas.fotos_produto = [foto(CAPA, "p/capa.jpg"), foto(null, "p/geral.jpg")];
    const t = await abrir();
    expect(t).toContain("https://fotos.invalid/p/capa.jpg");
    expect(t).toContain("Quantidade contada");
    expect(t).toContain("Receber e conferir");
  });

  it("só assina a foto vigente dos escopos exibidos: a substituída (antes da vigente) e a da irmã ficam fora", async () => {
    cenario.tabelas.fotos_produto = [foto(CAPA, "p/capa-antiga.jpg", "2026-12-01T10:00:00Z"), foto(CAPA, "p/capa.jpg"), foto(OUTRA, "p/irma.jpg")];
    const t = await abrir();
    expect(cenario.assinados).toEqual(["p/capa.jpg"]);
    expect(t).toContain("https://fotos.invalid/p/capa.jpg");
    expect(t).not.toMatch(/capa-antiga|irma\.jpg/);
    expect(t).toContain("Receber e conferir");
  });

  it.each([
    ["sem foto nenhuma", () => [], "sem foto"],
    ["só a foto de outra variante do produto", () => [foto(OUTRA, "p/outra.jpg")], "sem foto"],
  ])("%s: ausência neutra e o formulário segue", async (_caso, fotos, texto) => {
    cenario.tabelas.fotos_produto = fotos();
    const t = await abrir();
    expect(t).toContain(texto);
    expect(t).not.toContain("fotos.invalid");
    expect(t).toContain("Receber e conferir");
  });

  it.each([
    ["variante inativa, sem saldo no destino e sem pendência", { ativa: false }, "sem foto"],
    ["produto inativo", { produtos: { tipo: "acessorio", ativo: false } }, "sem foto"],
    ["variante e produto ativos, sem pendência (a regra existente alcança)", {}, "https://fotos.invalid/p/geral.jpg"],
  ])("só a geral vigente, %s", async (_caso, mudanca, esperado) => {
    cenario.tabelas.variantes = [{ ...cenario.tabelas.variantes![0], ...mudanca }];
    cenario.tabelas.fotos_produto = [foto(null, "p/geral.jpg")];
    cenario.tabelas.pendencias_de_foto = [];
    const t = await abrir();
    expect(t).toContain(esperado);
    if (esperado === "sem foto") expect(t).not.toContain("p/geral.jpg");
    for (const intacto of ["Capa de silicone (ACE-1)", "Quantidade contada", "Receber e conferir"]) expect(t).toContain(intacto);
    expect(t).toMatch(/Capa de silicone × 2/);
  });

  it("variante pendente de foto própria não herda a geral", async () => {
    cenario.tabelas.fotos_produto = [foto(null, "p/geral.jpg")];
    cenario.tabelas.pendencias_de_foto = [{ produto_id: PRODUTO, variante_id: CAPA, sku: "ACE-1", nome: "Capa", motivo: "cor sem foto" }];
    const t = await abrir();
    expect(t).toContain("variante sem foto própria");
    expect(t).not.toContain("p/geral.jpg");
    expect(t).toContain("Receber e conferir");
  });

  it.each([
    ["Storage", "foto indisponível"], ["fotos_produto", "sem foto"], ["variantes", "sem foto"],
  ])("falha em %s: sem foto, sem erro e com o formulário", async (falha, texto) => {
    cenario.tabelas.fotos_produto = [foto(CAPA, "p/capa.jpg")];
    cenario.falhas = new Set([falha === "Storage" ? "storage" : falha]);
    const t = await abrir();
    expect(t).toContain(texto);
    expect(t).not.toContain("fotos.invalid");
    expect(t).toContain("Receber e conferir");
  });

  it.each([
    ["sem permissão de transferir", () => { cenario.permissoes = new Set(); }],
    ["chegando, mas ainda não enviada", () => { cenario.tabelas.transferencias = [chegando("separada")]; }],
    ["enviada, mas saindo daqui", () => { cenario.tabelas.transferencias = [transferencia(7, "enviada")]; }],
  ])("%s: nenhuma leitura de foto", async (_caso, preparar) => {
    cenario.tabelas.fotos_produto = [foto(CAPA, "p/capa.jpg")];
    preparar();
    const t = await abrir();
    expect(cenario.leiturasSeparadas).toBe(0);
    expect(t).not.toContain("fotos.invalid");
    expect(t).not.toContain("Quantidade contada");
  });
});
