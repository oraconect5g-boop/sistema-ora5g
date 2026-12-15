// TEC-link (ORA-ORG-006): a /entrar com a configuração do Supabase SIMULADA (endereço e chave fictícios, nenhuma rede). Só
// quem chega do link do e-mail (?erro=link) recebe o LinkDoEmail, que envolve a mensagem do link vencido; nas outras
// mensagens e sem configuração, a tela fica como antes e o endereço e a chave pública não vão ao navegador.
import { isValidElement, type ReactElement } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const cenario = vi.hoisted(() => ({ configuracao: null as { url: string; chavePublica: string } | null }));
vi.mock("../../lib/supabase/configuracao", () => ({ configuracaoSupabase: () => cenario.configuracao }));
vi.mock("./acoes", () => ({ entrar: async () => undefined }));

import Entrar from "./page";

const CONFIGURACAO = { url: "https://banco-de-teste.invalid", chavePublica: "sb_publishable_chave-de-teste" };
type Elemento = { tipo: string; props: Record<string, unknown> };
function elementos(v: unknown, achados: Elemento[] = []): Elemento[] {
  if (Array.isArray(v)) for (const item of v) elementos(item, achados);
  else if (isValidElement<Record<string, unknown>>(v)) {
    achados.push({ tipo: typeof v.type === "string" ? v.type : typeof v.type === "function" ? v.type.name : "", props: v.props });
    for (const filho of Object.values(v.props)) elementos(filho, achados);
  }
  return achados;
}
const tela = async (erro?: string) => elementos(await Entrar({ searchParams: Promise.resolve(erro ? { erro } : {}) }) as ReactElement);
const avisos = (lista: Elemento[]) => lista.filter((e) => e.tipo === "Aviso").map((e) => e.props.children);

beforeEach(() => { cenario.configuracao = CONFIGURACAO; });

describe("/entrar: o link do e-mail com a sessão no fragmento (TEC-link)", () => {
  it("com ?erro=link, o LinkDoEmail recebe o endereço e a chave pública e envolve a mensagem do link vencido", async () => {
    const lista = await tela("link");
    const link = lista.filter((e) => e.tipo === "LinkDoEmail");
    expect(link.map((e) => [e.props.supabaseUrl, e.props.chavePublica])).toEqual([[CONFIGURACAO.url, CONFIGURACAO.chavePublica]]);
    expect(avisos(elementos(link[0]?.props.children))).toEqual(["O link venceu ou já foi usado. Peça um novo."]);
  });

  it("nas outras mensagens, sem mensagem e sem configuração: a tela de antes, sem a chave no navegador", async () => {
    for (const erro of ["credenciais", "turno", undefined]) {
      const lista = await tela(erro);
      expect(lista.filter((e) => e.tipo === "LinkDoEmail")).toEqual([]);
      expect(JSON.stringify(lista.map((e) => e.props.chavePublica ?? null))).not.toContain(CONFIGURACAO.chavePublica);
    }
    expect(avisos(await tela("credenciais"))).toEqual(["E-mail ou senha incorretos."]);
    cenario.configuracao = null;
    const semConfiguracao = await tela("link");
    expect(semConfiguracao.filter((e) => e.tipo === "LinkDoEmail")).toEqual([]);
    expect(avisos(semConfiguracao)).toContain("O link venceu ou já foi usado. Peça um novo.");
  });
});
