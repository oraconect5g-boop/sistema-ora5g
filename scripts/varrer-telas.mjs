#!/usr/bin/env node
// Varredura das telas com login no site no ar (o pedido do proprietário de 20/11/2026: "quero que todas as funcionalidades
// do sistema funcionem"). Entra com uma conta de teste num celular de 360 px e visita, só lendo, toda tela que os links
// alcançam a partir do Início, até a profundidade dada: o menu (a lista do "Mais"), os atalhos, os cartões e os links de
// cada tela. Em cada uma, anota o que não funciona: a resposta de erro do servidor, a página de erro ou de "não
// encontrada", os avisos de falha ou de indisponível que a tela mostra e os erros do navegador. Não envia formulário
// nenhum. No fim, sai.
//
// As travas são as da ronda só de leitura de 01/12/2026 e, desde 02/12, as das telas que gravam o acesso ao cliente
// (scripts/travas-da-varredura.mjs):
// - nenhum pedido a /vender, /reservas-do-site, /connect, /conta, "Dados para emitir" (/notas/<id>/emitir), à ficha do
//   cliente (/clientes/<id>, com os dados do titular) ou à "Nova OS" com o cliente (/assistencia/nova?cliente=<id>) sai
//   do navegador, nem o do pré-carregamento, nem o do redirecionamento de uma navegação, e o pré-carregamento de qualquer
//   tela é recusado;
// - depois do login, todo pedido que não é GET nem HEAD é abortado e contado (antes, só passa o envio do próprio login);
// - o service worker do site fica bloqueado, porque o que passa por ele escapa das travas;
// - uma rede de segurança anota o que chegou ao site apesar delas: o segundo salto de uma cadeia de redirecionamentos, ou
//   o salto de um pedido que não é navegação, que o Playwright não passa pela rota.
// O JSON traz as rotas bloqueadas (bloqueadas), os pedidos abortados (abortados) e o que escapou (escapadas). Se abortou
// ou escapou algum, a varredura sai com erro (código 1).
//
// Espera PAUSA_MS entre uma tela e outra: o banco de teste é pequeno (o plano Micro do Supabase; seção 4.13 de
// docs/operacao/DESEMPENHO_NO_CELULAR.md). Não rode duas varreduras da mesma conta ao mesmo tempo: o /sair do fim encerra
// todas as sessões dela.
//
// As contas vêm do arquivo protegido do servidor (~/homologacao/contas-de-teste.txt, permissão 600). O script não imprime
// e-mail nem senha.
//
// Uso (da raiz): node scripts/varrer-telas.mjs https://ora5g.com.br ~/homologacao/contas-de-teste.txt "Gerente (teste)" \
//                  [loja para quem escolhe] > varredura.json
//                PROFUNDIDADE=2 LIMITE=200 PAUSA_MS=800 node scripts/varrer-telas.mjs ...
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";

import { destinoDoPedido, foraDaVarredura, molde, moldeDoPedido } from "./travas-da-varredura.mjs";

const require = createRequire(new URL("../apps/plataforma/package.json", import.meta.url));
const { chromium } = require("@playwright/test");

const [base, arquivo, nome, loja] = process.argv.slice(2);
if (!base || !arquivo || !nome) {
  console.error('Uso: node scripts/varrer-telas.mjs <endereço base> <arquivo das contas> "<conta>" [loja]');
  process.exit(1);
}
const url = base.replace(/\/+$/, "");
const PROFUNDIDADE = Number(process.env.PROFUNDIDADE ?? 2);
const LIMITE = Number(process.env.LIMITE ?? 200);
const PAUSA_MS = Number(process.env.PAUSA_MS ?? 800);
const conta = readFileSync(arquivo, "utf8").split("\n").filter((l) => l.trim() && !l.startsWith("#"))
  .map((l) => l.split(" | ").map((c) => c.trim())).find(([n]) => n === nome);
if (!conta) {
  console.error(`A conta ${nome} não está no arquivo.`);
  process.exit(1);
}
const espera = (ms) => new Promise((r) => setTimeout(r, ms));

// Avisos que a tela mostra quando algo não funciona (o texto de cada um vai para a lista, para conferir).
const AVISOS = /não deu para|indisponível|falhou|falha (na|ao|da|de)|tente de novo|tentar de novo|erro inesperado|algo deu errado|sem resposta do banco|não foi possível/i;
// O erro que o navegador dá aos pedidos que as travas barram (abaixo); não conta como erro da tela.
const NOSSO_BLOQUEIO = "ERR_BLOCKED_BY_CLIENT";

