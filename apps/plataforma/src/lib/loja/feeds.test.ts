// Os feeds dos produtos (lote INTEG-MG; ORA-ONLINE-001 em parte): o formato do Google Merchant Center (RSS 2.0 com o
// namespace g) e o do catálogo da Meta (CSV), conferidos contra a documentação oficial lida em 03/12/2026 (o cabeçalho de
// feeds.ts), e a senha da autenticação básica. Produtos FICTÍCIOS.
import { describe, expect, it } from "vitest";

import { feedDaMeta, feedDoGoogle, lerItensDoFeed, senhaConfere, senhaDoPedido, type ItemDoFeed } from "./feeds";

const SITE = "https://loja.exemplo.invalid";
const ORG = "00000000-0000-4000-8000-000000000001";
const APARELHO = "00000000-0000-4000-9000-000000000020";
const VARIACAO = "00000000-0000-4000-9000-000000000030";
const CAPA = "00000000-0000-4000-9000-000000000021";
const LOJA = "00000000-0000-4000-8000-000000000020";
const VARIACAO_DA_CAPA = "00000000-0000-4000-9000-000000000031";
const foto = (produto: string, n: number) => ({ caminho: `${ORG}/${produto}/produto/1111111${n}-1111-4111-8111-111111111111.webp`, tipo: "image/webp", largura: 800, altura: 800 });
const DO_BANCO = [
  { id: VARIACAO_DA_CAPA, produto: CAPA, nome: "Capa de proteção", variacao: "Capa de proteção", cor: null, capacidade: null, modelo: null, descricao: null,
    tipo: "acessorio", marca: null, categoria: "Acessórios", gtin: null, preco_centavos: 7_900, fotos: [foto(CAPA, 1)] },
  { id: VARIACAO, produto: APARELHO, nome: "Galaxy A15", variacao: "Galaxy A15 128 GB Azul", cor: "Azul", capacidade: "128 GB", modelo: "SM-A155", descricao: "Tela de 6,5\" & bateria <grande>",
    tipo: "aparelho", marca: "Samsung", categoria: "Celulares", gtin: "4006381333931", preco_centavos: 139_900, loja: LOJA, fotos: [foto(APARELHO, 2), foto(APARELHO, 3)] },
  { id: "00000000-0000-4000-9000-000000000032", produto: APARELHO, nome: "Galaxy A15", variacao: "256 GB", cor: null, capacidade: null, modelo: null, descricao: null,
    tipo: "aparelho", marca: "Samsung", categoria: "Celulares", gtin: null, preco_centavos: 159_900, fotos: [] },
];

describe("o que o banco devolve", () => {
  it("cada item conferido; o que não confere fica de fora (sem custo, SKU ou quantidade)", () => {
    const itens = lerItensDoFeed([...DO_BANCO, { id: "x" }, null, { ...DO_BANCO[0], tipo: "chip" }, { ...DO_BANCO[0], preco_centavos: 0 }]);
    expect(itens.map((i) => i.id)).toEqual([VARIACAO_DA_CAPA, VARIACAO, "00000000-0000-4000-9000-000000000032"]);
    expect(itens[1]).toMatchObject({ precoCentavos: 139_900, gtin: "4006381333931", fotos: [foto(APARELHO, 2).caminho, foto(APARELHO, 3).caminho] });
    expect(lerItensDoFeed([{ ...DO_BANCO[1], fotos: [{ caminho: "../../segredo.png" }], gtin: "12ab" }])[0]).toMatchObject({ fotos: [], gtin: null });
    expect(lerItensDoFeed(null)).toEqual([]);
  });
});

