// A rodada do WhatsApp no worker (WHATS-b) com banco e Meta SIMULADOS (dados fictícios; nada sai para a Meta): o número
// sem rede só lê os avisos; com rede, os modelos vencidos são lidos de novo, a fila sai e cada resultado vai para o banco;
// a assinatura que não confere é recusada; o token que não serve para a rodada e devolve o resto à fila; os ganchos
// WHATS-007/008 estão desligados.
import { describe, expect, it } from "vitest";

import { canalDaNota, rodadaDaCaixa, type AvisoGuardado, type BancoDaCaixa, type Ligacao, type ResultadoDaSaida, type Saida } from "./caixa.ts";
import { GANCHOS_LIGADOS, rodarGanchos } from "./ganchos.ts";
import type { ClienteDaMeta, ResultadoDaMeta } from "./meta.ts";

const SEGREDO_DO_APP = "segredo-do-app-ficticio-0123456789";
const CORPO = '{"object":"whatsapp_business_account","entry":[]}';
const ASSINATURA = "sha256=dc2ae1c563e20493f2c233986d2ebec8120bae06b2f68c84162e2c2755a55cd0";
const AGORA = Date.parse("2026-12-03T20:00:00Z");

function bancoCom(ligacao: Ligacao, opcoes: { avisos?: AvisoGuardado[]; saidas?: Saida[] } = {}) {
  const chamadas: string[] = [];
  const aplicados: [number, boolean, number][] = [];
  const resultados: [number, ResultadoDaSaida][] = [];
  let avisos = [...(opcoes.avisos ?? [])];
  let saidas = [...(opcoes.saidas ?? [])];
  const banco: BancoDaCaixa = {
    ligar: async (numero, impressao) => { chamadas.push(`ligar:${numero}:${impressao.slice(0, 8)}`); return ligacao; },
    gravarModelos: async (_numero, modelos) => { chamadas.push(`modelos:${modelos.length}`); return modelos.length; },
    avisos: async (limite) => { const lote = avisos.slice(0, limite); avisos = avisos.slice(limite); return lote; },
    aplicarAviso: async (id, r) => { aplicados.push([id, r.assinatura_valida, r.eventos.length]); return {}; },
    saidas: async (_numero, limite) => { chamadas.push("saidas"); const lote = saidas.slice(0, limite); saidas = saidas.slice(limite); return lote; },
    resultadoDaSaida: async (id, r) => { resultados.push([id, r]); return r.situacao; },
    limpar: async () => { chamadas.push("limpar"); return { avisos: 0, mensagens: 0 }; },
  };
  return { banco, chamadas, aplicados, resultados };
}
function metaQue(respostas: ResultadoDaMeta[], modelos: Awaited<ReturnType<ClienteDaMeta["listarModelos"]>> = { tipo: "lista", modelos: [], ignorados: 0 }) {
  const envios: { tipo: string; para: unknown; conteudo: unknown }[] = [];
  const meta: ClienteDaMeta = {
    enviarTexto: async (para, texto) => { envios.push({ tipo: "texto", para, conteudo: texto }); return respostas.shift() as ResultadoDaMeta; },
    enviarModelo: async (para, modelo, valores, documento) => { envios.push({ tipo: "modelo", para, conteudo: [modelo.nome, valores, documento] }); return respostas.shift() as ResultadoDaMeta; },
    listarModelos: async () => { envios.push({ tipo: "lista", para: null, conteudo: null }); return modelos; },
  };
  return { meta, envios };
}
const SEM_REDE: Ligacao = { organizacaoId: null, modelosSincronizadosEm: null, nota: null };
const COM_REDE: Ligacao = { organizacaoId: "org-1", modelosSincronizadosEm: new Date(AGORA - 3_600_000).toISOString(), nota: null };
const texto = (id: number): Saida => ({ id, waId: "5541987650001", usuario: null, tipo: "texto", texto: `Resposta ${id}`, modelo: null, valores: [] });
const rodar = (banco: BancoDaCaixa, meta: ClienteDaMeta) => rodadaDaCaixa({ banco, meta, numero: "109876543210", segredoDoApp: SEGREDO_DO_APP, agora: () => AGORA });

