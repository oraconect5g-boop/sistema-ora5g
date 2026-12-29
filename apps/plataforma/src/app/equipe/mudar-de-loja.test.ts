// A alocação de vendedor exige vínculo vigente de Dono na organização. A gerência consulta a equipe da loja do turno.
// A página e a ação usam dados fictícios. As regras no banco são exercitadas em equipe-mover-vendedor.test.ts.
import { isValidElement, type ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { enderecoDaConfirmacao } from "../../lib/acesso/confirmacao";

const ORG = "00000000-0000-4000-8000-0000000000a0";
const EU = "00000000-0000-4000-8000-0000000000f0";
const GERENTE = "00000000-0000-4000-8000-0000000000f1";
const VENDEDORA = "00000000-0000-4000-8000-0000000000f2";
const BLOQUEADO = "00000000-0000-4000-8000-0000000000f3";
const LOJA = "00000000-0000-4000-8000-0000000000cc"; // a loja do turno
const LOJA_DOIS = "00000000-0000-4000-8000-0000000000cd";
const LOJA_TRES = "00000000-0000-4000-8000-0000000000ce";
const DEPOSITO = "00000000-0000-4000-8000-0000000000cf";
const ONLINE = "00000000-0000-4000-8000-0000000000d0";
const VINCULO = "00000000-0000-4000-8000-0000000000b1";
const VINCULO_TRES = "00000000-0000-4000-8000-0000000000b2";
// A outra rede, para quem é dono de uma rede e administrador da outra.
const OUTRA = "00000000-0000-4000-8000-0000000000a1";
const VENDEDOR_X = "00000000-0000-4000-8000-0000000000f4";
const LOJA_X = "00000000-0000-4000-8000-0000000000d1";
const LOJA_Y = "00000000-0000-4000-8000-0000000000d2";
const VINCULO_X = "00000000-0000-4000-8000-0000000000b3";

type Linha = Record<string, unknown>;
type Resposta = { data: unknown; error: null | { code: string } };
const cenario = vi.hoisted(() => ({
  permissoes: new Set<string>(),
  respostas: {} as Record<string, Resposta>,
  chamadas: [] as { nome: string; argumentos: Record<string, unknown> }[],
  tabelas: [] as string[],
  /** Os vínculos de quem pede (EU) e a loja do turno: dono da rede, na Loja Um, a não ser que o teste diga outro. */
  meus: [] as Linha[],
  loja: "",
}));
const EU_DONO: Linha = { id: "v-eu", usuario_id: EU, organizacao_id: ORG, papel: "dono", escopo: "organizacao", unidade_id: null };
const EU_ADMINISTRADOR: Linha = { id: "v-eu-adm", usuario_id: EU, organizacao_id: ORG, papel: "administrador", escopo: "organizacao", unidade_id: null };

vi.mock("next/headers", () => ({ cookies: async () => ({ getAll: () => [], set: () => undefined }) }));
vi.mock("next/navigation", () => ({ redirect: (destino: string) => { throw new Error(`redirecionou para ${destino}`); } }));
// A equipe das redes, como o dono e o administrador a leem; os vínculos de quem pede vêm de `cenario.meus`.
const TABELAS: Record<string, Linha[]> = {
  vinculos: [
    { id: "v-gerente", usuario_id: GERENTE, organizacao_id: ORG, papel: "gerente", escopo: "unidade", unidade_id: LOJA },
    { id: VINCULO, usuario_id: VENDEDORA, organizacao_id: ORG, papel: "vendedor", escopo: "unidade", unidade_id: LOJA },
    { id: VINCULO_TRES, usuario_id: VENDEDORA, organizacao_id: ORG, papel: "vendedor", escopo: "unidade", unidade_id: LOJA_TRES },
    { id: "v-bloqueado", usuario_id: BLOQUEADO, organizacao_id: ORG, papel: "vendedor", escopo: "unidade", unidade_id: LOJA },
    { id: VINCULO_X, usuario_id: VENDEDOR_X, organizacao_id: OUTRA, papel: "vendedor", escopo: "unidade", unidade_id: LOJA_X },
  ],
  organizacoes: [{ id: ORG, nome: "Rede (teste)" }, { id: OUTRA, nome: "Outra rede (teste)" }],
  unidades: [
    { id: LOJA, nome: "Loja Um (teste)", tipo: "loja_fisica", organizacao_id: ORG },
    { id: LOJA_DOIS, nome: "Loja Dois (teste)", tipo: "loja_fisica", organizacao_id: ORG },
    { id: LOJA_TRES, nome: "Loja Três (teste)", tipo: "loja_fisica", organizacao_id: ORG },
    { id: ONLINE, nome: "Loja online (teste)", tipo: "online", organizacao_id: ORG },
    { id: LOJA_X, nome: "Loja X (teste)", tipo: "loja_fisica", organizacao_id: OUTRA },
    { id: LOJA_Y, nome: "Loja Y (teste)", tipo: "loja_fisica", organizacao_id: OUTRA },
  ],
  perfis_usuario: [
    { id: EU, nome: "Dono Teste", email: "dono@teste.invalid", status: "ativo", ultimo_acesso_em: null },
    { id: GERENTE, nome: "Gerente Teste", email: "gerente@teste.invalid", status: "ativo", ultimo_acesso_em: null },
    { id: VENDEDORA, nome: "Vendedora Teste", email: "vendedora@teste.invalid", status: "ativo", ultimo_acesso_em: null },
    { id: BLOQUEADO, nome: "Bloqueado Teste", email: "bloqueado@teste.invalid", status: "bloqueado", ultimo_acesso_em: null },
    { id: VENDEDOR_X, nome: "Vendedor X Teste", email: "vendedor.x@teste.invalid", status: "ativo", ultimo_acesso_em: null },
  ],
  convites: [],
};
// Os filtros (eq, in, is) valem nas colunas que a linha simulada tem: os vínculos de rede de quem pede, as redes dele e o
// que é de cada rede. Os outros (o status da loja, o fim do vínculo) não mudam nada aqui.
class Consulta {
  private filtros: ((linha: Linha) => boolean)[] = [];
  constructor(private nome: string) { cenario.tabelas.push(nome); }
  private filtro(coluna: string, aceita: (valor: unknown) => boolean) {
    this.filtros.push((linha) => !(coluna in linha) || aceita(linha[coluna]));
    return this;
  }
  select() { return this; }
  eq(coluna: string, valor: unknown) { return this.filtro(coluna, (x) => x === valor); }
  in(coluna: string, valores: unknown[]) { return this.filtro(coluna, (x) => valores.includes(x)); }
  lte(coluna: string, valor: string) { return this.filtro(coluna, (x) => typeof x === "string" && x <= valor); }
  or(expressao: string) {
    const data = expressao.slice("fim.is.null,fim.gt.".length);
    return this.filtro("fim", (x) => x === null || (typeof x === "string" && x > data));
  }
  order() { return this; }
  limit() { return this; }
  then(resolver: (r: Resposta) => unknown) {
    const linhas = [...(this.nome === "vinculos" ? cenario.meus : []), ...(TABELAS[this.nome] ?? [])];
    return Promise.resolve({ data: linhas.filter((l) => this.filtros.every((f) => f(l))), error: null }).then(resolver);
  }
}
const supabase = {
  from: (nome: string) => new Consulta(nome),
  rpc: async (nome: string, argumentos: Record<string, unknown> = {}) => {
    cenario.chamadas.push({ nome, argumentos });
    return cenario.respostas[nome] ?? { data: null, error: { code: "PGRST202" } };
  },
};
vi.mock("../../lib/acesso/sessao", () => ({
  FalhaDoServico: class FalhaDoServico extends Error {},
  obterSessao: async () => ({
    molde: { permissoes: { has: (p: string) => cenario.permissoes.has(p) }, nome: null, vinculos: [], pendencias: { aprovacoes: 0, notas: 0 } },
    usuario: { id: EU },
    situacao: {
      usuario_ativo: true, sessao_no_turno: true, unidade_id: cenario.loja,
      unidade_nome: String(TABELAS.unidades?.find((u) => u.id === cenario.loja)?.nome ?? ""), turno_termina_em: "2026-12-15T23:00:00Z",
    },
    supabase,
  }),
}));

import { moverVendedor } from "./acoes";
import Equipe from "./page";

type Elemento = { tipo: string; props: Linha };
function percorrer(v: unknown, abrir: ReadonlySet<string>, elemento: (e: Elemento) => void, folha: (t: string) => void): void {
  if (Array.isArray(v)) for (const x of v) percorrer(x, abrir, elemento, folha);
  else if (typeof v === "string" || typeof v === "number") folha(String(v));
  else if (isValidElement<Linha>(v)) {
    const tipo = typeof v.type === "string" ? v.type : typeof v.type === "function" ? v.type.name : "";
    elemento({ tipo, props: v.props });
    if (typeof v.type === "function" && abrir.has(tipo)) percorrer((v.type as (p: unknown) => unknown)(v.props), abrir, elemento, folha);
    else percorrer(tipo === "MoldeReal" ? v.props.children : Object.values(v.props), abrir, elemento, folha);
  } else if (v && typeof v === "object" && !("$$typeof" in v)) percorrer(Object.values(v), abrir, elemento, folha);
}
/** A tela montada; `abrir` diz quais componentes da tela são desdobrados (os outros ficam só com as props). */
async function pagina(parametros: Record<string, string> = {}, abrir: readonly string[] = ["VendedoresDaLoja", "MudarDeLoja"]) {
  const pedacos: string[] = [];
  const elementos: Elemento[] = [];
  percorrer(await Equipe({ searchParams: Promise.resolve(parametros) }) as ReactElement, new Set(abrir), (e) => elementos.push(e), (t) => pedacos.push(t));
  return {
    texto: pedacos.join(" ").replace(/\s+/g, " "),
    doTipo: (tipo: string) => elementos.filter((e) => e.tipo === tipo).map((e) => e.props),
    chamadas: (nome: string) => cenario.chamadas.filter((c) => c.nome === nome).map((c) => c.argumentos),
  };
}
const lojasDoBotao = (botoes: Linha[]) => botoes.map((b) => [b.vinculo, (b.destinos as { id: string }[]).map((d) => d.id)]);
const formulario = (campos: Record<string, string>) => {
  const f = new FormData();
  for (const [campo, valor] of Object.entries(campos)) f.set(campo, valor);
  return f;
};

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  Object.assign(cenario, {
    permissoes: new Set<string>(), chamadas: [], tabelas: [], meus: [EU_DONO], loja: LOJA,
    respostas: {
      equipe_vendedores_da_loja: {
        data: [{ vinculo_id: VINCULO, usuario_id: VENDEDORA, nome: "Vendedora Teste", desde: "2026-11-02T13:00:00Z" }], error: null,
      },
      transferencia_lojas: {
        data: [
          { id: LOJA_DOIS, nome: "Loja Dois (teste)", tipo: "loja_fisica" },
          { id: LOJA, nome: "Loja Um (teste)", tipo: "loja_fisica" },
          { id: DEPOSITO, nome: "Depósito (teste)", tipo: "deposito" },
        ], error: null,
      },
    },
  });
});
afterEach(() => { vi.restoreAllMocks(); });

