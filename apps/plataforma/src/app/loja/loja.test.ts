// A vitrine da loja online (lote ONLINE-a: ORA-ONLINE-001; ADR-009), com o Supabase SIMULADO (dados fictícios, sem rede).
// Quem decide o que aparece é o banco: packages/banco/src/loja-online-vitrine.test.ts.
import { createElement, isValidElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const ORGANIZACAO = "00000000-0000-4000-8000-000000000001";
const PRODUTO = "00000000-0000-4000-8000-0000000000a1";
const cenario = vi.hoisted(() => ({
  respostas: {} as Record<string, { data: unknown; error: null | { code: string } }>,
  chamadas: [] as { nome: string; argumentos: Record<string, unknown> }[],
  assinadas: [] as string[][],
}));
vi.mock("next/navigation", () => ({ notFound: () => { throw new Error("não encontrada"); } }));
vi.mock("next/font/google", () => ({ Archivo: () => ({ variable: "fonte-vitrine" }) }));
vi.mock("../../lib/supabase/servidor", () => ({
  clienteSupabaseServidor: async () => ({
    rpc: async (nome: string, argumentos: Record<string, unknown>) => { cenario.chamadas.push({ nome, argumentos }); return cenario.respostas[nome] ?? { data: null, error: { code: "PGRST202" } }; },
    storage: { from: () => ({ createSignedUrls: async (caminhos: string[]) => {
      cenario.assinadas.push(caminhos);
      return { data: caminhos.map((path) => ({ path, signedUrl: `https://fotos.invalid/${path}?token=t`, error: null })), error: null };
    } }) },
  }),
}));

import { atalhosDeAparelhos, buscaDaVitrine, linksDasFotos, organizacaoDaLoja } from "../../lib/loja/vitrine";
import ProdutoDaLoja from "./[produto]/page";
import Analise from "./[produto]/analise/page";
import { ConsultaDaLocacao } from "./[produto]/analise/ConsultaDaLocacao";
import { entradaEmCentavos, entradaSugerida } from "../../lib/loja/analise-locacao";
import Loja from "./page";
import MeuPedido from "./pedido/page";

// Os dois componentes de desenho da loja não usam estado: o teste os abre para ler o que desenham.
const abrir = (x: ReactElement<Record<string, unknown>>) =>
  typeof x.type === "function" && ["VitrineDaLoja", "DetalheDaLoja"].includes(x.type.name) ? (x.type as (p: Record<string, unknown>) => unknown)(x.props) : null;
function texto(v: unknown): string {
  const pedacos: string[] = [];
  const andar = (x: unknown): void => {
    if (Array.isArray(x)) x.forEach(andar);
    else if (typeof x === "string" || typeof x === "number") pedacos.push(String(x));
    else if (isValidElement<Record<string, unknown>>(x)) {
      const desenho = abrir(x);
      andar(desenho ?? (typeof x.type === "string" ? x.props.children : [x.props.titulo, x.props.children]));
    }
  };
  andar(v);
  return pedacos.join(" ").replace(/\s+/g, " ");
}
function elementos(v: unknown, criterio: (p: Record<string, unknown>) => boolean, achados: Record<string, unknown>[] = []): Record<string, unknown>[] {
  if (Array.isArray(v)) for (const x of v) elementos(x, criterio, achados);
  else if (isValidElement<Record<string, unknown>>(v)) {
    if (criterio(v.props)) achados.push(v.props);
    const desenho = abrir(v);
    if (desenho) elementos(desenho, criterio, achados);
    for (const filho of Object.values(v.props)) elementos(filho, criterio, achados);
  }
  return achados;
}
const vitrine = async (parametros: Record<string, string> = {}) => (await Loja({ searchParams: Promise.resolve(parametros) })) as ReactElement;
/** Os h1 da página desenhada (aceite de 07/12, axe page-has-heading-one: a loja fora do ar também tem o dela). */
const titulosH1 = (arvore: ReactElement) => [...renderToStaticMarkup(arvore).matchAll(/<h1\b[^>]*>(.*?)<\/h1>/g)].map((m) => m[1]);
const produto = async (id = PRODUTO, query: { variante?: string | string[]; loja?: string } = {}) =>
  (await ProdutoDaLoja({ params: Promise.resolve({ produto: id }), searchParams: Promise.resolve(query) })) as ReactElement;

const VITRINE = {
  categorias: [{ id: "00000000-0000-4000-8000-0000000000c1", nome: "Acessórios" }, { id: "00000000-0000-4000-8000-0000000000c2", nome: "Celulares" }],
  produtos: [
    { id: "00000000-0000-4000-8000-0000000000a2", nome: "Capa de proteção", marca: null, categoria: "Acessórios", preco_a_partir_centavos: 7_900, disponivel: true, foto: null },
    { id: PRODUTO, nome: "Galaxy A15", marca: "Samsung", categoria: "Celulares", preco_a_partir_centavos: 139_900, disponivel: false, foto: "org/a1/produto/f1.webp" },
  ],
};
const DETALHE = {
  id: PRODUTO, nome: "Galaxy A15", modelo: "SM-A155", descricao: "Tela de 6,5 polegadas.", marca: "Samsung", categoria: "Celulares",
  fotos: [{ caminho: "org/a1/produto/f1.webp", variante: null, largura: 800, altura: 800 }, { caminho: "org/a1/v1/f2.webp", variante: "v1", largura: 800, altura: 800 }],
  variantes: [{ id: "v1", nome: "Galaxy A15 128 GB Azul", cor: "Azul", capacidade: "128 GB", lojas: [
    { id: "l1", nome: "Loja B", cidade: "Curitiba", endereco: "Rua B, 2", preco_centavos: 139_900, disponibilidade: "ultimas_unidades" },
    { id: "l2", nome: "Loja C", cidade: "Curitiba", endereco: null, preco_centavos: 149_900, disponibilidade: "sem_estoque" },
  ] }],
};

beforeEach(() => {
  vi.stubEnv("LOJA_ONLINE_ORGANIZACAO", ORGANIZACAO);
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  cenario.respostas = { loja_vitrine: { data: VITRINE, error: null }, loja_produto: { data: DETALHE, error: null } };
  cenario.chamadas = [];
  cenario.assinadas = [];
});
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });

describe("a configuração e as regras da vitrine (ONLINE-a)", () => {
  it("a organização vem da configuração (só um uuid); a busca é aparada; os links das fotos só para o que o armazenamento assinou", async () => {
    expect(organizacaoDaLoja({ LOJA_ONLINE_ORGANIZACAO: ` ${ORGANIZACAO.toUpperCase()} ` })).toBe(ORGANIZACAO);
    for (const ruim of ["", "abc", "00000000-0000-0000-0000-000000000000", undefined]) expect(organizacaoDaLoja({ LOJA_ONLINE_ORGANIZACAO: ruim }), String(ruim)).toBeNull();
    expect([buscaDaVitrine("  Galaxy   A15 "), buscaDaVitrine("   "), buscaDaVitrine(3), buscaDaVitrine("x".repeat(80))?.length]).toEqual(["Galaxy A15", null, null, 60]);
    const cliente = { storage: { from: () => ({ createSignedUrls: async (c: string[]) => ({ data: [{ path: c[0] ?? null, signedUrl: "https://ok.invalid/1", error: null }, { path: c[1] ?? null, signedUrl: null, error: "Object not found" }], error: null }) }) } };
    expect([...(await linksDasFotos(cliente, ["a.webp", "b.webp", null, "a.webp"])).entries()]).toEqual([["a.webp", "https://ok.invalid/1"]]);
    expect((await linksDasFotos(cliente, [null])).size).toBe(0);
  });
});

