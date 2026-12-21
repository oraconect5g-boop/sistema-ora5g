import { describe, expect, it } from "vitest";

import { lerListaDoEstoque } from "../estoque/lista";
import { fotosDasVariantes } from "./foto-da-variante";

const variante = { id: "azul", produto_id: "p" };
const geral = { id: "1", produto_id: "p", variante_id: null, caminho: "geral", ilustracao: true };
const propria = { ...geral, id: "2", variante_id: "azul", caminho: "azul", ilustracao: false };
const banco = (falha = false) => ({
  storage: { from: () => ({
    createSignedUrls: async (caminhos: string[]) => ({
      data: caminhos.map((path) => ({ path, signedUrl: path, error: falha && path === "azul" })),
    }),
  }) },
  rpc: () => ({ in: () => ({ data: [], count: 1, error: null }) }),
}) as never;

describe("foto na lista do estoque", () => {
  it("respeita produto e variante nas duas ordens e tenta a URL nova sem herdar a geral em caso de falha", async () => {
    const fotos = [geral, { ...propria, produto_id: "outro", caminho: "errada" }, propria];
    const ler = async (falha: boolean) => (await fotosDasVariantes(banco(falha), [variante], fotos))(variante);
    expect(await ler(true)).toEqual({ url: null, ilustracao: false, aviso: "foto indisponível" });
    expect(await ler(false)).toEqual({ url: "azul", ilustracao: false });
    fotos.reverse();
    expect(await ler(false)).toEqual({ url: "azul", ilustracao: false });
  });

  it("distingue pendência, compartilhamento, ausência e leitura incompleta no banco antigo", async () => {
    const lista = lerListaDoEstoque({ total: 1, pagina: 1, linhas: [
      { ...variante, nome: "Azul", sku: "A", estoque_minimo: 1, quantidade: 2, reservado: 0 },
    ], fotos: [geral], pendencias_foto: [{ variante_id: variante.id }] });
    const conhecidas = new Map(lista.pendencias_foto?.map((p) => [p.variante_id, true]));
    const ler = async () => (await fotosDasVariantes(banco(), lista.linhas, lista.fotos ?? [], conhecidas))(variante);
    expect(await ler()).toMatchObject({ url: null, aviso: "variante sem foto própria" });
    conhecidas.set(variante.id, false);
    expect(await ler()).toEqual({ url: "geral", ilustracao: true });
    conhecidas.clear();
    expect(await ler()).toMatchObject({ url: null, aviso: "foto indisponível" });
    lista.fotos = [];
    expect(await ler()).toEqual({ url: null, ilustracao: false });
  });
});
