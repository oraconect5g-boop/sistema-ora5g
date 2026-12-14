import { isValidElement } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const cenario = vi.hoisted(() => ({ aprova: true, pedidoB2: false, situacaoAberta: "aguardando_aprovacao", aprovadaB2: false, orgsDono: [] as string[], chamadas: [] as unknown[][] }));
const org = "00000000-0000-4000-8000-000000000012";
const loja = "00000000-0000-4000-8000-000000000001";
const idComNome = "00000000-0000-4000-8000-000000000101";
const idSemNome = "00000000-0000-4000-8000-000000000102";
const idEmitida = "00000000-0000-4000-8000-000000000103";
const venda = "00000000-0000-4000-8000-000000000011";
const pedido = { venda_id: venda, tipo: "venda", venda_concluida_em: "2026-11-27T18:00:00Z", observacao: null };

vi.mock("../../lib/acesso/molde", () => ({ permite: (_s: unknown, p: string) => p === "nota.aprovar" && cenario.aprova }));
vi.mock("../../componentes/MoldeReal", () => ({ MoldeReal: () => null }));
vi.mock("./acoes", () => ({ cancelarPedidoDeNota: vi.fn(), decidirNota: vi.fn(), definirPrazo: vi.fn(), marcarContingencia: vi.fn(), marcarFalha: vi.fn(), registrarEmissao: vi.fn(), reprocessar: vi.fn() }));
vi.mock("../../lib/acesso/sessao", () => ({
  FalhaDoServico: class FalhaDoServico extends Error {},
  obterSessao: async () => ({
    usuario: { id: "usuario-teste" },
    situacao: { unidade_id: loja, unidade_nome: "Loja de teste" },
    supabase: { from: (tab: string) => ({ select: () => {
      let estado: string;
      const q = {
        maybeSingle: async () => ({ data: null, error: null }),
        eq: (campo: string, valor: string) => { cenario.chamadas.push([tab, campo, valor]); if (campo === "situacao") estado = valor; return q; },
        in: (campo: string, valores: string[]) => {
          cenario.chamadas.push([tab, campo, valores]);
          return tab === "vendas" ? Promise.resolve({ data: [{ id: venda, numero: 11, total_centavos: 7900 }], error: null }) : q;
        },
        lte: () => q,
        or: async () => ({ data: cenario.orgsDono.map((organizacao_id) => ({ organizacao_id })), error: null }),
        order: () => q,
        limit: async () => ({ error: null, data: estado === "emitida" ? [
          { id: idEmitida, venda_id: venda, modelo: "55", serie: 1, numero_documento: 100, chave_acesso: null },
        ] : [
          { ...pedido, id: idComNome, situacao: "aprovada", destinatario_nome: "Cliente de teste", destinatario_mascarado: "***", complemento_atomico: cenario.aprovadaB2, organizacao_id: org },
          { ...pedido, id: idSemNome, situacao: cenario.situacaoAberta, destinatario_nome: null, destinatario_mascarado: null, complemento_atomico: cenario.pedidoB2, organizacao_id: org },
        ] }),
      };
      return q;
    } }) },
  }),
}));

import { registrarEmissao } from "./acoes";
import Notas from "./page";

async function linksParaEmitir() {
  const links: { href: string; prefetch: unknown }[] = [];
  function visitar(no: unknown) {
    if (Array.isArray(no)) { no.forEach(visitar); return; }
    if (!isValidElement<{ href?: string; prefetch?: boolean; children?: unknown }>(no)) return;
    const { href, prefetch, children } = no.props;
    if (href?.endsWith("/emitir")) links.push({ href, prefetch });
    visitar(children);
  }
  visitar(await Notas({ searchParams: Promise.resolve({}) }));
  return links;
}

beforeEach(() => { cenario.aprova = true; cenario.pedidoB2 = false; cenario.situacaoAberta = "aguardando_aprovacao"; cenario.aprovadaB2 = false; cenario.orgsDono = []; cenario.chamadas = []; });