describe("/equipe para a gerência em modo de consulta", () => {
  it("mostra a equipe do turno sem oferecer mudança, consultar destinos ou ler a equipe da rede", async () => {
    cenario.permissoes = new Set(["equipe.ver_vendedores"]);
    const p = await pagina();
    expect(p.chamadas("equipe_vendedores_da_loja")).toEqual([{ p_unidade: LOJA }]);
    expect(p.chamadas("transferencia_lojas")).toEqual([]);
    expect(p.texto).toContain("Vendedora Teste");
    expect(p.texto).toContain("nesta loja desde 02/11/2026");
    expect(p.doTipo("form")).toEqual([]);
    expect(p.doTipo("MudarDeLoja")).toEqual([]);
    expect(cenario.tabelas).toEqual([]);
  });
  it("o link de horários exige auditoria.ver, sem nova leitura da auditoria", async () => {
    cenario.permissoes = new Set(["equipe.ver_vendedores"]);
    expect((await pagina()).texto).not.toContain("Seleções sem unidade anterior registrada");
    cenario.permissoes.add("auditoria.ver");
    expect((await pagina()).texto).toContain("Seleções sem unidade anterior registrada");
    expect(cenario.tabelas).not.toContain("auditoria");
  });
  it("separa equipe vazia, falha de leitura e papel sem acesso à lista", async () => {
    cenario.permissoes = new Set(["equipe.ver_vendedores"]);
    cenario.respostas.equipe_vendedores_da_loja = { data: [], error: null };
    expect((await pagina()).texto).toContain("Nenhum vendedor nesta loja agora");
    cenario.respostas.equipe_vendedores_da_loja = { data: null, error: { code: "57014" } };
    await expect(pagina()).rejects.toThrow("equipe_da_loja");
    cenario.permissoes.clear();
    expect((await pagina()).texto).toContain("Sem permissão");
  });
});