describe("a página da vitrine (ONLINE-a)", () => {
  it("mostra os produtos com a foto assinada, sem preço nem \"Sem estoque\" (ONLINE-k: \"Disponível\" só onde há estoque); passa a busca e a categoria ao banco", async () => {
    const arvore = await vitrine({ busca: "  galaxy ", categoria: "00000000-0000-4000-8000-0000000000c2" });
    const t = texto(arvore);
    for (const trecho of ["Resultados para \"galaxy\"", "Capa de proteção", "Galaxy A15", "Samsung · Celulares", "Acessórios", "Ver detalhes"]) {
      expect(t, trecho).toContain(trecho);
    }
    expect(t.match(/Disponível/g)).toHaveLength(1);
    expect(t).not.toContain("R$");
    expect(t).not.toContain("Sem estoque");
    expect(cenario.chamadas).toEqual([{ nome: "loja_vitrine", argumentos: { p_organizacao: ORGANIZACAO, p_busca: "galaxy", p_categoria: "00000000-0000-4000-8000-0000000000c2", p_pagina: 1 } }]);
    expect(cenario.assinadas).toEqual([["org/a1/produto/f1.webp"]]);
    expect(elementos(arvore, (p) => typeof p.src === "string").map((p) => p.src)).toEqual(["https://fotos.invalid/org/a1/produto/f1.webp?token=t"]);
    expect(elementos(arvore, (p) => p.href === `/loja/${PRODUTO}`)).toHaveLength(1);
  });

  it("atalhos usam a dimensão completa mesmo sem celular na primeira página e sem prometer estoque", async () => {
    const c = VITRINE.categorias[1]!;
    cenario.respostas.loja_vitrine = { data: { ...VITRINE, produtos: Array.from({length:60},(_,n)=>({...VITRINE.produtos[0],id:String(n)})), total:61, paginas:2 }, error:null };
    const html = renderToStaticMarkup(await vitrine());
    const href = `/loja?categoria=${c.id}`;
    expect(html).toContain(`href="${href}"`);
    expect(html).toContain(`href="${href}&amp;busca=iPhone"`);
    expect(html).toContain("Ver categoria Celulares");
    expect(html).toContain("Buscar por iPhone no catálogo");
    expect(cenario.chamadas).toHaveLength(1);
    const vazio = {...VITRINE, produtos:[]};
    expect(atalhosDeAparelhos(vazio).celular.href).toBe(href);
    expect(atalhosDeAparelhos(VITRINE).celular.href).toBe(href); // produto sem estoque não prova disponibilidade
    const filtrado = renderToStaticMarkup(await vitrine({ categoria:c.id, busca:"iPhone" }));
    expect(filtrado).not.toContain("Buscar por iPhone no catálogo");
    expect(cenario.chamadas.at(-1)?.argumentos).toMatchObject({p_categoria:c.id,p_busca:"iPhone"});
  });

  it.each([{categorias:[]},{categorias:[{id:"invalido",nome:"Celulares"}]}])("categoria ausente ou inválida mantém convite neutro ao catálogo", async ({categorias}) => {
    cenario.respostas.loja_vitrine = { data: { ...VITRINE, categorias }, error:null };
    const html = renderToStaticMarkup(await vitrine());
    expect(html).toContain("Explorar catálogo da loja");
    expect(html).not.toContain("Ver categoria Celulares");
    expect(html).not.toContain("Buscar por iPhone no catálogo");
    expect(atalhosDeAparelhos({categorias,produtos:VITRINE.produtos})).toEqual({
      iphone:{href:"#catalogo",texto:"Explorar catálogo da loja"},celular:{href:"#catalogo",texto:"Explorar catálogo da loja"},
    });
  });

  it("categoria que não é uuid é ignorada; sem configuração, desligada; vazia, \"em breve\"; com busca sem resultado, \"nada encontrado\"; falha, fora do ar", async () => {
    await vitrine({ categoria: "'; drop table x" });
    expect(cenario.chamadas[0]?.argumentos).toEqual({ p_organizacao: ORGANIZACAO, p_busca: undefined, p_categoria: undefined, p_pagina: 1 });
    vi.stubEnv("LOJA_ONLINE_ORGANIZACAO", "");
    cenario.chamadas = [];
    expect(texto(await vitrine())).toContain("A loja online ainda não está no ar");
    expect(titulosH1(await vitrine())).toEqual(["A loja online ainda não está no ar"]);
    expect(cenario.chamadas).toEqual([]);
    vi.stubEnv("LOJA_ONLINE_ORGANIZACAO", ORGANIZACAO);
    cenario.respostas.loja_vitrine = { data: { categorias: [], produtos: [] }, error: null };
    expect(texto(await vitrine())).toContain("Em breve");
    expect(texto(await vitrine({ busca: "iphone" }))).toContain("Nenhum produto com \"iphone\"");
    cenario.respostas.loja_vitrine = { data: null, error: { code: "PGRST202" } };
    expect(texto(await vitrine())).toContain("A loja online está fora do ar agora");
    expect(titulosH1(await vitrine())).toEqual(["A loja online está fora do ar agora"]);
  });
});

