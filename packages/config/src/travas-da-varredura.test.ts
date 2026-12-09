// As travas da varredura das telas (scripts/travas-da-varredura.mjs), as da ronda só de leitura de 01/12/2026
// (ORA-VALIDAR-SITE-03DEZ, seção 9, item 6) e, desde 02/12, as das telas que gravam o acesso ao cliente. As rotas que
// fazem algo ao abrir ficam fora da varredura e bloqueadas no navegador, inclusive no pré-carregamento, e todo pedido que
// não é GET nem HEAD depois do login é abortado. Sem navegador e sem rede: só as decisões, e a ligação delas no varredor.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

type Pedido = { endereco: string; metodo: string; preCarga: boolean; logado: boolean };
type Travas = {
  foraDaVarredura: (endereco: string) => boolean;
  destinoDoPedido: (pedido: Pedido) => "bloquear" | "recusar" | "abortar" | "seguir";
  molde: (endereco: string) => string;
  moldeDoPedido: (endereco: string) => string;
};
// Os scripts são JavaScript da raiz, fora do pacote: importados pelo caminho, com o tipo declarado aqui.
const script = (nome: string) => fileURLToPath(new URL(`../../../scripts/${nome}`, import.meta.url));
const { foraDaVarredura, destinoDoPedido, molde, moldeDoPedido }: Travas = await import(script("travas-da-varredura.mjs"));

const ID = "0b9e4a52-5d1c-4c38-9f0e-2a7d6c1e8f43";
const PROIBIDAS = [
  "/vender", "/vender/", "/vender?produto=1", "/reservas-do-site", "/reservas-do-site?pedido=7", "/connect", "/connect/linha",
  `/connect/linha/${ID}`, "/conta", "/conta/seguranca", "/conta/avisos", `/notas/${ID}/emitir`, `/notas/${ID}/emitir?volta=1`,
  // As telas que leem a ficha do cliente pelo cliente_ficha, que grava o acesso: a ficha (o id também em maiúsculas, como
  // no ehUuid do site), os dados do titular e a "Nova OS" com o cliente, com o filtro em qualquer posição.
  `/clientes/${ID}`, `/clientes/${ID}/`, `/clientes/${ID}?ok=salvo`, `/clientes/${ID.toUpperCase()}`, `/clientes/${ID}/titular`,
  `/assistencia/nova?cliente=${ID}`, `/assistencia/nova/?cliente=${ID}`, `/assistencia/nova?erro=sem_whatsapp&cliente=${ID}`,
];
// Vizinhas das proibidas que a varredura continua visitando (as da ronda de 01/12 entre elas).
const LIVRES = [
  "/inicio", "/vendas", `/vendas/${ID}`, "/contas-a-pagar", "/notas", "/notas/conciliacao", `/notas/${ID}`,
  `/notas/${ID}/documentos`, "/caixa", "/clientes", "/catalogo?pendentes=1", "/pagamentos/extratos/importar",
  // As outras telas de clientes e da assistência, e a "Nova OS" sem o cliente (ela só manda buscá-lo).
  "/clientes/novo", "/clientes/duplicados", "/clientes/segmentos", "/clientes?pagina=2", "/assistencia", `/assistencia/${ID}`,
  "/assistencia/nova", "/assistencia/nova?erro=sem_whatsapp", "/assistencia/relatorios", "/assistencia/nova?xcliente=1",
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
  const pedido = (endereco: string, extra: Partial<Pedido> = {}): Pedido => ({ endereco, metodo: "GET", preCarga: false, logado: true, ...extra });

  it("bloqueia a rota proibida de qualquer jeito: endereço, pré-carregamento, outro método e antes do login", () => {
    for (const endereco of PROIBIDAS) {
      for (const extra of [{}, { preCarga: true }, { metodo: "HEAD" }, { metodo: "POST" }, { logado: false }]) {
        expect(destinoDoPedido(pedido(endereco, extra))).toBe("bloquear");
      }
    }
    // O pedido do navegador que troca de tela sem recarregar leva o filtro _rsc, e continua bloqueado.
    expect(destinoDoPedido(pedido(`/clientes/${ID}?_rsc=1x2y3`))).toBe("bloquear");
    expect(destinoDoPedido(pedido(`/assistencia/nova?cliente=${ID}&_rsc=1x2y3`))).toBe("bloquear");
  });

  it("deixa ler as vizinhas das proibidas, com e sem filtros", () => {
    for (const endereco of LIVRES) expect(destinoDoPedido(pedido(endereco))).toBe("seguir");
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
      for (const endereco of ["/inicio", `/vendas/${ID}`, "/clientes?busca=1", "/api/pendencias", "/entrar", "/escolher-loja", "/rest/v1/rpc/qualquer"]) {
        expect(destinoDoPedido(pedido(endereco, { metodo }))).toBe("abortar");
      }
    }
  });

  it("antes do login, só deixa passar o envio do próprio login (a senha e a loja)", () => {
    expect(destinoDoPedido(pedido("/entrar", { metodo: "POST", logado: false }))).toBe("seguir");
    expect(destinoDoPedido(pedido("/escolher-loja", { metodo: "POST", logado: false }))).toBe("seguir");
    expect(destinoDoPedido(pedido("/entrar?volta=%2Finicio", { metodo: "POST", logado: false }))).toBe("seguir");
    expect(destinoDoPedido(pedido("/inicio", { metodo: "POST", logado: false }))).toBe("abortar");
    expect(destinoDoPedido(pedido("/entrarx", { metodo: "POST", logado: false }))).toBe("abortar");
  });

  it("conta as rotas pelo molde, com os ids trocados por :id, e a Nova OS pelo filtro do cliente", () => {
    expect(molde(`/notas/${ID}/emitir?volta=1`)).toBe("/notas/:id/emitir");
    expect(moldeDoPedido(`/clientes/${ID.toUpperCase()}/titular`)).toBe("/clientes/:id/titular");
    expect(moldeDoPedido(`/assistencia/nova?erro=x&cliente=${ID}`)).toBe("/assistencia/nova?cliente=:id");
    expect(moldeDoPedido("/assistencia/nova?erro=x")).toBe("/assistencia/nova");
  });

  it("o varredor usa estas travas, sem service worker e sem seguir salto de redirecionamento, e sai com erro", () => {
    const varredor = readFileSync(script("varrer-telas.mjs"), "utf8");
    expect(varredor).toContain('from "./travas-da-varredura.mjs"');
    expect(varredor).toContain('serviceWorkers: "block"');
    expect(varredor).toContain("foraDaVarredura(sem)");
    expect(varredor).toMatch(/destinoDoPedido\(\{ endereco, metodo: pedido\.method\(\)/);
    expect(varredor).toContain("const endereco = pathname + search;");
    expect(varredor).toContain("destinoDoPedido({ endereco: enderecoDoSalto");
    expect(varredor).toContain("destinoDoPedido({ endereco: u.pathname + u.search");
    expect(varredor).toContain("rota.fetch({ maxRedirects: 0");
    expect(varredor).toContain("if (abortados.size || escapadas.size) process.exitCode = 1;");
  });
});