describe("/equipe para o dono e o administrador (T5e)", () => {
  it("o dono: Mudar de loja em cada vínculo de vendedor ativo, para as lojas físicas em que a pessoa ainda não vende", async () => {
    cenario.permissoes = new Set(["usuarios.gerir", "equipe.mover_vendedor"]);
    const p = await pagina({}, []);
    // A loja online fica de fora; a Loja Um e a Loja Três já são da vendedora. O gerente, o bloqueado e o próprio dono, sem botão.
    expect(lojasDoBotao(p.doTipo("MudarDeLoja"))).toEqual([[VINCULO, [LOJA_DOIS]], [VINCULO_TRES, [LOJA_DOIS]]]);
    expect(p.texto).toContain("Encerrar este acesso");
    expect(p.texto).toContain("Dar mais uma loja ou função");
    expect(p.chamadas("equipe_vendedores_da_loja")).toEqual([]);
  });

  it("só oferece realocação durante a vigência do vínculo de Dono", async () => {
    cenario.permissoes = new Set(["usuarios.gerir"]);
    cenario.meus = [EU_ADMINISTRADOR, { ...EU_DONO, inicio: "2199-01-01T00:00:00Z" }];
    expect((await pagina({}, [])).doTipo("MudarDeLoja")).toEqual([]);
    cenario.meus = [EU_ADMINISTRADOR, { ...EU_DONO, fim: "2000-01-01T00:00:00Z" }];
    expect((await pagina({}, [])).doTipo("MudarDeLoja")).toEqual([]);
    cenario.meus = [EU_ADMINISTRADOR, { ...EU_DONO, fim: "2199-01-01T00:00:00Z" }];
    expect((await pagina({}, [])).doTipo("MudarDeLoja").length).toBeGreaterThan(0);
  });

  it("o administrador continua com encerrar e dar mais uma loja, sem Mudar de loja", async () => {
    cenario.meus = [EU_ADMINISTRADOR];
    cenario.permissoes = new Set(["usuarios.gerir"]);
    const p = await pagina({}, []);
    expect(p.doTipo("MudarDeLoja")).toEqual([]);
    expect(p.texto).toContain("Encerrar este acesso");
    expect(p.texto).toContain("Dar mais uma loja ou função");
    expect(p.texto).toContain("Convidar pessoa");
  });

  it("o administrador que também é gerente consulta os vendedores sem poder realocar", async () => {
    cenario.meus = [EU_ADMINISTRADOR, { id: "v-eu-ger", usuario_id: EU, organizacao_id: ORG, papel: "gerente", escopo: "unidade", unidade_id: LOJA }];
    // Simula uma permissão antiga ainda em cache no cliente.
    cenario.permissoes = new Set(["usuarios.gerir", "equipe.mover_vendedor"]);
    const p = await pagina({}, []);
    // A permissão antiga no molde não autoriza realocar sem vínculo de Dono.
    expect(p.doTipo("MudarDeLoja")).toEqual([]);
    expect(p.texto).toContain("Encerrar este acesso");
  });

  it("quem é dono de uma rede e administrador da outra: Mudar de loja só na rede de que é dono, com o turno em qualquer das duas", async () => {
    cenario.meus = [EU_ADMINISTRADOR, { id: "v-eu-dono-x", usuario_id: EU, organizacao_id: OUTRA, papel: "dono", escopo: "organizacao", unidade_id: null }];
    // No turno na loja da rede de que é dono: o molde traz a permissão, e a rede em que é só administrador fica sem o botão.
    cenario.loja = LOJA_X;
    cenario.permissoes = new Set(["usuarios.gerir", "equipe.mover_vendedor"]);
    let p = await pagina({}, []);
    expect(p.texto).toContain("Outra rede (teste)");
    expect(lojasDoBotao(p.doTipo("MudarDeLoja"))).toEqual([[VINCULO_X, [LOJA_Y]]]);
    // No turno na loja da rede em que é administrador: o molde, perguntado nessa loja, vem sem a permissão, mas o banco aceita
    // a mudança na rede de que ele é dono.
    cenario.loja = LOJA;
    cenario.permissoes = new Set(["usuarios.gerir"]);
    p = await pagina({}, []);
    expect(lojasDoBotao(p.doTipo("MudarDeLoja"))).toEqual([[VINCULO_X, [LOJA_Y]]]);
  });
});