describe("o catálogo no desenho da V6 (ONLINE-k)", () => {
  it("\"Explore o catálogo\", a busca, as categorias com a escolhida marcada e o aviso de que o preço e o estoque ficam no produto; a busca e a categoria dão o título", async () => {
    const principal = texto(await vitrine());
    for (const trecho of ["VITRINE DA ORA", "Explore o catálogo.", "Buscar produto", "2 produtos", "Abrir carrinho", "O preço e o estoque de cada loja aparecem na página do produto."]) {
      expect(principal, trecho).toContain(trecho);
    }
    // As vantagens e os atalhos da cara de loja (ONLINE-g) saíram: "como comprar" segue no rodapé.
    expect(principal).not.toContain("Reserva por 24 horas");
    const arvore = await vitrine();
    expect(elementos(arvore, (p) => p["aria-label"] === "Atalhos das categorias")).toHaveLength(0);
    // As categorias: "Tudo" e cada uma, com a escolhida marcada.
    expect(elementos(arvore, (p) => p["aria-current"] === "page" && p.href === "/loja")).toHaveLength(1);
    const daCategoria = await vitrine({ categoria: "00000000-0000-4000-8000-0000000000c2" });
    expect(texto(daCategoria)).toContain("Celulares");
    expect(elementos(daCategoria, (p) => p["aria-current"] === "page" && p.href === "/loja?categoria=00000000-0000-4000-8000-0000000000c2")).toHaveLength(1);
    expect(elementos(daCategoria, (p) => p.name === "categoria" && p.type === "hidden").map((p) => p.value)).toEqual(["00000000-0000-4000-8000-0000000000c2"]);
    expect(texto(await vitrine({ busca: "capa" }))).toContain("Resultados para \"capa\"");
  });
});

describe("a vitrine de 60 em 60 (ONLINE-f)", () => {
  it("passa a página ao banco; mostra quantos são e o caminho para as outras páginas, guardando a busca e a categoria", async () => {
    cenario.respostas.loja_vitrine = { data: { ...VITRINE, total: 130, pagina: 2, paginas: 3 }, error: null };
    const arvore = await vitrine({ busca: "capa", categoria: "00000000-0000-4000-8000-0000000000c1", pagina: "2" });
    expect(cenario.chamadas[0]?.argumentos).toMatchObject({ p_busca: "capa", p_pagina: 2 });
    const t = texto(arvore);
    for (const trecho of ["Mostrando 61–62 de 130 produtos", "Página 2 de 3", "Anteriores", "Próximos"]) expect(t, trecho).toContain(trecho);
    const paginas = elementos(arvore, (p) => p.rel === "prev" || p.rel === "next").map((p) => [p.rel, p.href]);
    expect(paginas).toEqual([
      ["prev", "/loja?busca=capa&categoria=00000000-0000-4000-8000-0000000000c1"],
      ["next", "/loja?busca=capa&categoria=00000000-0000-4000-8000-0000000000c1&pagina=3"],
    ]);
    // As categorias e a busca recomeçam da primeira página.
    expect(elementos(arvore, (p) => p.href === "/loja?busca=capa&categoria=00000000-0000-4000-8000-0000000000c2")).toHaveLength(1);
  });

  it("página estranha vale a primeira; na última, sem \"Próximos\"; uma página só (ou o banco de antes, sem as chaves), sem o caminho", async () => {
    for (const pagina of ["abc", "0", "-1", "99999", "1.5"]) {
      cenario.chamadas = [];
      await vitrine({ pagina });
      expect(cenario.chamadas[0]?.argumentos.p_pagina, pagina).toBe(1);
    }
    cenario.respostas.loja_vitrine = { data: { ...VITRINE, total: 130, pagina: 3, paginas: 3 }, error: null };
    const ultima = await vitrine({ pagina: "3" });
    expect(elementos(ultima, (p) => p.rel === "prev" || p.rel === "next").map((p) => [p.rel, p.href])).toEqual([["prev", "/loja?pagina=2"]]);
    cenario.respostas.loja_vitrine = { data: VITRINE, error: null };
    const t = texto(await vitrine());
    expect(t).toContain("2 produtos");
    expect(t).not.toContain("Página");
  });
});

