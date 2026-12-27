// A medição dos anúncios na loja online (lote INTEG-MG; ORA-META-005; ADR-027), com o Supabase SIMULADO: o aviso só
// aparece com a medição configurada e sem escolha; o sim só vale gravado no banco; sem o sim, nada é registrado (nem a
// visita, nem o carrinho, nem o início da compra); com ele, o evento vai ao banco sem valor nem itens. Quem decide o resto
// é o banco: packages/banco/src/medicao-e-feeds.test.ts. Dados FICTÍCIOS.
import { isValidElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const ORGANIZACAO = "00000000-0000-4000-8000-000000000001";
const PRODUTO = "00000000-0000-4000-8000-0000000000a1";
const VARIANTE = "00000000-0000-4000-8000-0000000000d1";
const LOJA = "00000000-0000-4000-8000-0000000000c1";
const CHAVE = "00000000-0000-4000-8000-0000000000e1";
const cenario = vi.hoisted(() => ({
  respostas: {} as Record<string, { data: unknown; error: null | { code: string } }>,
  chamadas: [] as { nome: string; argumentos: Record<string, unknown> }[],
  cookies: new Map<string, string>(),
}));
vi.mock("next/font/google", () => ({ Archivo: () => ({ variable: "fonte-vitrine" }) }));
vi.mock("next/navigation", () => ({ redirect: (destino: string) => { throw new Error(`redirecionou para ${destino}`); } }));
vi.mock("next/headers", () => ({
  headers: async () => ({ get: (n: string) => (n === "x-forwarded-for" ? "203.0.113.7" : n === "user-agent" ? "Mozilla/5.0 (teste)" : null) }),
  cookies: async () => ({
    get: (n: string) => (cenario.cookies.has(n) ? { name: n, value: cenario.cookies.get(n) } : undefined),
    set: (n: string, v: string) => { cenario.cookies.set(n, v); },
    delete: (n: string | { name: string }) => { cenario.cookies.delete(typeof n === "string" ? n : n.name); },
  }),
}));
vi.mock("../../lib/supabase/servidor", () => ({
  clienteSupabaseServidor: async () => ({
    rpc: async (nome: string, argumentos: Record<string, unknown>) => { cenario.chamadas.push({ nome, argumentos }); return cenario.respostas[nome] ?? { data: null, error: { code: "PGRST202" } }; },
  }),
}));

import { COOKIE_DO_CARRINHO, escreverCarrinho } from "../../lib/loja/carrinho";
import { COOKIE_DA_MEDICAO, escreverNao, escreverSim, VERSAO_DA_MEDICAO } from "../../lib/loja/medicao";
import { adicionarAoCarrinho, pedirNoSite } from "./carrinho/acoes";
import LayoutDaLoja from "./layout";
import { decidirMedicao, medirVisita } from "./acoes";

const VISITANTE = "5e000000-0000-4000-8000-000000000001";
const formulario = (campos: Record<string, string>) => { const f = new FormData(); for (const [k, v] of Object.entries(campos)) f.set(k, v); return f; };
const doBanco = (nome: string) => cenario.chamadas.filter((c) => c.nome === nome);
function texto(v: unknown): string {
  if (Array.isArray(v)) return v.map(texto).join(" ");
  if (typeof v === "string" || typeof v === "number") return String(v);
  if (isValidElement<Record<string, unknown>>(v)) {
    if (typeof v.type === "function") {
      const nome = (v.type as { name?: string }).name ?? "";
      if (nome === "AvisoDaMedicao") return "[aviso da medição]";
      if (nome === "EscolhaDaMedicao") return `[escolha da medição: ${(v.props.decisao as { situacao?: string } | null)?.situacao ?? "nenhuma"}]`;
    }
    return texto(v.props.children);
  }
  return "";
}
const layout = async () => texto(await LayoutDaLoja({ children: null }));

beforeEach(() => {
  vi.stubEnv("LOJA_ONLINE_ORGANIZACAO", ORGANIZACAO);
  vi.stubEnv("NEXT_PUBLIC_APP_URL", "https://loja.exemplo.invalid");
  cenario.respostas = { loja_medicao_consentir: { data: true, error: null }, loja_medicao_registrar: { data: true, error: null } };
  cenario.chamadas = [];
  cenario.cookies = new Map();
});
afterEach(() => { vi.unstubAllEnvs(); });

describe("o aviso da medição (ORA-META-005)", () => {
  it("sem a medição configurada, nem aviso nem escolha no rodapé", async () => {
    expect(await layout()).not.toContain("medição");
  });

  it("configurada: o aviso enquanto não há escolha; depois, só a escolha no rodapé", async () => {
    vi.stubEnv("META_PIXEL_ID", "123456789012345");
    expect(await layout()).toContain("[aviso da medição]");
    expect(await layout()).toContain("[escolha da medição: nenhuma]");
    cenario.cookies.set(COOKIE_DA_MEDICAO, escreverNao());
    expect(await layout()).not.toContain("[aviso da medição]");
    expect(await layout()).toContain("[escolha da medição: nao]");
    // O aviso de outra versão do texto volta a perguntar.
    cenario.cookies.set(COOKIE_DA_MEDICAO, "nao.2025-01-01");
    expect(await layout()).toContain("[aviso da medição]");
  });
});

describe("a decisão do visitante", () => {
  it("o sim só vale gravado no banco: cria o visitante, grava e guarda o cookie", async () => {
    vi.stubEnv("META_PIXEL_ID", "123456789012345");
    await decidirMedicao(formulario({ decisao: "sim" }));
    const [chamada] = doBanco("loja_medicao_consentir");
    expect(chamada?.argumentos).toMatchObject({ p_organizacao: ORGANIZACAO, p_concedido: true, p_versao: VERSAO_DA_MEDICAO });
    expect(cenario.cookies.get(COOKIE_DA_MEDICAO)).toMatch(new RegExp(`^sim\\.${VERSAO_DA_MEDICAO}\\.${chamada?.argumentos.p_visitante as string}\\.\\d{13}\\.\\d+$`));
  });

  it("o banco não gravou: nenhum cookie, nenhum identificador; sem a medição configurada, nem pergunta ao banco", async () => {
    vi.stubEnv("META_PIXEL_ID", "123456789012345");
    cenario.respostas.loja_medicao_consentir = { data: null, error: { code: "OR036" } };
    await decidirMedicao(formulario({ decisao: "sim" }));
    expect(cenario.cookies.size).toBe(0);
    vi.unstubAllEnvs();
    vi.stubEnv("LOJA_ONLINE_ORGANIZACAO", ORGANIZACAO);
    cenario.chamadas = [];
    await decidirMedicao(formulario({ decisao: "sim" }));
    expect(cenario.chamadas).toEqual([]);
  });

  it("o não depois do sim grava a retirada no banco e apaga os cookies da medição; o não sem sim antes só lembra a escolha", async () => {
    vi.stubEnv("META_PIXEL_ID", "123456789012345");
    cenario.cookies.set(COOKIE_DA_MEDICAO, escreverSim(VISITANTE, 1_764_800_000_123, 1));
    cenario.cookies.set("ora_fbclid", "1764800000123.IwAR-x");
    cenario.cookies.set("ora_sessao", "1764800000");
    await decidirMedicao(formulario({ decisao: "nao" }));
    expect(doBanco("loja_medicao_consentir").map((c) => c.argumentos)).toEqual([
      { p_organizacao: ORGANIZACAO, p_visitante: VISITANTE, p_concedido: false, p_versao: VERSAO_DA_MEDICAO },
    ]);
    expect([...cenario.cookies.entries()]).toEqual([[COOKIE_DA_MEDICAO, escreverNao()]]);
    cenario.chamadas = [];
    cenario.cookies = new Map();
    await decidirMedicao(formulario({ decisao: "nao" }));
    expect(cenario.chamadas).toEqual([]);
    expect(cenario.cookies.get(COOKIE_DA_MEDICAO)).toBe(escreverNao());
  });
});

describe("os eventos do site", () => {
  const carrinhoCheio = () => cenario.cookies.set(COOKIE_DO_CARRINHO, escreverCarrinho({ loja: LOJA, itens: [{ produto: PRODUTO, variante: VARIANTE }], chave: CHAVE }));
  const pedido = { codigo: "PED234", situacao: "reservado", expira_em: "2026-12-04T03:00:00Z", total_centavos: 7_900, unidades: 1,
    itens: [{ produto: "Capa", variacao: "Azul", preco_centavos: 7_900 }], loja: { nome: "Loja A", endereco: null, cidade: "Curitiba" } };
  const pedir = () => pedirNoSite({ situacao: "vazio" }, formulario({ revisao: CHAVE, nome: "Cliente do Site", whatsapp: "41987650001", aceite: "sim" }));

  it("sem o sim, nada vai para a medição: nem a visita, nem o carrinho, nem o início da compra", async () => {
    vi.stubEnv("META_PIXEL_ID", "123456789012345");
    vi.stubEnv("GA4_MEASUREMENT_ID", "G-ABC123XYZ");
    for (const cookie of [undefined, escreverNao()]) {
      if (cookie) cenario.cookies.set(COOKIE_DA_MEDICAO, cookie);
      await medirVisita(PRODUTO);
      await expect(adicionarAoCarrinho(formulario({ produto: PRODUTO, variante: VARIANTE, loja: LOJA }))).rejects.toThrow("redirecionou para /loja/carrinho?ok=posto");
      cenario.respostas.loja_pedir = { data: pedido, error: null };
      carrinhoCheio();
      expect(await pedir()).toMatchObject({ situacao: "pronto" });
    }
    expect(doBanco("loja_medicao_registrar")).toEqual([]);
  });

  it("com o sim: a visita, o carrinho e o início da compra vão ao banco com os destinos ligados, o fbp e o navegador, sem valor nem itens", async () => {
    vi.stubEnv("META_PIXEL_ID", "123456789012345");
    vi.stubEnv("GA4_MEASUREMENT_ID", "G-ABC123XYZ");
    cenario.cookies.set(COOKIE_DA_MEDICAO, escreverSim(VISITANTE, 1_764_800_000_123, 42));
    cenario.cookies.set("ora_fbclid", "1764800000999.IwAR-Clique");
    await medirVisita(PRODUTO);
    await expect(adicionarAoCarrinho(formulario({ produto: PRODUTO, variante: VARIANTE, loja: LOJA }))).rejects.toThrow("redirecionou para /loja/carrinho?ok=posto");
    cenario.respostas.loja_pedir = { data: pedido, error: null };
    carrinhoCheio();
    expect(await pedir()).toMatchObject({ situacao: "pronto" });
    const eventos = doBanco("loja_medicao_registrar").map((c) => c.argumentos);
    expect(eventos.map((e) => [e.p_organizacao, e.p_visitante])).toEqual(Array(3).fill([ORGANIZACAO, VISITANTE]));
    const [visita, carrinho, inicio] = eventos.map((e) => e.p_evento as Record<string, unknown>);
    const comum = { destinos: ["meta", "google"], fbp: "fb.1.1764800000123.42", fbc: "fb.1.1764800000999.IwAR-Clique", ip: "203.0.113.7", navegador: "Mozilla/5.0 (teste)" };
    expect(visita).toMatchObject({ ...comum, tipo: "visita_produto", url: `https://loja.exemplo.invalid/loja/${PRODUTO}`, produto: PRODUTO });
    expect(carrinho).toMatchObject({ ...comum, tipo: "carrinho", produto: PRODUTO, variante: VARIANTE, loja: LOJA });
    expect(inicio).toMatchObject({ ...comum, tipo: "inicio_compra", url: "https://loja.exemplo.invalid/loja/carrinho", pedido_chave: `pedido:${CHAVE}` });
    for (const e of [visita, carrinho, inicio]) {
      expect(e?.id).toMatch(/^[0-9a-f-]{36}$/);
      expect(e).not.toHaveProperty("valor_centavos");
      expect(e).not.toHaveProperty("itens");
    }
    expect(new Set([visita?.id, carrinho?.id, inicio?.id]).size).toBe(3);
  });

  it("a medição fora do ar não atrapalha o carrinho nem o pedido", async () => {
    vi.stubEnv("META_PIXEL_ID", "123456789012345");
    cenario.cookies.set(COOKIE_DA_MEDICAO, escreverSim(VISITANTE, 1_764_800_000_123, 42));
    cenario.respostas.loja_medicao_registrar = { data: null, error: { code: "57014" } };
    await expect(adicionarAoCarrinho(formulario({ produto: PRODUTO, variante: VARIANTE, loja: LOJA }))).rejects.toThrow("redirecionou para /loja/carrinho?ok=posto");
    cenario.respostas.loja_pedir = { data: pedido, error: null };
    carrinhoCheio();
    expect(await pedir()).toMatchObject({ situacao: "pronto" });
  });
});