describe("acesso a Dados para emitir pela fila de notas", () => {
  it("mostra a entrada para pedidos abertos com e sem destinatário, sem pré-carregar a tela auditada", async () => {
    expect(await linksParaEmitir()).toEqual([
      { href: `/notas/${idComNome}/emitir`, prefetch: false },
      { href: `/notas/${idSemNome}/emitir`, prefetch: false },
    ]);
    expect(cenario.chamadas).toContainEqual(["notas_pedidos", "unidade_id", loja]);
    expect(cenario.chamadas).toContainEqual(["notas_pedidos", "situacao", ["aguardando_aprovacao", "correcao_solicitada", "aprovada", "falha", "contingencia"]]);
  });

  it("não expõe atalhos a quem não aprova notas", async () => {
    cenario.aprova = false;
    expect(await linksParaEmitir()).toEqual([]);
  });
});

it("mostra Aprovar no B2 somente ao Dono da organização do pedido", async () => {
  async function botoes() {
    const valores: string[] = [];
    function visitar(no: unknown) {
      if (Array.isArray(no)) { no.forEach(visitar); return; }
      if (!isValidElement<{ name?: string; value?: string; children?: unknown }>(no)) return;
      if (no.props.name === "decisao" && no.props.value) valores.push(no.props.value);
      visitar(no.props.children);
    }
    visitar(await Notas({ searchParams: Promise.resolve({}) }));
    return valores;
  }

  expect(await botoes()).toEqual(["aprovar", "corrigir"]);
  cenario.pedidoB2 = true;
  expect(await botoes()).toEqual(["corrigir"]);
  cenario.orgsDono = ["outra-organizacao"];
  expect(await botoes()).toEqual(["corrigir"]);
  cenario.orgsDono = [org];
  expect(await botoes()).toEqual(["aprovar", "corrigir"]);
});

async function formulariosParaRegistrarEmissao() {
  const formularios: string[] = [];
  function visitar(no: unknown, ehRegistro = false) {
    if (Array.isArray(no)) { no.forEach((filho) => visitar(filho, ehRegistro)); return; }
    if (!isValidElement<{ action?: unknown; name?: string; value?: string; children?: unknown }>(no)) return;
    const { action, name, value, children } = no.props;
    if (ehRegistro && name === "pedido" && value) formularios.push(value);
    visitar(children, ehRegistro || (no.type === "form" && action === registrarEmissao));
  }
  visitar(await Notas({ searchParams: Promise.resolve({}) }));
  expect(registrarEmissao).not.toHaveBeenCalled();
  return formularios;
}

describe("Registro de emissão no B2 aprovado", () => {
  it.each([
    { perfil: "Gerente da loja", aprovadaB2: true, orgsDono: [], temFormulario: false },
    { perfil: "Dono de outra organização", aprovadaB2: true, orgsDono: ["outra-organizacao"], temFormulario: false },
    { perfil: "Dono da organização do pedido", aprovadaB2: true, orgsDono: [org], temFormulario: true },
    { perfil: "Gerente em nota legada", aprovadaB2: false, orgsDono: [], temFormulario: true },
  ])("$perfil", async ({ aprovadaB2, orgsDono, temFormulario }) => {
    cenario.aprovadaB2 = aprovadaB2;
    cenario.orgsDono = orgsDono;
    expect(await formulariosParaRegistrarEmissao()).toEqual(temFormulario ? [idComNome, idSemNome] : [idSemNome]);
  });
});

describe("Registro de emissão no B2 aberto", () => {
  describe.each(["aguardando_aprovacao", "correcao_solicitada"])("%s", (situacao) => {
    it("reserva o formulário ao Dono da organização do pedido", async () => {
      cenario.pedidoB2 = true;
      cenario.situacaoAberta = situacao;
      expect(await formulariosParaRegistrarEmissao()).toEqual([idComNome]);
      cenario.orgsDono = ["outra-organizacao"];
      expect(await formulariosParaRegistrarEmissao()).toEqual([idComNome]);
      cenario.orgsDono = [org];
      expect(await formulariosParaRegistrarEmissao()).toEqual([idComNome, idSemNome]);
    });
  });
});