describe("a página do produto (ONLINE-a)", () => {
  it("abre somente a oferta anunciada, assina as fotos corretas e mantém as demais opções acessíveis", async () => {
    const variante = "00000000-0000-4000-8000-000000000031";
    const loja = "00000000-0000-4000-8000-000000000021";
    const cor = { ...DETALHE.variantes[0]!, id: variante, nome: "Galaxy vermelho", foto_geral_compativel: true,
      lojas: [{ ...DETALHE.variantes[0]!.lojas[0]!, id: loja, elegivel_feed: true }] };
    const dados = { ...DETALHE, variantes: [...DETALHE.variantes, cor],
      fotos: [...DETALHE.fotos, { ...DETALHE.fotos[1]!, variante, caminho: "vermelho.webp" }] };
    cenario.respostas.loja_produto = { data: dados, error: null };
    const tela = await produto(PRODUTO, { variante, loja });
    expect(cenario.assinadas).toEqual([["vermelho.webp", "org/a1/produto/f1.webp"]]);
    expect(texto(tela)).toContain("Galaxy vermelho");
    expect(texto(tela)).not.toContain("128 GB Azul");
    expect(elementos(tela, p => p.name === "variante").map(p => p.value)).toEqual([variante]);
    expect(elementos(tela, p => p.name === "loja").map(p => p.value)).toEqual([loja]);
    expect(texto(tela)).toContain("Ver todas as variantes e lojas");
    cor.foto_geral_compativel = false;
    cenario.assinadas = [];
    await produto(PRODUTO, { variante, loja });
    expect(cenario.assinadas).toEqual([["vermelho.webp"]]);
    cor.lojas[0]!.elegivel_feed = false;
    const indisponivel = await produto(PRODUTO, { variante, loja });
    expect(texto(indisponivel)).toContain("Esta oferta está indisponível");
    expect(elementos(indisponivel, p => p.name === "variante")).toHaveLength(0);
    const legada = { ...cor, lojas: [{ ...DETALHE.variantes[0]!.lojas[0]!, id: loja }] };
    cenario.respostas.loja_produto = { data: { ...dados, variantes: [legada] }, error: null };
    const anterior = await produto(PRODUTO, { variante, loja });
    expect(texto(anterior)).toContain("Últimas unidades");
    expect(texto(anterior)).toContain("Confira a seleção do anúncio");
    expect(elementos(anterior, p => p.href === `/loja/${PRODUTO}?variante=${variante}`)).toHaveLength(1);
    expect(elementos(anterior, p => p.name === "variante")).toHaveLength(0);
    for (const query of [{ variante: PRODUTO }, { variante, loja: PRODUTO }, { loja }, { variante: [variante, variante] }]) {
      await expect(produto(PRODUTO, query)).rejects.toThrow("não encontrada");
    }
  });
  it("mostra as fotos, a descrição e cada loja com o preço do balcão e o estoque; fora do site, não encontrada", async () => {
    const arvore = await produto();
    const t = texto(arvore);
    for (const trecho of ["Galaxy A15", "Samsung · Celulares", "Modelo SM-A155", "Tela de 6,5 polegadas.", "Galaxy A15 128 GB Azul", "Azul · 128 GB", "Loja B", "Rua B, 2 · Curitiba", "Últimas unidades", "R$ 1.399,00", "Loja C", "Sem estoque agora", "R$ 1.499,00", "Como comprar"]) {
      expect(t, trecho).toContain(trecho);
    }
    expect(elementos(arvore, (p) => typeof p.src === "string").map((p) => p.src)).toEqual(["https://fotos.invalid/org/a1/produto/f1.webp?token=t", "https://fotos.invalid/org/a1/v1/f2.webp?token=t"]);
    // Fora do site, o banco devolve vazio, SEM erro (ONLINE-c): "não encontrada". O P0002 de antes dá no mesmo.
    cenario.respostas.loja_produto = { data: null, error: null };
    await expect(produto()).rejects.toThrow("não encontrada");
    cenario.respostas.loja_produto = { data: null, error: { code: "P0002" } };
    await expect(produto()).rejects.toThrow("não encontrada");
    await expect(produto("não-é-uuid")).rejects.toThrow("não encontrada");
    cenario.respostas.loja_produto = { data: null, error: { code: "57014" } };
    expect(texto(await produto())).toContain("A loja online está fora do ar agora");
    expect(titulosH1(await produto())).toEqual(["A loja online está fora do ar agora"]);
    vi.stubEnv("LOJA_ONLINE_ORGANIZACAO", "");
    expect(titulosH1(await produto())).toEqual(["A loja online ainda não está no ar"]);
  });

  it("o acompanhamento do pedido tem um h1 nos dois estados: a loja fora do ar e \"Meu pedido\" (aceite de 08/12)", async () => {
    const pedido = async () => (await MeuPedido({ searchParams: Promise.resolve({}) })) as ReactElement;
    expect(titulosH1(await pedido())).toEqual(["Meu pedido"]);
    vi.stubEnv("LOJA_ONLINE_ORGANIZACAO", "");
    expect(titulosH1(await pedido())).toEqual(["A loja online ainda não está no ar"]);
  });

  it("ONLINE-e: um caminho só para comprar, o carrinho, só nas lojas com estoque, sem o link de reservar um item; sem foto, um espaço baixo", async () => {
    const arvore = await produto();
    const t = texto(arvore);
    expect(t).toContain("Escolha a loja e toque em \"Pôr no carrinho\". No carrinho, você reserva tudo de uma vez por 24 horas (até 3 unidades da mesma loja) e paga e retira na loja.");
    expect(t).not.toMatch(/Reservar/);
    expect(elementos(arvore, (p) => typeof p.href === "string" && p.href.includes("/reservar"))).toEqual([]);
    // O botão do carrinho: na Loja B (últimas unidades), não na Loja C (sem estoque).
    expect(elementos(arvore, (p) => typeof p.action === "function")).toHaveLength(1);
    expect(elementos(arvore, (p) => p.name === "loja").map((p) => p.value)).toEqual(["l1"]);
    expect(t).toContain("Pôr no carrinho");
    expect(t).not.toContain("Sem foto por enquanto");
    cenario.respostas.loja_produto = { data: { ...DETALHE, fotos: [] }, error: null };
    const semFoto = await produto();
    expect(texto(semFoto)).toContain("Sem foto por enquanto");
    expect(elementos(semFoto, (p) => typeof p.src === "string")).toEqual([]);
  });
});