describe("o feed do Google Merchant Center (RSS 2.0)", () => {
  const itens: ItemDoFeed[] = lerItensDoFeed(DO_BANCO);
  const feed = feedDoGoogle(itens, SITE);

  it("o cabeçalho com o namespace g e o canal da loja", () => {
    expect(feed.startsWith('<?xml version="1.0" encoding="UTF-8"?>\n<rss xmlns:g="http://base.google.com/ns/1.0" version="2.0">\n<channel>')).toBe(true);
    expect(feed).toContain(`<link>${SITE}/loja</link>`);
    expect(feed.trimEnd().endsWith("</channel>\n</rss>")).toBe(true);
  });

  it("o aparelho: os atributos com o prefixo g, o preço com ponto em BRL, o GTIN que confere, o grupo das variações e a categoria do celular", () => {
    const item = feed.split("<item>")[2]?.split("</item>")[0] ?? "";
    expect(item.trim().split("\n")).toEqual([
      `<g:id>${VARIACAO}</g:id>`,
      "<g:title>Galaxy A15 128 GB Azul</g:title>",
      "<g:description>Tela de 6,5&quot; &amp; bateria &lt;grande&gt;</g:description>",
      `<g:link>${SITE}/loja/${APARELHO}?variante=${VARIACAO}&amp;loja=${LOJA}</g:link>`,
      `<g:image_link>${SITE}/loja/foto/${foto(APARELHO, 2).caminho}</g:image_link>`,
      `<g:additional_image_link>${SITE}/loja/foto/${foto(APARELHO, 3).caminho}</g:additional_image_link>`,
      "<g:availability>in_stock</g:availability>",
      "<g:price>1399.00 BRL</g:price>",
      "<g:condition>new</g:condition>",
      "<g:brand>Samsung</g:brand>",
      "<g:gtin>4006381333931</g:gtin>",
      `<g:item_group_id>${APARELHO}</g:item_group_id>`,
      "<g:color>Azul</g:color>",
      "<g:google_product_category>267</g:google_product_category>",
      "<g:product_type>Celulares</g:product_type>",
    ]);
  });

  it("o acessório sem marca nem GTIN: o atributo vazio não sai; a descrição vem do que se sabe; a variação sem foto fica de fora", () => {
    const item = feed.split("<item>")[1]?.split("</item>")[0] ?? "";
    expect(item).toContain(`<g:link>${SITE}/loja/${CAPA}?variante=${VARIACAO_DA_CAPA}</g:link>`);
    expect(item).toContain("<g:title>Capa de proteção</g:title>");
    expect(item).toContain("<g:description>Capa de proteção.</g:description>");
    expect(item).toContain("<g:price>79.00 BRL</g:price>");
    for (const ausente of ["<g:brand>", "<g:gtin>", "<g:color>", "<g:google_product_category>", "<g:additional_image_link>", "<g:identifier_exists>"]) expect(item).not.toContain(ausente);
    expect(feed.split("<item>")).toHaveLength(3);
    expect(feed).not.toContain("000000000032");
  });
});

describe("o feed do catálogo da Meta (CSV)", () => {
  const linhas = feedDaMeta(lerItensDoFeed(DO_BANCO), SITE).split("\r\n");

  it("a linha dos cabeçalhos com os campos do catálogo; uma linha por variação com foto; todo campo entre aspas", () => {
    expect(linhas[0]).toBe("id,title,description,availability,condition,price,link,image_link,additional_image_link,brand,gtin,identifier_exists,item_group_id,color,google_product_category,product_type");
    expect(linhas).toHaveLength(4);
    expect(linhas[3]).toBe("");
    expect(linhas[2]).toBe([
      VARIACAO, "Galaxy A15 128 GB Azul", 'Tela de 6,5"" & bateria <grande>', "in stock", "new", "1399.00 BRL", `${SITE}/loja/${APARELHO}?variante=${VARIACAO}&loja=${LOJA}`,
      `${SITE}/loja/foto/${foto(APARELHO, 2).caminho}`, `${SITE}/loja/foto/${foto(APARELHO, 3).caminho}`, "Samsung", "4006381333931", "", APARELHO, "Azul", "267", "Celulares",
    ].map((v) => `"${v}"`).join(","));
  });

  it("sem GTIN e sem marca, identifier_exists no", () => {
    expect(linhas[1]).toContain(`"${VARIACAO_DA_CAPA}","Capa de proteção","Capa de proteção.","in stock","new","79.00 BRL"`);
    expect(linhas[1]).toContain(`"","","no","${CAPA}","","","Acessórios"`);
  });
});

describe("a senha do feed (a autenticação básica do HTTP)", () => {
  const basica = (par: string) => `Basic ${Buffer.from(par, "utf8").toString("base64")}`;
  const SENHA = "senha-de-mentira-com-mais-de-24-letras";

  it("vale a senha; o usuário não importa", () => {
    expect(senhaDoPedido(basica(`feed:${SENHA}`))).toBe(SENHA);
    expect(senhaConfere(senhaDoPedido(basica(`qualquer:${SENHA}`)), SENHA)).toBe(true);
    expect(senhaConfere(senhaDoPedido(basica(`feed:${SENHA}x`)), SENHA)).toBe(false);
  });

  it("sem o cabeçalho, com outro esquema ou sem os dois-pontos: nada confere", () => {
    for (const ruim of [null, "", "Bearer abc", basica("sem-dois-pontos"), "Basic !!!"]) expect(senhaConfere(senhaDoPedido(ruim), SENHA), String(ruim)).toBe(false);
  });
});
