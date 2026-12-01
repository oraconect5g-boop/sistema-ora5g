// As travas da varredura das telas (scripts/travas-da-varredura.mjs), as da ronda só de leitura de 01/12/2026
// (ORA-VALIDAR-SITE-03DEZ, seção 9, item 6). As rotas que fazem algo ao abrir ficam fora da varredura e bloqueadas no
// navegador, inclusive no pré-carregamento, e todo pedido que não é GET nem HEAD depois do login é abortado. Sem
// navegador e sem rede: só as decisões, e a ligação delas no varredor.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

type Pedido = { caminho: string; metodo: string; preCarga: boolean; logado: boolean };
type Travas = {
  foraDaVarredura: (endereco: string) => boolean;
  destinoDoPedido: (pedido: Pedido) => "bloquear" | "recusar" | "abortar" | "seguir";
  molde: (caminho: string) => string;
};
// Os scripts são JavaScript da raiz, fora do pacote: importados pelo caminho, com o tipo declarado aqui.
const script = (nome: string) => fileURLToPath(new URL(`../../../scripts/${nome}`, import.meta.url));
const { foraDaVarredura, destinoDoPedido, molde }: Travas = await import(script("travas-da-varredura.mjs"));

const ID = "0b9e4a52-5d1c-4c38-9f0e-2a7d6c1e8f43";
const PROIBIDAS = [
  "/vender", "/vender/", "/vender?produto=1", "/reservas-do-site", "/reservas-do-site?pedido=7", "/connect", "/connect/linha",
  `/connect/linha/${ID}`, "/conta", "/conta/seguranca", "/conta/avisos", `/notas/${ID}/emitir`, `/notas/${ID}/emitir?volta=1`,
];
// Vizinhas das proibidas que a varredura continua visitando (as da ronda de 01/12 entre elas).
const LIVRES = [
  "/inicio", "/vendas", `/vendas/${ID}`, "/contas-a-pagar", "/notas", "/notas/conciliacao", `/notas/${ID}`,
  `/notas/${ID}/documentos`, "/caixa", "/clientes", "/catalogo?pendentes=1", "/pagamentos/extratos/importar",
];

describe("a varredura não segue", () => {
  it.each(PROIBIDAS)("a rota proibida %s", (endereco) => expect(foraDaVarredura(endereco)).toBe(true));
  it.each(["/sair", "/entrar", "/escolher-loja", "/relatorios/exportar?mes=2026-11", "/demo/vender", "/api/pendencias", "/vendas/relatorio.csv"])(
    "o endereço que já ficava de fora %s",
    (endereco) => expect(foraDaVarredura(endereco)).toBe(true),
  );
  it.each(LIVRES)("mas visita %s", (endereco) => expect(foraDaVarredura(endereco)).toBe(false));
});

describe("o navegador da varredura", () => {
  const pedido = (caminho: string, extra: Partial<Pedido> = {}): Pedido => ({ caminho, metodo: "GET", preCarga: false, logado: true, ...extra });

  it("bloqueia a rota proibida de qualquer jeito: endereço, pré-carregamento, outro método e antes do login", () => {
    for (const endereco of PROIBIDAS) {
      const caminho = endereco.split("?")[0] ?? endereco;
      for (const extra of [{}, { preCarga: true }, { metodo: "HEAD" }, { metodo: "POST" }, { logado: false }]) {
        expect(destinoDoPedido(pedido(caminho, extra))).toBe("bloquear");
      }
    }
  });

  it("recusa o pré-carregamento das outras telas e deixa a leitura seguir", () => {
    expect(destinoDoPedido(pedido("/vendas", { preCarga: true }))).toBe("recusar");
    for (const caminho of ["/vendas", "/contas-a-pagar", "/notas/conciliacao", "/api/pendencias", "/sair"]) {
      expect(destinoDoPedido(pedido(caminho))).toBe("seguir");
      expect(destinoDoPedido(pedido(caminho, { metodo: "HEAD" }))).toBe("seguir");
    }
  });

  it("depois do login, aborta todo pedido que não é GET nem HEAD, inclusive em /entrar e /escolher-loja", () => {
    for (const metodo of ["POST", "PUT", "PATCH", "DELETE", "OPTIONS"]) {
      for (const caminho of ["/inicio", `/clientes/${ID}`, "/api/pendencias", "/entrar", "/escolher-loja", "/rest/v1/rpc/qualquer"]) {
        expect(destinoDoPedido(pedido(caminho, { metodo }))).toBe("abortar");
      }
    }
  });

  it("antes do login, só deixa passar o envio do próprio login (a senha e a loja)", () => {
    expect(destinoDoPedido(pedido("/entrar", { metodo: "POST", logado: false }))).toBe("seguir");
    expect(destinoDoPedido(pedido("/escolher-loja", { metodo: "POST", logado: false }))).toBe("seguir");
    expect(destinoDoPedido(pedido("/inicio", { metodo: "POST", logado: false }))).toBe("abortar");
    expect(destinoDoPedido(pedido("/entrarx", { metodo: "POST", logado: false }))).toBe("abortar");
  });

  it("conta as rotas pelo molde, com os ids trocados por :id", () => {
    expect(molde(`/notas/${ID}/emitir?volta=1`)).toBe("/notas/:id/emitir");
  });

  it("o varredor usa estas travas, sem service worker e sem seguir salto de redirecionamento, e sai com erro", () => {
    const varredor = readFileSync(script("varrer-telas.mjs"), "utf8");
    expect(varredor).toContain('from "./travas-da-varredura.mjs"');
    expect(varredor).toContain('serviceWorkers: "block"');
    expect(varredor).toContain("foraDaVarredura(sem)");
    expect(varredor).toMatch(/destinoDoPedido\(\{ caminho, metodo: pedido\.method\(\)/);
    expect(varredor).toContain("rota.fetch({ maxRedirects: 0");
    expect(varredor).toContain("if (abortados.size || escapadas.size) process.exitCode = 1;");
  });
});