describe("a ação Mudar de loja (T5e)", () => {
  it("leva ao banco o vínculo, a loja nova e o motivo sem espaços nas pontas; volta com a mensagem", async () => {
    cenario.respostas.equipe_mover_vendedor = { data: "00000000-0000-4000-8000-0000000000b9", error: null };
    await expect(moverVendedor(formulario({ vinculo: VINCULO, unidade: LOJA_DOIS, motivo: "  Cobrir as férias  " })))
      .rejects.toThrow("redirecionou para /equipe?ok=movido");
    expect(cenario.chamadas).toEqual([
      { nome: "equipe_mover_vendedor", argumentos: { p_vinculo: VINCULO, p_unidade_destino: LOJA_DOIS, p_motivo: "Cobrir as férias" } },
    ]);
  });

  it("vínculo ou loja que não servem e motivo curto nem chegam ao banco", async () => {
    await expect(moverVendedor(formulario({ vinculo: "1; drop", unidade: LOJA_DOIS, motivo: "Cobrir as férias" }))).rejects.toThrow("redirecionou para /equipe?erro=dados");
    await expect(moverVendedor(formulario({ vinculo: VINCULO, unidade: "", motivo: "Cobrir as férias" }))).rejects.toThrow("redirecionou para /equipe?erro=dados");
    await expect(moverVendedor(formulario({ vinculo: VINCULO, unidade: LOJA_DOIS, motivo: " ok " }))).rejects.toThrow("redirecionou para /equipe?erro=motivo");
    expect(cenario.chamadas).toEqual([]);
  });

  it("as recusas do banco viram a mensagem certa; sem a senha digitada há pouco, vai à confirmação e volta para a equipe", async () => {
    const casos: [string, string][] = [
      ["55000", "/equipe?erro=caixa_aberto"], ["23505", "/equipe?erro=ja_na_loja"], ["42501", "/equipe?erro=sem_permissao"],
      ["P0002", "/equipe?erro=nao_encontrado"], ["22023", "/equipe?erro=dados"], ["57014", "/equipe?erro=falha"],
      ["OR033", enderecoDaConfirmacao("/equipe")],
    ];
    for (const [codigo, destino] of casos) {
      cenario.respostas.equipe_mover_vendedor = { data: null, error: { code: codigo } };
      await expect(moverVendedor(formulario({ vinculo: VINCULO, unidade: LOJA_DOIS, motivo: "Cobrir as férias" })), codigo)
        .rejects.toThrow(`redirecionou para ${destino}`);
    }
  });
});
