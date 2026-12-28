// J14 na demonstração (/demo/metas): a vendedora vê só os próprios números da loja escolhida (o seletor é um cookie
// fictício, sem turno real); o Dono na rede continua com os totais de todos. Dados fictícios da demonstração, sem banco,
// sem sessão real e sem o portão (a página não o consulta).
import { isValidElement } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const cookiesDaDemo = vi.hoisted(() => new Map<string, string>());
vi.mock("next/headers", () => ({ cookies: async () => ({ get: (nome: string) => (cookiesDaDemo.has(nome) ? { value: cookiesDaDemo.get(nome) } : undefined) }) }));

import { desempenhoDe, vendedoresVisiveis } from "../../../demo/consultas";
import { nomeDaLoja, ORDENS_SERVICO, pessoa, VENDAS_HOJE } from "../../../demo/dados";
import { COOKIE_LOJA, COOKIE_PERFIL, REDE } from "../../../demo/perfis";
import { contextoDemo } from "../../../demo/sessao";
import { brl } from "../../../lib/formato";
import { InicioVendedor } from "../_paineis/InicioVendedor";
import Metas from "./page";

type Props = Record<string, unknown>;
/** Os elementos de um tipo na árvore da página (sem executar os componentes). */
function doTipo(v: unknown, nome: string, achados: Props[] = []): Props[] {
  if (Array.isArray(v)) v.forEach((x) => doTipo(x, nome, achados));
  else if (isValidElement<Props>(v)) {
    if (typeof v.type === "function" && v.type.name === nome) achados.push(v.props);
    Object.values(v.props).forEach((x) => doTipo(x, nome, achados));
  }
  return achados;
}
function texto(v: unknown): string {
  if (Array.isArray(v)) return v.map(texto).join(" ");
  if (typeof v === "string" || typeof v === "number") return String(v);
  // O texto que aparece: sem as classes nem os endereços.
  if (isValidElement<Props>(v)) return Object.entries(v.props).filter(([k]) => k !== "className" && k !== "href").map(([, x]) => texto(x)).join(" ");
  return "";
}
async function abrir(perfil: string, loja: string) {
  cookiesDaDemo.clear();
  cookiesDaDemo.set(COOKIE_PERFIL, perfil);
  cookiesDaDemo.set(COOKIE_LOJA, loja);
  const arvore = await Metas();
  return { arvore, texto: texto(arvore).replace(/\s+/g, " ") };
}

const ana = pessoa("ana");
if (!ana) throw new Error("sem Ana na demonstração");
const [LOJA_A, LOJA_B] = ana.lojas as [string, string];

beforeEach(() => cookiesDaDemo.clear());

describe("J14 na demonstração: Minhas metas da vendedora em duas lojas", () => {
  it("o cenário fictício: a Ana vendeu hoje só na primeira loja; a segunda fica em zero (e não pode mostrar a primeira)", () => {
    expect(VENDAS_HOJE.some((v) => v.vendedor === "ana" && v.loja === LOJA_A)).toBe(true);
    expect(VENDAS_HOJE.some((v) => v.vendedor === "ana" && v.loja === LOJA_B)).toBe(false);
    expect(desempenhoDe(ana, LOJA_A).vendido).toBeGreaterThan(0);
  });

  for (const [loja, outra] of [[LOJA_A, LOJA_B], [LOJA_B, LOJA_A]] as const) {
    it(`na loja ${loja}: só os números dela, o gráfico só com ela, sem o nome da outra loja`, async () => {
      const t = await abrir("vendedor", loja);
      const daLoja = desempenhoDe(ana, loja);
      expect(t.texto).toContain(`Vendas · ${nomeDaLoja(loja)}`);
      expect(t.texto).not.toContain(nomeDaLoja(outra));
      expect(t.texto).not.toMatch(/todas as lojas/);
      const barras = doTipo(t.arvore, "BarrasHorizontais")[0]?.dados as { rotulo: string; valor: number }[];
      expect(barras.map((b) => [b.rotulo, b.valor])).toEqual([[nomeDaLoja(loja), daLoja.vendido]]);
      const daOutra = desempenhoDe(ana, outra).vendido;
      if (daOutra > 0) expect(t.texto).not.toContain(brl(daOutra));
      const medidor = doTipo(t.arvore, "Medidor")[0];
      expect(medidor?.percentual).toBe(daLoja.meta > 0 ? (daLoja.vendido / daLoja.meta) * 100 : 0);
    });
  }

  it("as OS fictícias contam pela loja delas", () => {
    const daAna = ORDENS_SERVICO.filter((os) => os.abertaPor === "ana");
    for (const l of [LOJA_A, LOJA_B]) expect(desempenhoDe(ana, l).assistencias).toBe(daAna.filter((os) => os.loja === l).length);
    expect(desempenhoDe(ana).assistencias).toBe(daAna.length);
    expect(desempenhoDe(ana, REDE).assistencias).toBe(daAna.length);
  });

  it("a meta é a referência fictícia do dia, dita como tal (não é a meta operacional da loja)", async () => {
    const t = await abrir("vendedor", LOJA_A);
    expect(desempenhoDe(ana, LOJA_A).meta).toBe(ana.metaDia);
    expect(t.texto).toContain("Referência fictícia do dia Não representa a meta operacional da loja");
    expect(t.texto).not.toMatch(/Meta do dia|Meta batida/);
  });

  it("uma loja que a Ana não tem, no cookie: volta para a primeira dela, sem números de fora", async () => {
    const t = await abrir("vendedor", REDE);
    expect(t.texto).toContain(`Vendas · ${nomeDaLoja(LOJA_A)}`);
    expect(t.texto).not.toContain(nomeDaLoja(LOJA_B));
  });
});

