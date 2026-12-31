// A tela das contas dos marketplaces pela API e as ações dos anúncios (lote MKTPL-b: ORA-MKTPL-001, 002, 005 e 007; ADR-028)
// com a sessão e o Supabase SIMULADOS: nenhuma credencial; contas, produtos e lojas fictícios. As regras (o dono, a reserva
// antes de publicar, o mesmo IMEI uma vez só) estão no banco: packages/banco/src/marketplaces-pela-api.test.ts.
import { isValidElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ERROS_DAS_CONTAS } from "../../../../lib/marketplaces/pela-api";

const CONTA = "00000000-0000-4000-8000-0000000000a1";
const LOJA = "00000000-0000-4000-8000-0000000000b1";
const ANUNCIO = "00000000-0000-4000-8000-0000000000c1";
type Resposta = { data: unknown; error: null | { code: string; message?: string } };
const cenario = vi.hoisted(() => ({
  permissoes: new Set<string>(),
  chamadas: [] as { nome: string; argumentos: Record<string, unknown> }[],
  respostas: {} as Record<string, Resposta>,
  lojas: [] as Record<string, unknown>[],
}));
vi.mock("next/headers", () => ({ cookies: async () => ({ getAll: () => [], set: () => undefined }) }));
vi.mock("next/navigation", () => ({ redirect: (destino: string) => { throw new Error(`redirecionou para ${destino}`); } }));

class Consulta {
  select() { return this; }
  in() { return this; }
  order() { return this; }
  then(resolver: (r: Resposta) => unknown) { return Promise.resolve({ data: cenario.lojas, error: null }).then(resolver); }
}
const sessaoFicticia = {
  usuario: { id: "eu" },
  situacao: { usuario_ativo: true, sessao_no_turno: true, unidade_id: LOJA, unidade_nome: "Loja A (teste)", turno_termina_em: "2026-12-03T23:00:00Z" },
  get molde() { return { permissoes: cenario.permissoes, nome: "Dono (fictício)", vinculos: [], pendencias: { aprovacoes: 0, notas: 0 } }; },
  supabase: {
    from: () => new Consulta(),
    rpc: async (nome: string, argumentos: Record<string, unknown> = {}) => {
      cenario.chamadas.push({ nome, argumentos });
      return cenario.respostas[nome] ?? { data: null, error: null };
    },
  },
};
vi.mock("../../../../lib/acesso/sessao", () => ({ FalhaDoServico: class extends Error {}, obterSessao: async () => sessaoFicticia }));

import { encerrarAnuncio, salvarAnuncio } from "./acoes";
import ContasDosMarketplaces from "./page";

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
const tela = async (busca: Record<string, string> = {}) => texto(await ContasDosMarketplaces({ searchParams: Promise.resolve(busca) })).replace(/\s+/g, " ");
const chamadas = (nome: string) => cenario.chamadas.filter((c) => c.nome === nome).map((c) => c.argumentos);
const formulario = (campos: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(campos)) f.set(k, v);
  return f;
};
const PAINEL = {
  contas: [{ id: CONTA, canal: "mercado_livre", conta_externa: "207035636", nome: null, situacao: "conectada", motivo: null,
    acesso_vence_em: "2026-12-03T21:00:00+00:00", conectada_em: "2026-12-03T15:00:00+00:00", consultado_ate: "2026-12-03T16:00:00+00:00" }],
  anuncios: [{ id: ANUNCIO, canal: "mercado_livre", conta_id: CONTA, sku: "APA-0001", produto: "Galaxy A15 (teste)", loja: "Loja A (teste)",
    id_externo: "MLB12345678", variacao_externa: null, preco_centavos: 159_900, quantidade_desejada: 2, quantidade_publicada: null,
    no_anuncio: 2, em_pedidos: 0, situacao: "a_sincronizar", motivo: null, sincronizado_em: null }],
  autorizacoes: [], avisos: [{ canal: "mercado_livre", pendentes: 1, falhas: 0 }],
  eventos: [{ canal: "mercado_livre", pedido: "2195160686", evento: "pago", aplicado_em: "2026-12-03T16:00:00+00:00" }],
};
const ML = { MERCADOLIVRE_APP_ID: "1234567890123456", MERCADOLIVRE_CLIENT_SECRET: "segredo-ficticio-do-app-0001",
  MERCADOLIVRE_REDIRECT_URI: "https://ora5g.com.br/api/marketplaces/mercadolivre/retorno" };