describe("a rodada do WhatsApp no worker", () => {
  it("número sem rede: registra a impressão, lê os avisos (a assinatura conferida de novo) e não expede nada", async () => {
    const b = bancoCom(SEM_REDE, { avisos: [{ id: 1, corpo: CORPO, assinatura: ASSINATURA }, { id: 2, corpo: CORPO, assinatura: `sha256=${"0".repeat(64)}` }] });
    const m = metaQue([]);
    const r = await rodar(b.banco, m.meta);
    expect(b.chamadas).toEqual(["ligar:109876543210:77b16795", "limpar"]);
    expect(b.aplicados).toEqual([[1, true, 0], [2, false, 0]]);
    expect(r).toMatchObject({ ligada: false, parada: null, avisos: { lidos: 1, recusados: 1, falhas: 0 }, modelos: null });
    expect(m.envios).toEqual([]);
  });

  it("com rede: os modelos em dia não são lidos; a fila sai e cada resultado vai para o banco (sem reenvio às cegas)", async () => {
    const b = bancoCom(COM_REDE, { saidas: [texto(1), texto(2), texto(3), { ...texto(4), tipo: "modelo", texto: null, modelo: { nome: "pedido_pronto", idioma: "pt_BR", formato: "POSITIONAL", parametros: ["1"] }, valores: ["Carla"] }] });
    const m = metaQue([
      { tipo: "aceita", id: "wamid.F.1", waId: "5541987650001", usuario: "BR.ficticio1" },
      { tipo: "recusada", motivo: "A janela de 24 horas fechou: só um modelo aprovado pode ir agora", codigo: 131047, refazerModelos: false, pararRodada: false },
      { tipo: "sem_resposta", motivo: "Sem resposta da Meta depois do envio: conferir antes de mandar de novo" },
      { tipo: "nada_saiu", motivo: "A Meta pediu para esperar (limite de envio do número)", codigo: 130429, pararRodada: false },
    ]);
    const r = await rodar(b.banco, m.meta);
    expect(m.envios.map((e) => e.tipo)).toEqual(["texto", "texto", "texto", "modelo"]);
    expect(m.envios[3]?.conteudo).toEqual(["pedido_pronto", ["Carla"], undefined]);
    expect(b.resultados).toEqual([
      [1, { situacao: "aceita", provedor_id: "wamid.F.1", wa_id: "5541987650001", usuario: "BR.ficticio1" }],
      [2, { situacao: "falhou", erro: "A janela de 24 horas fechou: só um modelo aprovado pode ir agora" }],
      [3, { situacao: "desconhecida", erro: "Sem resposta da Meta depois do envio: conferir antes de mandar de novo" }],
      [4, { situacao: "na_fila", erro: "A Meta pediu para esperar (limite de envio do número)" }],
    ]);
    expect(r.saidas).toEqual({ aceitas: 1, falhas: 1, desconhecidas: 1, devolvidas: 1 });
    expect(r.modelos).toBeNull();
  });

  it("modelos vencidos são lidos antes de expedir; o modelo que mudou na Meta faz ler a lista de novo", async () => {
    const b = bancoCom({ ...COM_REDE, modelosSincronizadosEm: new Date(AGORA - 7 * 3_600_000).toISOString() }, { saidas: [texto(1)] });
    const m = metaQue([{ tipo: "recusada", motivo: "O modelo foi desativado na Meta", codigo: 132016, refazerModelos: true, pararRodada: false }]);
    await rodar(b.banco, m.meta);
    expect(m.envios.map((e) => e.tipo)).toEqual(["lista", "texto", "lista"]);
    expect(b.chamadas.filter((c) => c.startsWith("modelos"))).toEqual(["modelos:0", "modelos:0"]);
  });

  it("o token que não serve para a rodada: o resto da leva volta para a fila sem sair", async () => {
    const b = bancoCom(COM_REDE, { saidas: [texto(1), texto(2), texto(3)] });
    const m = metaQue([{ tipo: "nada_saiu", motivo: "A chave do WhatsApp venceu ou foi trocada (token)", codigo: 190, pararRodada: true }]);
    const r = await rodar(b.banco, m.meta);
    expect(m.envios).toHaveLength(1);
    expect(b.resultados.map(([id, x]) => [id, x.situacao])).toEqual([[1, "na_fila"], [2, "na_fila"], [3, "na_fila"]]);
    expect(b.resultados[1]?.[1]).toEqual({ situacao: "na_fila", erro: "Nada saiu: A chave do WhatsApp venceu ou foi trocada (token)" });
    expect(r.parada).toBe("A chave do WhatsApp venceu ou foi trocada (token)");
  });

  it("a lista de modelos que o token não deixa ler também para a rodada antes de expedir", async () => {
    const b = bancoCom({ ...COM_REDE, modelosSincronizadosEm: null }, { saidas: [texto(1)] });
    const m = metaQue([], { tipo: "falha", motivo: "A chave do WhatsApp venceu ou foi trocada (token)", pararRodada: true });
    const r = await rodar(b.banco, m.meta);
    expect(r.parada).toBe("A chave do WhatsApp venceu ou foi trocada (token)");
    expect(b.chamadas).not.toContain("saidas");
    expect(m.envios.map((e) => e.tipo)).toEqual(["lista"]);
  });
});