const navegador = await chromium.launch();
// Sem service worker: a interceptação do Playwright não vê o que passa por ele (as navegações, no sw.js do site).
const contexto = await navegador.newContext({ viewport: { width: 360, height: 640 }, isMobile: true, hasTouch: true, serviceWorkers: "block" });
const bloqueadas = new Map(); // molde da rota proibida → quantas vezes foi pedida
const abortados = new Map(); // "MÉTODO molde" → quantas vezes
const escapadas = new Map(); // "MÉTODO molde" que chegou ao site apesar das travas → quantas vezes
const doMomento = { abortados: [], escapadas: [] }; // o da tela em visita
let logado = false;
const contar = (mapa, chave) => mapa.set(chave, (mapa.get(chave) ?? 0) + 1);
const barrar = (rota, destino, metodo, endereco) => {
  if (destino === "bloquear") contar(bloqueadas, moldeDoPedido(endereco));
  if (destino === "abortar") {
    const escrita = `${metodo} ${moldeDoPedido(endereco)}`;
    contar(abortados, escrita);
    doMomento.abortados.push(escrita);
  }
  return rota.abort("blockedbyclient");
};
await contexto.route("**/*", async (rota) => {
  const pedido = rota.request();
  const { pathname, search } = new URL(pedido.url());
  const endereco = pathname + search;
  const destino = destinoDoPedido({ endereco, metodo: pedido.method(), preCarga: Boolean(pedido.headers()["next-router-prefetch"]), logado });
  if (destino !== "seguir") return barrar(rota, destino, pedido.method(), endereco);
  if (!pedido.isNavigationRequest()) return rota.continue();
  // O Playwright não passa pela rota os saltos de um redirecionamento (o 3xx do servidor): o navegador seguiria um 307
  // para /vender sem as travas verem. Por isso a navegação é buscada aqui sem seguir o salto, e o salto para rota
  // proibida é barrado. Os outros vão ao navegador, que também os segue fora da rota: um segundo salto para rota proibida
  // só a rede de segurança (abaixo) pega.
  try {
    const resposta = await rota.fetch({ maxRedirects: 0, timeout: 45_000 });
    const salto = resposta.status() >= 300 && resposta.status() < 400 ? resposta.headers().location : undefined;
    const alvo = salto ? new URL(salto, pedido.url()) : null;
    const enderecoDoSalto = alvo ? alvo.pathname + alvo.search : null;
    if (enderecoDoSalto && destinoDoPedido({ endereco: enderecoDoSalto, metodo: "GET", preCarga: false, logado }) === "bloquear") {
      return await barrar(rota, "bloquear", "GET", enderecoDoSalto);
    }
    return await rota.fulfill({ response: resposta });
  } catch {
    return rota.abort("failed").catch(() => undefined);
  }
});
const pagina = await contexto.newPage();
const errosDoNavegador = [];
pagina.on("pageerror", (e) => errosDoNavegador.push(String(e.message).slice(0, 200)));
pagina.on("console", (m) => { if (m.type() === "error" && !m.text().includes(NOSSO_BLOQUEIO)) errosDoNavegador.push(m.text().slice(0, 200)); });
const respostasRuins = [];
pagina.on("response", (r) => {
  const u = new URL(r.url());
  if (r.status() >= 400 && u.origin === url && !u.pathname.startsWith("/_next/static")) respostasRuins.push(`${r.status()} ${u.pathname}${u.search}`);
  // A rede de segurança: resposta do site a rota proibida, ou a escrita depois do login, é pedido que chegou lá apesar das
  // travas. Fica anotado, e a varredura sai com erro.
  if (u.origin === url && destinoDoPedido({ endereco: u.pathname + u.search, metodo: r.request().method(), preCarga: false, logado }) !== "seguir") {
    const escapada = `${r.request().method()} ${moldeDoPedido(u.pathname + u.search)}`;
    contar(escapadas, escapada);
    doMomento.escapadas.push(escapada);
  }
});

