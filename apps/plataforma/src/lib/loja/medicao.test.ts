// A medição dos anúncios na loja online (lote INTEG-MG; ORA-META-005): o cookie da decisão, os destinos ligados, o fbp e o
// fbc da Meta e o evento que vai ao banco (sem valor nem itens: o banco os tira dele mesmo). Valores FICTÍCIOS.
import { describe, expect, it } from "vitest";

import {
  cliqueDoLink, destinosLigados, enderecoDoSite, escreverNao, escreverSim, eventoParaOBanco, fbcDoClique, lerDecisao, lerSessao, VERSAO_DA_MEDICAO,
} from "./medicao";

const VISITANTE = "5e000000-0000-4000-8000-000000000001";
const PRODUTO = "00000000-0000-4000-8000-0000000000a1";
const leitor = (valores: Record<string, string>) => (nome: string) => valores[nome];

describe("a decisão do visitante (o cookie ora_medicao)", () => {
  it("o sim leva o visitante e as partes do fbp; o não, só a escolha; os dois com a versão do aviso", () => {
    const sim = escreverSim(VISITANTE, 1_764_800_000_123, 987_654_321);
    expect(sim).toBe(`sim.${VERSAO_DA_MEDICAO}.${VISITANTE}.1764800000123.987654321`);
    expect(lerDecisao(sim)).toEqual({ situacao: "sim", visitante: VISITANTE, fbp: "fb.1.1764800000123.987654321" });
    expect(lerDecisao(escreverNao())).toEqual({ situacao: "nao" });
  });

  it("sem cookie, cookie estranho ou de outra versão do aviso: nenhuma decisão (o aviso volta)", () => {
    for (const valor of [undefined, "", "sim", "talvez.2026-12-03", `sim.2025-01-01.${VISITANTE}.1764800000123.1`, "nao.2025-01-01",
      `sim.${VERSAO_DA_MEDICAO}.nao-e-uuid.1764800000123.1`, `sim.${VERSAO_DA_MEDICAO}.${VISITANTE}.123.1`]) {
      expect(lerDecisao(valor), String(valor)).toBeNull();
    }
  });
});

describe("o que liga a medição no site", () => {
  it("os destinos são os configurados: o pixel da Meta e o ID da métrica do GA4 (o token e o segredo ficam no worker)", () => {
    expect(destinosLigados(leitor({}))).toEqual([]);
    expect(destinosLigados(leitor({ META_PIXEL_ID: "123456789012345" }))).toEqual(["meta"]);
    expect(destinosLigados(leitor({ META_PIXEL_ID: "123456789012345", GA4_MEASUREMENT_ID: "G-ABC123XYZ" }))).toEqual(["meta", "google"]);
    expect(destinosLigados(leitor({ META_PIXEL_ID: "pixel", GA4_MEASUREMENT_ID: "UA-1-1" }))).toEqual([]);
  });

  it("o endereço do site só em https", () => {
    expect(enderecoDoSite(leitor({ NEXT_PUBLIC_APP_URL: "https://ora5g.com.br/" }))).toBe("https://ora5g.com.br");
    for (const ruim of ["http://127.0.0.1:3000", "", "https://ora5g.com.br/loja", "javascript:alert(1)"]) {
      expect(enderecoDoSite(leitor({ NEXT_PUBLIC_APP_URL: ruim })), ruim).toBeNull();
    }
  });

  it("o clique do anúncio vira o fbc da Meta, sem mudar o fbclid; a sessão é o horário em segundos", () => {
    const clique = cliqueDoLink("IwAR-Clique_Ficticio123", 1_764_800_000_123);
    expect(clique).toBe("1764800000123.IwAR-Clique_Ficticio123");
    expect(fbcDoClique(clique ?? undefined)).toBe("fb.1.1764800000123.IwAR-Clique_Ficticio123");
    expect(cliqueDoLink("com espaço", 1)).toBeNull();
    expect(cliqueDoLink(null, 1)).toBeNull();
    expect(fbcDoClique("lixo")).toBeNull();
    expect(lerSessao("1764800000")).toBe(1_764_800_000);
    expect(lerSessao("0")).toBeNull();
  });
});

describe("o evento que vai ao banco", () => {
  const contexto = { id: "5f000000-0000-4000-8000-000000000001", site: "https://ora5g.com.br", destinos: ["meta" as const, "google" as const], ip: "203.0.113.7",
    navegador: "Mozilla/5.0 (teste)", fbp: "fb.1.1764800000123.1", fbc: null, sessao: 1_764_800_000 };

  it("a visita, o carrinho e o início da compra: o endereço do site configurado, sem valor nem itens", () => {
    expect(eventoParaOBanco({ tipo: "visita_produto", produto: PRODUTO }, contexto)).toEqual({
      id: contexto.id, tipo: "visita_produto", url: `https://ora5g.com.br/loja/${PRODUTO}`, destinos: ["meta", "google"], fbp: contexto.fbp,
      ip: "203.0.113.7", navegador: "Mozilla/5.0 (teste)", sessao: "1764800000", produto: PRODUTO,
    });
    expect(eventoParaOBanco({ tipo: "carrinho", produto: PRODUTO, variante: "v", loja: "l" }, { ...contexto, ip: null, navegador: null, sessao: null, fbc: "fb.1.1.x" }))
      .toEqual({ id: contexto.id, tipo: "carrinho", url: `https://ora5g.com.br/loja/${PRODUTO}`, destinos: ["meta", "google"], fbp: contexto.fbp, fbc: "fb.1.1.x", produto: PRODUTO, variante: "v", loja: "l" });
    const inicio = eventoParaOBanco({ tipo: "inicio_compra", pedidoChave: "pedido:abc" }, contexto);
    expect(inicio).toMatchObject({ tipo: "inicio_compra", url: "https://ora5g.com.br/loja/carrinho", pedido_chave: "pedido:abc" });
    for (const e of [inicio, eventoParaOBanco({ tipo: "visita_produto", produto: PRODUTO }, contexto)]) {
      expect(Object.keys(e)).not.toContain("valor_centavos");
      expect(Object.keys(e)).not.toContain("itens");
    }
  });
});