describe("a nota pelo canal da Meta (K1c) e os ganchos", () => {
  it("o modelo da nota leva o PDF no cabeçalho e, no corpo, o primeiro nome e o número (até os campos do modelo)", async () => {
    const m = metaQue([{ tipo: "aceita", id: "wamid.NOTA", waId: null, usuario: null }, { tipo: "nada_saiu", motivo: "x", codigo: null, pararRodada: false }]);
    const canal = canalDaNota(m.meta, { nome: "nota_fiscal", idioma: "pt_BR", formato: "POSITIONAL", parametros: ["1", "2"] });
    const pedido = { telefone: "5541987650001", linkDoDocumento: "https://assinado.invalid/n.pdf", nomeDoArquivo: "nota-801.pdf", primeiroNome: "Carla", numeroDaNota: "801" };
    expect(await canal.enviarDocumento(pedido)).toEqual({ tipo: "aceito", idDaMensagem: "wamid.NOTA" });
    expect(m.envios[0]).toEqual({ tipo: "modelo", para: { waId: "5541987650001", usuario: null }, conteudo: ["nota_fiscal", ["Carla", "801"], { link: "https://assinado.invalid/n.pdf", nomeDoArquivo: "nota-801.pdf" }] });
    expect(await canal.enviarDocumento({ ...pedido, primeiroNome: "" })).toEqual({ tipo: "sem_resposta", motivo: "x", saiu: false });
    const umCampo = canalDaNota(metaQue([{ tipo: "aceita", id: "w", waId: null, usuario: null }]).meta, { nome: "n", idioma: "pt_BR", formato: "NAMED", parametros: ["nome"] });
    expect(await umCampo.enviarDocumento(pedido)).toMatchObject({ tipo: "aceito" });
  });

  it("WHATS-007 e WHATS-008 desligados: nenhum gancho roda, nem com ação dada", async () => {
    expect(Object.values(GANCHOS_LIGADOS).every((ligado) => ligado === false)).toBe(true);
    let chamou = false;
    expect(await rodarGanchos({ sugestao_da_ia: async () => { chamou = true; return 1; }, pos_venda_automatico: async () => { chamou = true; return 1; } })).toBe(0);
    expect(chamou).toBe(false);
    expect(await rodarGanchos({ pos_venda_automatico: async () => 1 }, { ...GANCHOS_LIGADOS, pos_venda_automatico: true })).toBe(1);
  });
});