describe("a vitrine V6 na loja (ONLINE-001)", () => {
  it("a vitrine principal abre com os blocos da V6 e, embaixo, o catálogo real com o título em h2; busca, categoria e página 2 vão direto ao catálogo", async () => {
    const daV6 = (p: Record<string, unknown>) => typeof p.className === "string" && p.className.split(" ").includes("ora-loja");
    const principal = await vitrine();
    expect(elementos(principal, daV6)).toHaveLength(1);
    expect(elementos(principal, (p) => p.id === "catalogo")).toHaveLength(1);
    expect(elementos(principal, (p) => p.nivelDoTitulo === 2)).toHaveLength(1);
    expect(texto(principal)).toContain("Explore o catálogo.");
    const diretos: Record<string, string>[] = [{ busca: "capa" }, { categoria: "00000000-0000-4000-8000-0000000000c2" }, { pagina: "2" }];
    for (const direto of diretos) {
      const arvore = await vitrine(direto);
      expect(elementos(arvore, daV6), JSON.stringify(direto)).toHaveLength(0);
      expect(elementos(arvore, (p) => p.nivelDoTitulo === 2), JSON.stringify(direto)).toHaveLength(0);
      // ONLINE-k: o catálogo direto também vem no desenho da V6.
      expect(elementos(arvore, (p) => p.className === "ora-site ora-brand"), JSON.stringify(direto)).toHaveLength(1);
    }
  });
});