beforeEach(() => {
  for (const nome of [...Object.keys(ML), "TIKTOKSHOP_APP_KEY", "TIKTOKSHOP_APP_SECRET", "TIKTOKSHOP_SERVICE_ID", "TIKTOKSHOP_REDIRECT_URI",
    "SHOPEE_ENVIRONMENT", "SHOPEE_PARTNER_ID", "SHOPEE_PARTNER_KEY", "SHOPEE_REDIRECT_URI"]) vi.stubEnv(nome, "");
  cenario.permissoes = new Set(["resultado.ver"]);
  cenario.chamadas = [];
  cenario.respostas = { marketplace_contas_painel: { data: { contas: [], anuncios: [], autorizacoes: [], avisos: [], eventos: [] }, error: null } };
  cenario.lojas = [{ id: LOJA, nome: "Loja A (teste)", tipo: "loja_fisica" }];
});
afterEach(() => { vi.unstubAllEnvs(); });

describe("a tela das contas dos marketplaces (MKTPL-b)", () => {
  it("só para quem vê o resultado (o dono): os outros não leem nada", async () => {
    cenario.permissoes = new Set();
    expect(await tela()).toContain(ERROS_DAS_CONTAS.permissao);
    expect(cenario.chamadas).toEqual([]);
  });

  it("sem as variáveis: cada canal diz aguardando chave e só os NOMES do que falta; sem conta, sem o formulário do anúncio", async () => {
    const t = await tela();
    expect(t).toContain("Aguardando chave: falta MERCADOLIVRE_APP_ID, MERCADOLIVRE_CLIENT_SECRET, MERCADOLIVRE_REDIRECT_URI.");
    expect(t).toContain("Aguardando chave: falta TIKTOKSHOP_APP_KEY, TIKTOKSHOP_APP_SECRET, TIKTOKSHOP_SERVICE_ID, TIKTOKSHOP_REDIRECT_URI.");
    expect(t).toContain("Aguardando chave: falta SHOPEE_ENVIRONMENT, SHOPEE_PARTNER_ID, SHOPEE_PARTNER_KEY, SHOPEE_REDIRECT_URI.");
    expect(t).toContain("Nenhuma conta conectada");
    expect(t).not.toContain("Conectar conta");
    expect(t).not.toContain("Salvar e reservar");
  });

  it("o Mercado Livre ligado com a conta e o anúncio: o botão Conectar, a reserva, o que foi ao canal e o formulário", async () => {
    for (const [k, v] of Object.entries(ML)) vi.stubEnv(k, v);
    cenario.respostas.marketplace_contas_painel = { data: PAINEL, error: null };
    const t = await tela({ ok: "anuncio_salvo" });
    expect(t).toContain("Conectar conta");
    expect(t).toContain("Configuração do site pronta para conectar a conta.");
    expect(t).toContain("Mercado Livre · conta 207035636");
    expect(t).toContain("Galaxy A15 (teste) (APA-0001)");
    expect(t).toContain("2 reservada(s) no anúncio · 0 em pedido(s) · no canal: ainda não enviado");
    expect(t).toContain("a enviar ao canal");
    expect(t).toContain("Mercado Livre: 1 aviso(s) na fila");
    expect(t).toContain("pedido 2195160686 · pago");
    expect(t).toContain("Salvar e reservar");
    // O segredo nunca aparece na tela.
    expect(t).not.toContain(ML.MERCADOLIVRE_CLIENT_SECRET);
  });

  it("configuração web sem conta permite conectar e não indica sincronização de pedidos", async () => {
    for (const [k, v] of Object.entries(ML)) vi.stubEnv(k, v);
    const t = await tela();
    expect(t).toContain("Configuração do site pronta para conectar a conta.");
    expect(t).toContain("Nenhuma conta conectada");
    expect(t).not.toContain("o servidor lê os pedidos e manda os anúncios");
    expect(t).not.toContain(ML.MERCADOLIVRE_CLIENT_SECRET);
  });

  it("apresenta o histórico de autorizações sem presumir worker ativo, sem estado bruto ou segredo", async () => {
    const autorizacoes = ["aguardando", "recebida", "trocada", "falhou", "expirada", "conteudo_desconhecido"].map((situacao, i) => ({
      id: `autorizacao-interna-${i}`, canal: "mercado_livre", situacao, motivo: "motivo_bruto_privado",
      criada_em: "2026-12-03T15:00:00+00:00", expira_em: "2999-12-03T15:15:00+00:00",
      codigo: "codigo-ficticio-privado", conta_externa: "conta-externa-ficticia",
    }));
    cenario.respostas.marketplace_contas_painel = { data: { ...PAINEL, contas: [], anuncios: [], autorizacoes }, error: null };
    const t = await tela();
    for (const rotulo of ["aguardando retorno", "retorno recebido", "troca concluída", "falhou", "expirada", "estado desconhecido"]) expect(t).toContain(rotulo);
    expect(t).toContain("Ainda não confirma conexão nem sincronização");
    expect(t).toContain("Há retorno recebido aguardando processamento");
    expect(t).toContain("Nenhuma conta conectada");
    for (const bruto of ["motivo_bruto_privado", "codigo-ficticio-privado", "conta-externa-ficticia", "autorizacao-interna-", "conteudo_desconhecido"]) expect(t).not.toContain(bruto);
    expect(cenario.chamadas.map(c => c.nome)).toEqual(["marketplace_contas_painel"]);
  });

  it("mostra que o prazo terminou mesmo quando a fila ainda consta como aguardando", async () => {
    cenario.respostas.marketplace_contas_painel = { data: { ...PAINEL, autorizacoes: [{
      id: "autorizacao-vencida", canal: "shopee", situacao: "aguardando", motivo: null,
      criada_em: "2000-12-03T15:00:00+00:00", expira_em: "2000-12-03T15:15:00+00:00",
    }] }, error: null };
    const t = await tela();
    expect(t).toContain("prazo encerrado");
    expect(t).not.toContain("aguardando retorno");
  });

  it("o painel fora do formato não vira meia tela", async () => {
    cenario.respostas.marketplace_contas_painel = { data: { ...PAINEL, contas: [{ ...PAINEL.contas[0], canal: "amazon" }] }, error: null };
    await expect(tela()).rejects.toThrow();
  });
});