const relatorio = { conta: nome, inicio: new Date().toISOString(), fim: null, bloqueadas: {}, abortados: {}, escapadas: {}, telas: [] };
try {
  await pagina.goto(`${url}/entrar`);
  await pagina.getByLabel("E-mail", { exact: true }).fill(conta[1]);
  await pagina.getByLabel("Senha", { exact: true }).fill(conta[2]);
  await pagina.getByRole("button", { name: "Entrar na plataforma" }).click();
  try {
    await pagina.waitForURL(/\/inicio/, { timeout: 15_000 });
  } catch {
    await pagina.getByRole("button", { name: new RegExp((loja ?? "").replace(/[()]/g, "\\$&")) }).click();
    await pagina.waitForURL(/\/inicio/, { timeout: 30_000 });
  }
  logado = true;

  const vistos = new Set();
  let fila = [{ caminho: "/inicio", nivel: 0, de: null }];
  while (fila.length && vistos.size < LIMITE) {
    const { caminho, nivel, de } = fila.shift();
    // O molde do endereço: sem os filtros (?...) e com os ids trocados por :id. De cada molde, bastam 3 endereços (as
    // variações de filtro) ou 2 (as telas de um registro, /vendas/:id).
    const chave = molde(caminho);
    const doMolde = [...vistos].filter((v) => v.molde === chave).length;
    if ([...vistos].some((v) => v.caminho === caminho) || doMolde >= (chave.includes(":id") ? 2 : 3)) continue;
    vistos.add({ caminho, molde: chave });
    errosDoNavegador.length = 0;
    respostasRuins.length = 0;
    doMomento.abortados.length = 0;
    doMomento.escapadas.length = 0;
    const tela = { caminho, nivel, de, status: null, titulo: null, problemas: [] };
    try {
      const resposta = await pagina.goto(`${url}${caminho}`, { waitUntil: "load", timeout: 45_000 });
      tela.status = resposta?.status() ?? null;
      // A rede nunca fica parada (o sino lê as pendências de tempos em tempos): espera só o conteúdo que chega em partes.
      await pagina.waitForLoadState("networkidle", { timeout: 2500 }).catch(() => undefined);
      await espera(800);
      tela.final = new URL(pagina.url()).pathname + new URL(pagina.url()).search;
      tela.titulo = (await pagina.locator("h1").first().textContent({ timeout: 3000 }).catch(() => null))?.trim() ?? null;
      if (tela.status && tela.status >= 400) tela.problemas.push(`resposta ${tela.status}`);
      if (/^Página não encontrada$/.test(tela.titulo ?? "")) tela.problemas.push("página não encontrada");
      const corpo = await pagina.locator("main").first().innerText({ timeout: 3000 }).catch(() => "");
      if (/algo deu errado|erro inesperado/i.test(corpo)) tela.problemas.push("página de erro");
      const avisos = [...new Set(corpo.split("\n").map((l) => l.trim()).filter((l) => AVISOS.test(l)))].slice(0, 6);
      for (const a of avisos) tela.problemas.push(`aviso: ${a.slice(0, 220)}`);
      for (const e of [...new Set(errosDoNavegador)].slice(0, 4)) tela.problemas.push(`navegador: ${e}`);
      for (const r of [...new Set(respostasRuins)].slice(0, 4)) tela.problemas.push(`pedido: ${r}`);
      if (nivel < PROFUNDIDADE) {
        const links = await pagina.$$eval("a[href]", (as) => as.map((a) => a.getAttribute("href")).filter(Boolean));
        for (const href of links) {
          if (!href.startsWith("/") || href.startsWith("//")) continue;
          const sem = href.split("#")[0];
          if (!sem || foraDaVarredura(sem)) continue;
          fila.push({ caminho: sem, nivel: nivel + 1, de: caminho });
        }
      }
    } catch (erro) {
      tela.problemas.push(`não abriu: ${String(erro.message).split("\n")[0].slice(0, 200)}`);
    }
    for (const escrita of new Set(doMomento.abortados)) tela.problemas.push(`escrita abortada: ${escrita}`);
    for (const escapada of new Set(doMomento.escapadas)) tela.problemas.push(`escapou das travas: ${escapada}`);
    relatorio.telas.push(tela);
    process.stderr.write(`${tela.problemas.length ? "×" : "·"} ${caminho}${tela.problemas.length ? ` (${tela.problemas.length})` : ""}\n`);
    await espera(PAUSA_MS);
  }
} finally {
  await pagina.goto(`${url}/sair`).catch(() => undefined);
  await navegador.close();
}
relatorio.fim = new Date().toISOString();
relatorio.bloqueadas = Object.fromEntries(bloqueadas);
relatorio.abortados = Object.fromEntries(abortados);
relatorio.escapadas = Object.fromEntries(escapadas);
console.log(JSON.stringify(relatorio, null, 1));
const total = (mapa) => [...mapa.values()].reduce((soma, vezes) => soma + vezes, 0);
if (abortados.size) process.stderr.write(`× ${total(abortados)} pedido(s) que gravariam, abortado(s) pelas travas: ${[...abortados.keys()].join(", ")}\n`);
if (escapadas.size) process.stderr.write(`× ${total(escapadas)} pedido(s) chegaram ao site apesar das travas: ${[...escapadas.keys()].join(", ")}\n`);
if (abortados.size || escapadas.size) process.exitCode = 1;