describe("J14 na demonstração: o Início da vendedora em duas lojas", () => {
  for (const [loja, outra] of [[LOJA_A, LOJA_B], [LOJA_B, LOJA_A]] as const) {
    it(`na loja ${loja}: vendas, produção e cartão só desta loja; sem total da loja nem de colegas`, async () => {
      cookiesDaDemo.set(COOKIE_PERFIL, "vendedor");
      cookiesDaDemo.set(COOKIE_LOJA, loja);
      const contexto = await contextoDemo();
      expect(contexto.loja).toBe(loja);
      const arvore = InicioVendedor({ contexto });
      const t = texto(arvore).replace(/\s+/g, " ");
      const daLoja = desempenhoDe(ana, loja);
      expect(t).toContain(`Minhas vendas hoje nesta loja ${brl(daLoja.vendido)}`);
      expect(doTipo(arvore, "Medidor")[0]?.percentual).toBe((daLoja.vendido / ana.metaDia) * 100);
      expect(t).toContain(`Nesta loja hoje As suas vendas na loja escolhida`);
      const contagem = daLoja.vendas > 0 ? `${daLoja.vendas} ${daLoja.vendas === 1 ? "venda" : "vendas"}` : "Nenhuma venda hoje";
      expect(t).toContain(`${nomeDaLoja(loja)} ${contagem} ${brl(daLoja.vendido)}`);
      const daOutra = desempenhoDe(ana, outra).vendido;
      if (daOutra > 0) expect(t).not.toContain(brl(daOutra));
      expect(t).not.toMatch(/Onde vendi|Resumo de|da meta da loja|minha parte nesta loja/);
      expect(t).toContain("Não representa a meta operacional da loja.");
      expect(t).toContain("troca só o cenário fictício, não um turno real");
      // A produção por item é a desta loja.
      const producao = doTipo(arvore, "Cartao").find((c) => c.titulo === "Minha produção hoje nesta loja");
      expect(texto(producao?.children)).toContain(`${daLoja.aparelhos} Aparelhos`);
    });
  }
});

describe("J14 na demonstração: o Dono na rede continua com os totais", () => {
  it("todos os vendedores, cada um com o total de todas as lojas e todas as OS", async () => {
    const t = await abrir("dono", REDE);
    const tabela = doTipo(t.arvore, "TabelaDoGrafico")[0]?.linhas as string[][];
    const equipe = vendedoresVisiveis({ perfil: "dono", pessoaId: "", loja: REDE });
    expect(tabela).toHaveLength(equipe.length);
    expect(t.texto).toContain("Rede inteira");
    const csv = doTipo(t.arvore, "ExportarCsv")[0]?.linhas as (string | number)[][];
    const ana_ = csv.find((l) => l[0] === ana.nome);
    expect(ana_?.[2]).toBe((desempenhoDe(ana).vendido / 100).toFixed(2).replace(".", ","));
    expect(ana_?.at(-1)).toBe(ORDENS_SERVICO.filter((os) => os.abertaPor === "ana").length);
  });
});
