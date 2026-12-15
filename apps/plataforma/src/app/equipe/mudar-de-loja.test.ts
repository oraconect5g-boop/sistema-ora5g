// T5e (ORA-ORG-002): "Mudar de loja" em /equipe, com sessão e Supabase SIMULADOS, sem credencial nem rede. O gerente vê só
// os vendedores da loja do turno, cada um com "Mudar de loja" para outra loja física ativa da rede; o dono vê o botão em
// cada vínculo de vendedor; o administrador continua com encerrar e dar mais uma loja, sem o botão. A ação leva ao banco o
// vínculo, a loja nova e o motivo e traduz as recusas. As regras estão provadas no banco em
// packages/banco/src/equipe-mover-vendedor.test.ts. Dados fictícios.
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

type Linha = Record<string, unknown>;
type Resposta = { data: unknown; error: null | { code: string } };
const cenario = vi.hoisted(() => ({
  permissoes: new Set<string>(),
  respostas: {} as Record<string, Resposta>,
  chamadas: [] as { nome: string; argumentos: Record<string, unknown> }[],
  tabelas: [] as string[],
}));

vi.mock("next/headers", () => ({ cookies: async () => ({ getAll: () => [], set: () => undefined }) }));
vi.mock("next/navigation", () => ({ redirect: (destino: string) => { throw new Error(`redirecionou para ${destino}`); } }));
// A equipe da rede, como o dono e o administrador a leem (a consulta simulada devolve a tabela inteira).
const TABELAS: Record<string, Linha[]> = {
  vinculos: [
    { id: "v-eu", usuario_id: EU, organizacao_id: ORG, papel: "dono", unidade_id: null },
    { id: "v-gerente", usuario_id: GERENTE, organizacao_id: ORG, papel: "gerente", unidade_id: LOJA },
    { id: VINCULO, usuario_id: VENDEDORA, organizacao_id: ORG, papel: "vendedor", unidade_id: LOJA },
    { id: VINCULO_TRES, usuario_id: VENDEDORA, organizacao_id: ORG, papel: "vendedor", unidade_id: LOJA_TRES },
    { id: "v-bloqueado", usuario_id: BLOQUEADO, organizacao_id: ORG, papel: "vendedor", unidade_id: LOJA },
  ],
  organizacoes: [{ id: ORG, nome: "Rede (teste)" }],
  unidades: [
    { id: LOJA, nome: "Loja Um (teste)", tipo: "loja_fisica", organizacao_id: ORG },
    { id: LOJA_DOIS, nome: "Loja Dois (teste)", tipo: "loja_fisica", organizacao_id: ORG },
    { id: LOJA_TRES, nome: "Loja Três (teste)", tipo: "loja_fisica", organizacao_id: ORG },
    { id: ONLINE, nome: "Loja online (teste)", tipo: "online", organizacao_id: ORG },
  ],
  perfis_usuario: [
    { id: EU, nome: "Dono Teste", email: "dono@teste.invalid", status: "ativo", ultimo_acesso_em: null },
    { id: GERENTE, nome: "Gerente Teste", email: "gerente@teste.invalid", status: "ativo", ultimo_acesso_em: null },
    { id: VENDEDORA, nome: "Vendedora Teste", email: "vendedora@teste.invalid", status: "ativo", ultimo_acesso_em: null },
    { id: BLOQUEADO, nome: "Bloqueado Teste", email: "bloqueado@teste.invalid", status: "bloqueado", ultimo_acesso_em: null },
  ],
  convites: [],
};
class Consulta {
  constructor(private nome: string) { cenario.tabelas.push(nome); }
  select() { return this; }
  eq() { return this; }
  in() { return this; }
  is() { return this; }
  order() { return this; }
  limit() { return this; }
  then(resolver: (r: Resposta) => unknown) { return Promise.resolve({ data: TABELAS[this.nome] ?? [], error: null }).then(resolver); }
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
    situacao: { usuario_ativo: true, sessao_no_turno: true, unidade_id: LOJA, unidade_nome: "Loja Um (teste)", turno_termina_em: "2026-12-15T23:00:00Z" },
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
    permissoes: new Set<string>(), chamadas: [], tabelas: [],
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

describe("/equipe para o gerente: os vendedores da loja do turno (T5e)", () => {
  it("cada vendedor da loja com Mudar de loja, para outra loja física da rede; nada da equipe da rede", async () => {
    cenario.permissoes = new Set(["equipe.mover_vendedor"]);
    const p = await pagina();
    expect(p.chamadas("equipe_vendedores_da_loja")).toEqual([{ p_unidade: LOJA }]);
    expect(lojasDoBotao(p.doTipo("MudarDeLoja"))).toEqual([[VINCULO, [LOJA_DOIS]]]);
    expect(p.doTipo("form").map((f) => f.action)).toEqual([moverVendedor]);
    expect(p.doTipo("input").filter((i) => i.type === "hidden")).toEqual([{ type: "hidden", name: "vinculo", value: VINCULO }]);
    expect(p.doTipo("option").map((o) => o.value)).toEqual(["", LOJA_DOIS]);
    expect(p.doTipo("select").map((s) => [s.name, s.required])).toEqual([["unidade", true]]);
    expect(p.texto).toContain("Vendedores da loja (1)");
    expect(p.texto).toContain("Vendedora Teste");
    expect(p.texto).toContain("nesta loja desde 02/11/2026");
    expect(p.texto).toContain("Mudar de loja");
    // O gerente não lê a equipe da rede (vínculos, e-mails, convites) e não ganha as ferramentas do dono e do administrador.
    expect(cenario.tabelas).toEqual([]);
    expect(p.chamadas("equipe_por_papel")).toEqual([]);
    expect(p.doTipo("BaixarPlanilha")).toEqual([]);
    for (const fora of ["Convidar pessoa", "Bloquear", "Dar mais uma loja ou função", "Encerrar este acesso", "Sem permissão", "@teste.invalid"]) {
      expect(p.texto, fora).not.toContain(fora);
    }
  });

  it("sem vendedor na loja, o aviso; sem outra loja física, o botão diz que não há para onde mudar", async () => {
    cenario.permissoes = new Set(["equipe.mover_vendedor"]);
    cenario.respostas.equipe_vendedores_da_loja = { data: [], error: null };
    let p = await pagina();
    expect(p.texto).toContain("Nenhum vendedor nesta loja agora");
    expect(p.doTipo("MudarDeLoja")).toEqual([]);

    cenario.respostas.equipe_vendedores_da_loja = {
      data: [{ vinculo_id: VINCULO, usuario_id: VENDEDORA, nome: "Vendedora Teste", desde: "2026-11-02T13:00:00Z" }], error: null,
    };
    cenario.respostas.transferencia_lojas = { data: [{ id: LOJA, nome: "Loja Um (teste)", tipo: "loja_fisica" }, { id: DEPOSITO, nome: "Depósito (teste)", tipo: "deposito" }], error: null };
    p = await pagina();
    expect(p.texto).toContain("Não há outra loja para onde mudar.");
    expect(p.doTipo("form")).toEqual([]);
  });

  it("a mensagem da mudança e as recusas aparecem no alto; em falha da leitura, a tela não inventa a lista", async () => {
    cenario.permissoes = new Set(["equipe.mover_vendedor"]);
    expect((await pagina({ ok: "movido" })).texto).toContain("Vendedor mudou de loja. Vale na próxima ação dele.");
    expect((await pagina({ erro: "caixa_aberto" })).texto).toContain("O caixa do vendedor está aberto na loja de agora. Ele fecha o caixa antes de mudar de loja.");
    expect((await pagina({ erro: "ja_na_loja" })).texto).toContain("O vendedor já está nessa loja.");
    cenario.respostas.equipe_vendedores_da_loja = { data: null, error: { code: "57014" } };
    await expect(pagina()).rejects.toThrow("equipe_da_loja");
    cenario.respostas.equipe_vendedores_da_loja = { data: [], error: null };
    cenario.respostas.transferencia_lojas = { data: null, error: { code: "57014" } };
    await expect(pagina()).rejects.toThrow("equipe_da_loja");
  });

  it("sem gerir a equipe nem mudar vendedor de loja (o vendedor, o técnico): o aviso, sem ler nada", async () => {
    const p = await pagina();
    expect(p.texto).toContain("Sem permissão");
    expect(p.texto).toContain("O gerente só muda de loja os vendedores da loja dele.");
    expect(cenario.chamadas).toEqual([]);
    expect(cenario.tabelas).toEqual([]);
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

  it("o administrador continua com encerrar e dar mais uma loja, sem Mudar de loja", async () => {
    cenario.permissoes = new Set(["usuarios.gerir"]);
    const p = await pagina({}, []);
    expect(p.doTipo("MudarDeLoja")).toEqual([]);
    expect(p.texto).toContain("Encerrar este acesso");
    expect(p.texto).toContain("Dar mais uma loja ou função");
    expect(p.texto).toContain("Convidar pessoa");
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