describe("as ações dos anúncios (MKTPL-b)", () => {
  const certo = { conta: CONTA, unidade: LOJA, sku: "APA-0001", id_externo: "MLB12345678", variacao_externa: "", preco: "1.599,00", quantidade: "2" };

  it("salvar: uma função do banco, com o preço em centavos; o banco reserva e responde", async () => {
    await expect(salvarAnuncio(formulario(certo))).rejects.toThrow("redirecionou para /relatorios/marketplaces/contas?ok=anuncio_salvo");
    expect(chamadas("marketplace_anuncio_salvar")).toEqual([{ p_conta: CONTA, p_sku: "APA-0001", p_unidade: LOJA, p_id_externo: "MLB12345678",
      p_variacao_externa: null, p_preco_centavos: 159_900, p_quantidade: 2 }]);
    cenario.respostas.marketplace_anuncio_salvar = { data: null, error: { code: "OR001", message: "Estoque insuficiente" } };
    await expect(salvarAnuncio(formulario(certo))).rejects.toThrow("redirecionou para /relatorios/marketplaces/contas?erro=sem_unidades");
  });

  it("o formulário fora do formato e quem não é o dono voltam sem chamar o banco", async () => {
    await expect(salvarAnuncio(formulario({ ...certo, quantidade: "501" }))).rejects.toThrow("?erro=anuncio");
    cenario.permissoes = new Set();
    await expect(salvarAnuncio(formulario(certo))).rejects.toThrow("?erro=permissao");
    await expect(encerrarAnuncio(formulario({ anuncio: ANUNCIO }))).rejects.toThrow("?erro=permissao");
    expect(cenario.chamadas).toEqual([]);
  });

  it("encerrar: pelo id do anúncio; o id fora do formato não vai ao banco", async () => {
    await expect(encerrarAnuncio(formulario({ anuncio: ANUNCIO }))).rejects.toThrow("redirecionou para /relatorios/marketplaces/contas?ok=anuncio_encerrado");
    expect(chamadas("marketplace_anuncio_encerrar")).toEqual([{ p_anuncio: ANUNCIO }]);
    await expect(encerrarAnuncio(formulario({ anuncio: "1; drop" }))).rejects.toThrow("?erro=produto");
    expect(cenario.chamadas).toHaveLength(1);
  });
});