describe("consulta comercial por aparelho real", () => {
  const V = "00000000-0000-4000-8000-0000000000b1", L = "00000000-0000-4000-8000-0000000000b2";
  const oferta = (nome = "Galaxy A15", plano = true, preco = 139900, tipo = "aparelho") => ({
    ...DETALHE, nome, tipo, variantes: [{ ...DETALHE.variantes[0]!, id: V, nome: nome + " 128 GB", plano_locacao_ativo: plano,
      lojas: [{ ...DETALHE.variantes[0]!.lojas[0]!, id: L, preco_centavos: preco }] }]
  });
  const abrirAnalise = (variante: string | string[] = V, loja: string | string[] = L) =>
    Analise({ params: Promise.resolve({ produto: PRODUTO }), searchParams: Promise.resolve({ variante, loja }) });
  it("CTA abaixo do aparelho, não do acessório; mantém o carrinho e oferta exata", async () => {
    cenario.respostas.loja_vitrine = { error: null, data: { ...VITRINE, produtos: VITRINE.produtos.map(p => ({ ...p, tipo: p.id === PRODUTO ? "aparelho" : "acessorio" })) } };
    const arvore = await vitrine({ busca: "Celulares" });
    expect(elementos(arvore, p => typeof p.href === "string" && p.href.endsWith("#analise")).map(p => p.href)).toEqual([`/loja/${PRODUTO}#analise`]);
    cenario.respostas.loja_produto = { error: null, data: oferta() };
    const d = await produto();
    expect(elementos(d, p => typeof p.href === "string" && p.href.includes("/analise?")).map(p => p.href)).toEqual([`/loja/${PRODUTO}/analise?variante=${V}&loja=${L}`]);
    expect(texto(d)).toContain("Pôr no carrinho");
  });
  it("iPhone e Android: lê somente a oferta vigente e não envia dados ou solicitações", async () => {
    for (const nome of ["iPhone fictício", "Galaxy fictício"]) {
      cenario.chamadas = [];
      cenario.respostas.loja_produto = { error: null, data: oferta(nome, true, 149900) };
      const a = await abrirAnalise();
      expect(texto(a)).toContain(nome);
      expect(texto(a)).toContain("Loja B");
      expect(elementos(a, p => p.preco === 149900 && p.entrada === 44970 && p.planoAtivo === true)).toHaveLength(1);
      expect(cenario.chamadas).toEqual([{ nome: "loja_produto", argumentos: { p_organizacao: ORGANIZACAO, p_produto: PRODUTO } }]);
      expect(cenario.assinadas).toEqual([]);
    }
  });
  it("ausente, acessório, variante/loja errada ou parâmetro duplicado: não simula proposta", async () => {
    cenario.respostas.loja_produto = { error: null, data: oferta() };
    await expect(abrirAnalise([V, V])).rejects.toThrow("não encontrada");
    expect(cenario.chamadas).toEqual([]);
    await expect(abrirAnalise(L, L)).rejects.toThrow("não encontrada");
    cenario.respostas.loja_produto = { error: null, data: oferta("Capa", false, 7900, "acessorio") };
    await expect(abrirAnalise()).rejects.toThrow("não encontrada");
    cenario.respostas.loja_produto = { error: null, data: null };
    await expect(abrirAnalise()).rejects.toThrow("não encontrada");
  });
  it("sem plano ativo: consulta comercial sem promessa ou coleta; preço alterado recalcula as sugestões", async () => {
    cenario.respostas.loja_produto = { error: null, data: oferta("iPhone fictício", false, 169900) };
    expect(elementos(await abrirAnalise(), p => p.preco === 169900 && p.entrada === 50970 && p.planoAtivo === false)).toHaveLength(1);
    const html = renderToStaticMarkup(createElement(ConsultaDaLocacao, { preco: 169900, entrada: 50970, planoAtivo: false }));
    expect(html).toContain("Não há plano ativo");
    expect(html).toContain("Não há aprovação, solicitação registrada ou reserva de estoque");
    expect(html).not.toContain("<form");
    expect(html).not.toContain('name="cpf"');
    expect(html).not.toContain('type="file"');
    expect(html).toContain("Abrir atendimento comercial no WhatsApp");
  });
  it("centavos inteiros sem arredondar valor inválido, 30% aproximação explícita e editável", () => {
    expect(entradaSugerida(5)).toBe(2);
    expect(entradaSugerida(149900)).toBe(44970);
    expect(entradaEmCentavos("300,50", 149900)).toBe(30050);
    expect(entradaEmCentavos("0", 149900)).toBe(0);
    for (const x of ["-1", "1,001", "1e2", "1500", "NaN", "9.99"]) expect(entradaEmCentavos(x, 149900)).toBeNull();
    expect(() => entradaSugerida(Number.MAX_SAFE_INTEGER + 1)).toThrow();
  });
});
