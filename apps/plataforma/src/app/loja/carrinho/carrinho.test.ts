// O carrinho e o pedido do site (lote ONLINE-d: ORA-ONLINE-002; ADR-023), com o Supabase SIMULADO (dados fictícios). Quem
// decide é o banco: packages/banco/src/loja-online-pedido.test.ts.
import { isValidElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const ORGANIZACAO = "00000000-0000-4000-8000-000000000001";
const PRODUTO = "00000000-0000-4000-8000-0000000000a1";
const CAPA = "00000000-0000-4000-8000-0000000000b1";
const LOJA = "00000000-0000-4000-8000-0000000000c1";
const OUTRA = "00000000-0000-4000-8000-0000000000c2";
const CHAVE = "00000000-0000-4000-8000-0000000000d1";
const cenario = vi.hoisted(() => ({
  respostas: {} as Record<string, { data: unknown; error: null | { code: string } }>,
  chamadas: [] as { nome: string; argumentos: Record<string, unknown> }[],
  ip: "203.0.113.1",
  cookies: new Map<string, string>(),
}));
vi.mock("next/navigation", () => ({ redirect: (destino: string) => { throw new Error(`redirecionou para ${destino}`); } }));
vi.mock("next/headers", () => ({
  headers: async () => ({ get: (n: string) => (n === "x-forwarded-for" ? cenario.ip : null) }),
  cookies: async () => ({
    get: (n: string) => (cenario.cookies.has(n) ? { name: n, value: cenario.cookies.get(n) } : undefined),
    set: (n: string, v: string) => { cenario.cookies.set(n, v); },
    delete: (alvo: string | { name: string; path?: string }) => {
      // Um cookie gravado em /loja só é removido pela expiração nesse mesmo caminho.
      if (typeof alvo !== "string" && alvo.path === "/loja") cenario.cookies.delete(alvo.name);
    },
  }),
}));
vi.mock("../../../lib/supabase/servidor", () => ({
  clienteSupabaseServidor: async () => ({
    rpc: async (nome: string, argumentos: Record<string, unknown>) => { cenario.chamadas.push({ nome, argumentos }); return cenario.respostas[nome] ?? { data: null, error: { code: "PGRST202" } }; },
  }),
}));

import { COOKIE_DO_CARRINHO, escreverCarrinho, lerCarrinho, lerPedidoDoSite, type PedidoDoSite } from "../../../lib/loja/carrinho";
import { acaoDoPagamento, adicionarAoCarrinho, consultarPedido, pedirNoSite, tirarDoCarrinho } from "./acoes";
import Carrinho from "./page";

const formulario = (campos: Record<string, string>) => { const f = new FormData(); for (const [k, v] of Object.entries(campos)) f.set(k, v); return f; };
const carrinho = () => cenario.cookies.get(COOKIE_DO_CARRINHO);
function texto(v: unknown): string {
  if (Array.isArray(v)) return v.map(texto).join(" ");
  if (typeof v === "string" || typeof v === "number") return String(v);
  if (isValidElement<Record<string, unknown>>(v)) {
    const nome = typeof v.type === "function" ? (v.type as { name?: string }).name ?? "" : "";
    if (nome === "FormularioDoPedido") return v.props.vazio ? texto(v.props.vazio) : v.props.pagamentoPeloSite ? "[formulário do pedido, com o Pix depois]" : "[formulário do pedido]";
    // Só o que aparece na tela: os filhos, e de um componente o título, o subtítulo e a ação (nada de className).
    return typeof v.type === "string" ? texto(v.props.children) : [v.props.titulo, v.props.subtitulo, v.props.acao, v.props.children].map(texto).join(" ");
  }
  return "";
}
const limpar = (v: unknown) => texto(v).replace(/\s+/g, " ");
/** A chave (key) do formulário do pedido na página: a mesma com e sem itens mantém o pedido feito na tela (ONLINE-k). */
function chaveDoFormulario(v: unknown): string | null | undefined {
  if (Array.isArray(v)) return v.map(chaveDoFormulario).find((k) => k !== undefined);
  if (!isValidElement<Record<string, unknown>>(v)) return undefined;
  if (typeof v.type === "function" && (v.type as { name?: string }).name === "FormularioDoPedido") return v.key;
  return chaveDoFormulario(v.props.children);
}
const pagina = (parametros: Record<string, string> = {}) => Carrinho({ searchParams: Promise.resolve(parametros) });
const tela = async (parametros: Record<string, string> = {}) => limpar(await pagina(parametros));
/** Os h1 da página desenhada (aceite de 07/12, axe page-has-heading-one: um só, vazio, com itens e com a loja fora do ar). */
const titulosH1 = async () => [...renderToStaticMarkup(await pagina()).matchAll(/<h1\b[^>]*>(.*?)<\/h1>/g)].map((m) => m[1]);
const PEDIDO = {
  convites_verificados: true, codigo: "PED234", situacao: "reservado", expira_em: "2026-11-19T03:00:00Z", total_centavos: 15_800, unidades: 2,
  itens: [{ produto: "Capa", variacao: "Azul", preco_centavos: 7_900 }, { produto: "Capa", variacao: "Azul", preco_centavos: 7_900 }],
  loja: { nome: "Santa Cândida", endereco: null, cidade: "Curitiba" },
};

// TEST-NET-1 (RFC 5737): endereço distinto em cada caso; os limitadores mantêm estado no módulo.
// O contador não reinicia durante a suíte e nunca recicla um endereço, nem se novos casos forem acrescentados.
let enderecoDoTeste = 0;
beforeEach(() => {
  vi.stubEnv("LOJA_ONLINE_ORGANIZACAO", ORGANIZACAO);
  cenario.respostas = {};
  cenario.chamadas = [];
  cenario.cookies = new Map();
  if (++enderecoDoTeste > 254) throw new Error("Faixa dos endereços de teste esgotada");
  cenario.ip = `192.0.2.${enderecoDoTeste}`;
});
afterEach(() => { vi.unstubAllEnvs(); });

describe("o carrinho (ações)", () => {
  it("põe e tira no cookie; a loja é uma só (a troca recomeça o carrinho); identificador estranho é recusado", async () => {
    await expect(adicionarAoCarrinho(formulario({ produto: PRODUTO, variante: CAPA, loja: LOJA }))).rejects.toThrow("redirecionou para /loja/carrinho?ok=posto");
    await expect(adicionarAoCarrinho(formulario({ produto: PRODUTO, variante: CAPA, loja: LOJA }))).rejects.toThrow("ok=posto");
    const doisItens = lerCarrinho(carrinho());
    expect(doisItens).toMatchObject({ loja: LOJA, itens: [{ produto: PRODUTO, variante: CAPA }, { produto: PRODUTO, variante: CAPA }] });
    // Cada gravação sorteia a chave do pedido de novo (achado 4, 27/12).
    expect(doisItens.chave).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    await expect(adicionarAoCarrinho(formulario({ produto: PRODUTO, variante: CAPA, loja: OUTRA }))).rejects.toThrow(`erro=outra_loja&produto=${PRODUTO}`);
    await expect(adicionarAoCarrinho(formulario({ produto: PRODUTO, variante: CAPA, loja: OUTRA, trocar: "sim" }))).rejects.toThrow("ok=posto");
    const trocado = lerCarrinho(carrinho());
    expect(trocado).toMatchObject({ loja: OUTRA, itens: [{ produto: PRODUTO, variante: CAPA }] });
    expect(trocado.chave).not.toBe(doisItens.chave);
    await expect(tirarDoCarrinho(formulario({ indice: "0", revisao: trocado.chave ?? "" }))).rejects.toThrow("ok=tirado");
    expect(carrinho()).toBeUndefined();
    await expect(adicionarAoCarrinho(formulario({ produto: "1 or 1=1", variante: CAPA, loja: LOJA }))).rejects.toThrow("erro=item");
  });

  it("a remoção sem posição válida preserva o carrinho e informa a recusa", async () => {
    const original = escreverCarrinho({ loja: LOJA, itens: [{ produto: PRODUTO, variante: CAPA }] });
    cenario.cookies.set(COOKIE_DO_CARRINHO, original);
    const posicoes = [{}, { indice: "" }, { indice: "1" }, { indice: "0.5" }, { indice: "x" }];
    for (const posicao of posicoes) {
      const dados = new FormData();
      if (posicao.indice !== undefined) dados.set("indice", posicao.indice);
      await expect(tirarDoCarrinho(dados)).rejects.toThrow("erro=tirar");
      expect(carrinho()).toBe(original);
    }
  });

  it("o indice de outra aba ou de um segundo clique não tira um item diferente", async () => {
    const fone = "00000000-0000-4000-8000-0000000000b2";
    const itens = [{ produto: PRODUTO, variante: CAPA }, { produto: PRODUTO, variante: fone }];
    cenario.cookies.set(COOKIE_DO_CARRINHO, escreverCarrinho({ loja: LOJA, itens, chave: CHAVE }));
    const antigo = formulario({ indice: "0", revisao: CHAVE });
    await expect(tirarDoCarrinho(antigo)).rejects.toThrow("ok=tirado");
    const atualizado = carrinho();
    const lido = lerCarrinho(atualizado);
    expect(lido.itens).toEqual([itens[1]]);
    expect(lido.chave).not.toBe(CHAVE);
    for (const stale of [antigo, formulario({ indice: "0" })]) {
      await expect(tirarDoCarrinho(stale)).rejects.toThrow("erro=revisao");
      expect(carrinho()).toBe(atualizado);
    }
    await expect(tirarDoCarrinho(formulario({ indice: "0", revisao: lido.chave ?? "" }))).rejects.toThrow("ok=tirado");
    expect(carrinho()).toBeUndefined();
    expect(cenario.chamadas).toEqual([]);
  });

  it("o carrinho antigo ganha uma revisão sem remover o item e precisa de outro clique", async () => {
    const itens = [{ produto: PRODUTO, variante: CAPA }];
    cenario.cookies.set(COOKIE_DO_CARRINHO, escreverCarrinho({ loja: LOJA, itens }));
    await expect(tirarDoCarrinho(formulario({ indice: "0" }))).rejects.toThrow("erro=revisao");
    const atual = lerCarrinho(carrinho());
    expect(atual).toMatchObject({ loja: LOJA, itens });
    expect(atual.chave).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    const atualizado = carrinho();
    await expect(tirarDoCarrinho(formulario({ indice: "0" }))).rejects.toThrow("erro=revisao");
    expect(carrinho()).toBe(atualizado);
    await expect(tirarDoCarrinho(formulario({ indice: "0", revisao: atual.chave ?? "" }))).rejects.toThrow("ok=tirado");
    expect(carrinho()).toBeUndefined();
    expect(cenario.chamadas).toEqual([]);
  });

  it("o pedido: o carrinho inteiro vai ao banco de uma vez e o carrinho esvazia; o erro do banco volta com o que foi digitado", async () => {
    cenario.cookies.set(COOKIE_DO_CARRINHO, escreverCarrinho({ loja: LOJA, itens: [{ produto: PRODUTO, variante: CAPA }, { produto: PRODUTO, variante: CAPA }], chave: CHAVE }));
    // A chave do pedido é a do carrinho; o formulário traz a mesma versão (revisao, J09).
    const dados = { nome: "Cliente do Site", whatsapp: "(41) 98765-0001", aceite: "sim", revisao: CHAVE };
    cenario.respostas.loja_pedir = { data: null, error: { code: "OR001" } };
    expect(await pedirNoSite({ situacao: "vazio" }, formulario(dados))).toEqual({ situacao: "erro", erro: "sem_estoque", digitado: { nome: "Cliente do Site", whatsapp: "(41) 98765-0001", aceite: true } });
    expect(carrinho()).toBeDefined();
    cenario.respostas.loja_pedir = { data: PEDIDO, error: null };
    expect(await pedirNoSite({ situacao: "vazio" }, formulario(dados))).toMatchObject({ situacao: "pronto", pedido: { codigo: "PED234", unidades: 2 }, whatsapp: "41987650001" });
    expect(cenario.chamadas.at(-1)).toEqual({ nome: "loja_pedir", argumentos: {
      p_organizacao: ORGANIZACAO, p_unidade: LOJA, p_itens: [{ variante: CAPA }, { variante: CAPA }], p_nome: "Cliente do Site", p_whatsapp: "41987650001",
      p_chave: `pedido:${CHAVE}`, p_origem: { origem: "direto" },
    } });
    expect(carrinho()).toBeUndefined();
    expect(await pedirNoSite({ situacao: "vazio" }, formulario(dados))).toMatchObject({ situacao: "erro", erro: "vazio" });
  });

  // Achado 4 da auditoria Codex de c6393a16 (27/12): duas abas com o mesmo carrinho não fazem dois pedidos.
  it("J09: duas abas na mesma versão mandam a mesma chave; versão velha e carrinho sem chave não pedem", async () => {
    const dados = (revisao: string) => formulario({ nome: "Cliente do Site", whatsapp: "(41) 98765-0001", aceite: "sim", revisao });
    const comChave = escreverCarrinho({ loja: LOJA, itens: [{ produto: PRODUTO, variante: CAPA }], chave: CHAVE });
    const chaves: unknown[] = [];
    for (let aba = 0; aba < 2; aba++) {
      cenario.cookies.set(COOKIE_DO_CARRINHO, comChave);
      cenario.respostas.loja_pedir = { data: PEDIDO, error: null };
      await pedirNoSite({ situacao: "vazio" }, dados(CHAVE));
      chaves.push(cenario.chamadas.at(-1)?.argumentos.p_chave);
    }
    expect(chaves).toEqual([`pedido:${CHAVE}`, `pedido:${CHAVE}`]);
    // O formulário de outra versão (o carrinho mudou em outra aba) não pede.
    let antes = cenario.chamadas.length;
    cenario.cookies.set(COOKIE_DO_CARRINHO, comChave);
    expect(await pedirNoSite({ situacao: "vazio" }, dados("00000000-0000-4000-8000-0000000000ff"))).toMatchObject({ erro: "revisao" });
    expect(cenario.chamadas.length).toBe(antes);
    // Carrinho antigo (sem chave): o 1º toque só dá a chave, itens iguais; o seguinte, na versão nova, pede.
    cenario.cookies.set(COOKIE_DO_CARRINHO, escreverCarrinho({ loja: LOJA, itens: [{ produto: PRODUTO, variante: CAPA }] }));
    expect(await pedirNoSite({ situacao: "vazio" }, dados(""))).toMatchObject({ erro: "revisao" });
    expect(cenario.chamadas.length).toBe(antes);
    const normalizado = lerCarrinho(carrinho());
    expect(normalizado).toMatchObject({ loja: LOJA, itens: [{ produto: PRODUTO, variante: CAPA }] });
    await pedirNoSite({ situacao: "vazio" }, dados(normalizado.chave ?? ""));
    expect(cenario.chamadas.at(-1)?.argumentos.p_chave).toBe(`pedido:${normalizado.chave}`);
    // Chave estranha no cookie: carrinho vazio, sem ir ao banco.
    antes = cenario.chamadas.length;
    cenario.cookies.set(COOKIE_DO_CARRINHO, JSON.stringify({ l: LOJA, i: [[PRODUTO, CAPA]], k: "x" }));
    expect(await pedirNoSite({ situacao: "vazio" }, dados(""))).toMatchObject({ situacao: "erro", erro: "vazio" });
    expect(cenario.chamadas.length).toBe(antes);
  });

  it("J09: dois clientes com o mesmo cookie antigo ganham chaves v4 diferentes, itens intactos, sem RPC no 1º toque", async () => {
    const antigo = escreverCarrinho({ loja: LOJA, itens: [{ produto: PRODUTO, variante: CAPA }] });
    const antes = cenario.chamadas.length;
    const chaves: (string | undefined)[] = [];
    for (const whatsapp of ["(41) 98765-0011", "(41) 98765-0022"]) {
      cenario.cookies.set(COOKIE_DO_CARRINHO, antigo);
      expect(await pedirNoSite({ situacao: "vazio" }, formulario({ nome: "Cliente do Site", whatsapp, aceite: "sim", revisao: "" }))).toMatchObject({ erro: "revisao" });
      const novo = lerCarrinho(carrinho());
      expect(novo).toMatchObject({ loja: LOJA, itens: [{ produto: PRODUTO, variante: CAPA }] });
      chaves.push(novo.chave);
    }
    expect(cenario.chamadas.length).toBe(antes);
    for (const c of chaves) expect(c).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(chaves[1]).not.toBe(chaves[0]);
  });

  it("a consulta: o código e o WhatsApp juntos; sem o par certo, não achado; dados fora do formato, sem ir ao banco", async () => {
    cenario.respostas.loja_pedido_consultar = { data: PEDIDO, error: null };
    expect(await consultarPedido({ situacao: "vazio" }, formulario({ codigo: " ped234 ", whatsapp: "41987650001" }))).toMatchObject({ situacao: "achado", pedido: { codigo: "PED234" }, whatsapp: "41987650001" });
    expect(cenario.chamadas.at(-1)?.argumentos).toEqual({ p_organizacao: ORGANIZACAO, p_codigo: "PED234", p_whatsapp: "41987650001" });
    cenario.respostas.loja_pedido_consultar = { data: null, error: null };
    expect(await consultarPedido({ situacao: "vazio" }, formulario({ codigo: "PED234", whatsapp: "41987650002" }))).toEqual({ situacao: "nao_achado", codigo: "PED234" });
    const antes = cenario.chamadas.length;
    expect(await consultarPedido({ situacao: "vazio" }, formulario({ codigo: "PE", whatsapp: "41" }))).toEqual({ situacao: "dados", codigo: "PE" });
    expect(cenario.chamadas.length).toBe(antes);
  });

  it("o Pix do pedido (PAY-014a): pagar e ver com o código e o WhatsApp; a recusa do banco vira a mensagem; dados estranhos, sem ir ao banco", async () => {
    const inicial = { pedido: lerPedidoDoSite(PEDIDO) as PedidoDoSite, whatsapp: "41987650001", erro: null };
    const pix = { disponivel: true, situacao: "criando", link: null, valor_centavos: 15_800, pago_em: null };
    const PAGAR = { codigo: "PED234", whatsapp: "41987650001", acao: "pagar" };
    cenario.respostas.loja_pagamento_pedir = { data: { ...PEDIDO, pagamento: pix }, error: null };
    const pedindo = await acaoDoPagamento(inicial, formulario(PAGAR));
    expect(pedindo).toMatchObject({ erro: null, whatsapp: "41987650001", pedido: { codigo: "PED234", pagamento: { situacao: "criando" } } });
    expect(cenario.chamadas.at(-1)).toEqual({ nome: "loja_pagamento_pedir", argumentos: { p_organizacao: ORGANIZACAO, p_codigo: "PED234", p_whatsapp: "41987650001" } });
    cenario.respostas.loja_pedido_consultar = { data: { ...PEDIDO, pagamento: { ...pix, situacao: "aguardando", link: "https://sandbox.asaas.com/c/1" } }, error: null };
    expect((await acaoDoPagamento(pedindo, formulario({ ...PAGAR, acao: "ver" }))).pedido.pagamento).toMatchObject({ situacao: "aguardando", link: "https://sandbox.asaas.com/c/1" });
    expect(cenario.chamadas.at(-1)?.nome).toBe("loja_pedido_consultar");
    for (const [codigo, erro] of [["OR049", "indisponivel"], ["OR050", "nao_pagavel"]] as const) {
      cenario.respostas.loja_pagamento_pedir = { data: null, error: { code: codigo } };
      expect(await acaoDoPagamento(inicial, formulario(PAGAR)), codigo).toEqual({ ...inicial, erro });
    }
    const silencio = vi.spyOn(console, "error").mockImplementation(() => undefined);
    cenario.respostas.loja_pagamento_pedir = { data: null, error: { code: "57014" } };
    expect((await acaoDoPagamento(inicial, formulario(PAGAR))).erro).toBe("falha");
    silencio.mockRestore();
    cenario.respostas.loja_pagamento_pedir = { data: null, error: null };
    expect((await acaoDoPagamento(inicial, formulario(PAGAR))).erro).toBe("nao_achado");
    const antes = cenario.chamadas.length;
    expect((await acaoDoPagamento(inicial, formulario({ ...PAGAR, codigo: "PE" }))).erro).toBe("dados");
    expect(cenario.chamadas.length).toBe(antes);
  });

  it("a PicPay (03/12/2026): \"pagar_picpay\" pede pela PicPay, com o mesmo par; a recusa vira a mesma mensagem", async () => {
    const inicial = { pedido: lerPedidoDoSite(PEDIDO) as PedidoDoSite, whatsapp: "41987650001", erro: null };
    const PAGAR = { codigo: "PED234", whatsapp: "41987650001", acao: "pagar_picpay" };
    cenario.ip = "198.51.100.1"; // TEST-NET-2, fora dos endereços atribuídos pelo contador
    cenario.respostas.loja_pagamento_pedir_picpay = { data: { ...PEDIDO, pagamento: { disponivel: false, picpay_disponivel: true, provedor: "picpay", situacao: "criando", valor_centavos: 15_800 } }, error: null };
    const pedindo = await acaoDoPagamento(inicial, formulario(PAGAR));
    expect(pedindo).toMatchObject({ erro: null, pedido: { pagamento: { provedor: "picpay", situacao: "criando" } } });
    expect(cenario.chamadas.at(-1)).toEqual({ nome: "loja_pagamento_pedir_picpay", argumentos: { p_organizacao: ORGANIZACAO, p_codigo: "PED234", p_whatsapp: "41987650001" } });
    expect(cenario.chamadas.some((c) => c.nome === "loja_pagamento_pedir")).toBe(false);
    for (const [codigo, erro] of [["OR049", "indisponivel"], ["OR050", "nao_pagavel"]] as const) {
      cenario.respostas.loja_pagamento_pedir_picpay = { data: null, error: { code: codigo } };
      expect(await acaoDoPagamento(inicial, formulario(PAGAR)), codigo).toEqual({ ...inicial, erro });
    }
  });

  it("o Pix do pedido tem um limite à parte (120 por hora por endereço), maior que o das consultas", async () => {
    const inicial = { pedido: lerPedidoDoSite(PEDIDO) as PedidoDoSite, whatsapp: "41987650001", erro: null };
    cenario.respostas.loja_pedido_consultar = { data: PEDIDO, error: null };
    const VER = formulario({ codigo: "PED234", whatsapp: "41987650001", acao: "ver" });
    for (let i = 0; i < 120; i++) expect((await acaoDoPagamento(inicial, VER)).erro).toBeNull();
    expect((await acaoDoPagamento(inicial, VER)).erro).toBe("limite");
    expect(cenario.chamadas).toHaveLength(120); // 121ª tentativa não chega ao banco
    cenario.ip = "198.51.100.2"; // TEST-NET-2, distinto do caso PicPay e do contador
    expect((await acaoDoPagamento(inicial, VER)).erro).toBeNull();
    expect(cenario.chamadas).toHaveLength(121);
  });
});

describe("a tela do carrinho", () => {
  it("vazio: o aviso e o caminho de volta; com itens: o produto, o preço do balcão, o total e o formulário do pedido", async () => {
    expect(await tela()).toContain("O carrinho está vazio");
    expect(chaveDoFormulario(await pagina())).toBe("pedido");
    expect(await titulosH1()).toEqual(["Carrinho"]);
    cenario.cookies.set(COOKIE_DO_CARRINHO, escreverCarrinho({ loja: LOJA, itens: [{ produto: PRODUTO, variante: CAPA }, { produto: PRODUTO, variante: CAPA }] }));
    cenario.respostas.loja_produto = { data: { id: PRODUTO, nome: "Capa de silicone", modelo: null, descricao: null, marca: null, categoria: "Acessórios", fotos: [],
      variantes: [{ id: CAPA, nome: "Azul", cor: null, capacidade: null, lojas: [{ id: LOJA, nome: "Santa Cândida", cidade: "Curitiba", endereco: null, preco_centavos: 7_900, disponibilidade: "disponivel" }] }] }, error: null };
    const comItens = await tela({ ok: "posto" });
    for (const trecho of ["Item no carrinho.", "Retirada em Santa Cândida", "Capa de silicone", "Azul", "R$ 79,00", "Total na loja", "R$ 158,00", "[formulário do pedido]", "Meu pedido"]) {
      expect(comItens, trecho).toContain(trecho);
    }
    expect(cenario.chamadas.filter((c) => c.nome === "loja_produto")).toHaveLength(1);
    expect(chaveDoFormulario(await pagina())).toBe("pedido");
    expect(await titulosH1()).toEqual(["Carrinho"]);
    // PAY-014a: com o pagamento pelo site ligado, o formulário diz que dá para pagar com Pix depois de reservar.
    cenario.respostas.loja_pagamento_disponivel = { data: true, error: null };
    expect(await tela()).toContain("[formulário do pedido, com o Pix depois]");
    // PicPay (03/12/2026): só ela ligada também; sem a função no banco (o padrão desta simulação) ou desligada, não conta.
    cenario.respostas.loja_pagamento_disponivel = { data: false, error: null };
    expect(await tela()).toContain("[formulário do pedido]");
    cenario.respostas.loja_picpay_disponivel = { data: false, error: null };
    expect(await tela()).toContain("[formulário do pedido]");
    cenario.respostas.loja_picpay_disponivel = { data: true, error: null };
    expect(await tela()).toContain("[formulário do pedido, com o Pix depois]");
  });

  it.each([
    { estados: ["sem_estoque"], podeReservar: false },
    { estados: ["disponivel", "sem_estoque"], podeReservar: false },
    { estados: ["estado_desconhecido"], podeReservar: false },
    { estados: ["disponivel", "ultimas_unidades"], podeReservar: true },
  ])("oferece a reserva do pedido inteiro conforme o estoque ($estados)", async ({ estados, podeReservar }) => {
    const variantes = estados.map((disponibilidade, i) => ({
      id: i === 0 ? CAPA : OUTRA, nome: `Cor ${i + 1}`,
      lojas: [{ id: LOJA, nome: "Santa Cândida", preco_centavos: 7900, disponibilidade }],
    }));
    cenario.cookies.set(COOKIE_DO_CARRINHO, escreverCarrinho({
      loja: LOJA, itens: variantes.map((v) => ({ produto: PRODUTO, variante: v.id })),
    }));
    cenario.respostas.loja_produto = { data: { nome: "Capa", variantes }, error: null };
    const exibido = await tela();
    expect(exibido).toContain("Tirar");
    expect(exibido.includes("[formulário do pedido]")).toBe(podeReservar);
    expect(exibido.includes("Para reservar o pedido, tire os itens")).toBe(!podeReservar);
    expect(cenario.chamadas.some((c) => c.nome === "loja_pedir")).toBe(false);
  });

  it("uma variante anunciada como últimas unidades permite consultar até duas, mas não oferece reservar três", async () => {
    const item = { produto: PRODUTO, variante: CAPA };
    cenario.respostas.loja_produto = { data: { nome: "Capa", variantes: [
      { id: CAPA, nome: "Azul", lojas: [{ id: LOJA, nome: "Santa Cândida", preco_centavos: 7900, disponibilidade: "ultimas_unidades" }] },
    ] }, error: null };
    cenario.cookies.set(COOKIE_DO_CARRINHO, escreverCarrinho({ loja: LOJA, itens: [item, item] }));
    expect(await tela()).toContain("[formulário do pedido]");
    cenario.cookies.set(COOKIE_DO_CARRINHO, escreverCarrinho({ loja: LOJA, itens: [item, item, item] }));
    const exibido = await tela();
    expect(exibido).not.toContain("[formulário do pedido]");
    expect(exibido).toContain("Tirar");
    expect(exibido.match(/sem estoque confirmado para reserva/g)).toHaveLength(1);
  });

  it("com a loja fora do ar, o aviso é o h1 da página (o único)", async () => {
    vi.stubEnv("LOJA_ONLINE_ORGANIZACAO", "");
    expect(await titulosH1()).toEqual(["A loja online ainda não está no ar"]);
  });

  it("com falha na leitura do carrinho, o aviso de fora do ar é o h1 da página (o único; aceite de 08/12)", async () => {
    cenario.cookies.set(COOKIE_DO_CARRINHO, escreverCarrinho({ loja: LOJA, itens: [{ produto: PRODUTO, variante: CAPA }] }));
    cenario.respostas.loja_produto = { data: null, error: { code: "57014" } };
    expect(await titulosH1()).toEqual(["A loja online está fora do ar agora"]);
  });
});
