// Título principal em TODA tela real (aceite de 08 e 09/12/2026). O axe, rodado no site compilado, achou telas sem h1
// (regra page-has-heading-one) em quatro lotes: 13 + 27 + 23 + 1 estados, quase todos um <MoldeReal> com só um <Aviso>
// (sem permissão, não encontrado, módulo desligado). Quem usa leitor de tela pula de título em título para saber onde
// está: a tela sem h1 não diz o próprio nome. Todas foram corrigidas, mas o CI não roda o axe; este teste lê os arquivos
// das telas e confere a regra em cada bloco <MoldeReal>…</MoldeReal>, para que uma tela nova não volte ao aviso sem
// título. O conserto da casa é o título da tela normal antes do aviso: <TituloPagina titulo="Vender" /> (app/vender/page.tsx).
//
// Conta como título principal uma etiqueta no NÍVEL DE CIMA dos filhos do molde, fora de chaves e de comentários (os
// atributos do molde não são filhos; o molde auto-fechado não tem filhos):
//   <TituloPagina …>                o título das telas (componentes/ui.tsx), que desenha o h1;
//   <h1 …>                          o h1 escrito à mão;
//   <… nivelDoTitulo={1} titulo=…>  o Cartao ou o EstadoVazio que é a página inteira (sem titulo=, o Cartao não desenha h1);
//   <Componente …>                  um componente (inicial maiúscula) de fora das rotas (page, layout, loading, error e
//                                   not-found) em que todo return devolve JSX com uma das três fontes acima no nível de
//                                   cima (ex.: CabecalhoConnect);
//   {constante}                     filha do molde (não valor de atributo): a "const constante = <…>" declarada mais perto
//                                   antes do bloco (sem nenhuma antes, a primeira do arquivo), com uma das fontes acima no
//                                   nível de cima dela (ex.: o cabeçalho do financeiro).
// O que vai entre chaves ({ok && …}, {ok ? … : …}, {lista.map(…)}, {"texto"}) não conta: só às vezes aparece. Nem o
// ternário com um título em cada ramo: o conserto é pôr o título fora da condição.
//
// Fica de fora: as telas sem o MoldeReal (entrar, loja online, conta e subtelas, escolher-loja, saúde, a raiz "/", erro
// e não encontrado). A leitura é do texto, não da árvore do TypeScript. Ainda passam sem título: o componente ou a
// constante de mesmo nome que outro com título (o nome não segue o import nem o escopo), o molde importado com outro
// nome, o return entre chaves (if (x) { return … }), a constante ou o return sem ";" (o valor vai até o fim da função),
// parênteses ou chaves sem par num texto, o título num atributo entre aspas simples e o "/*" dentro de uma string, que
// confunde a retirada dos comentários. Barram à toa: o componente que só usa outro com título, o componente auxiliar
// definido no próprio page.tsx, a constante que só usa outra, o titulo= por {...espalhado} e o ";" no texto de uma
// constante sem parênteses. Sem as correções de 08 e 09/12, este teste aponta 63 blocos.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const src = new URL(".", import.meta.url).pathname;

type Arquivo = { nome: string; texto: string };
/** Um bloco do molde; `filhos` é o nível de cima do que vem entre a etiqueta de abertura e o fecho. */
type Bloco = { onde: string; arquivo: Arquivo; em: number; filhos: string };

/** Todos os .tsx de uma pasta, fora a demonstração (sem login, não usa o molde real) e os testes. */
const tsx = (pasta: string): string[] => readdirSync(pasta, { withFileTypes: true }).flatMap((e) => {
  if (e.isDirectory()) return e.name === "demo" ? [] : tsx(join(pasta, e.name));
  return e.name.endsWith(".tsx") && !e.name.endsWith(".test.tsx") ? [join(pasta, e.name)] : [];
});

/** O texto sem os comentários, com as linhas no mesmo lugar: um título citado num comentário não é título. */
const semComentarios = (texto: string) => texto
  .replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, " "))
  .replace(/(^|\s)\/\/.*$/gm, (c) => c.replace(/[^\n]/g, " "));

const linha = (texto: string, em: number) => texto.slice(0, em).split("\n").length;

/**
 * O nível de cima de um trecho: o que vai entre chaves vira "{}" ({ok && …}, {ok ? … : …}, {lista.map(…)}, {"texto"},
 * prop={…}), menos a chave de uma palavra só, que fica como está ({1}, {cabecalho}).
 */
const nivelDeCima = (trecho: string) => {
  let saida = "";
  let fundo = 0;
  let abriu = 0;
  for (let p = 0; p < trecho.length; p++) {
    const c = trecho.charAt(p);
    if (c === "{") {
      if (fundo === 0) abriu = p;
      fundo++;
    } else if (c === "}" && fundo > 0) { // uma chave solta num texto do nível de cima (titulo="Chave }") é texto
      fundo--;
      if (fundo === 0) saida += /^\{\s*\w+\s*\}$/.test(trecho.slice(abriu, p + 1)) ? trecho.slice(abriu, p + 1) : "{}";
    } else if (fundo === 0) saida += c;
  }
  return saida;
};

/** As etiquetas de abertura de um trecho já no nível de cima: o nome e os atributos (um ">" entre aspas duplas não fecha). */
const ETIQUETA = /<([A-Za-z]\w*)((?:[^<>"]|"[^"]*")*)>/g;

/** A etiqueta desenha o h1: o TituloPagina, o h1 à mão, a de nivelDoTitulo={1} com titulo=, ou um componente com título. */
const desenhaH1 = (nome: string, atributos: string, comTitulo: Set<string>) => nome === "TituloPagina" || nome === "h1" || (/^[A-Z]/.test(nome) && comTitulo.has(nome))
  || (/(?<![\w-])nivelDoTitulo=\{\s*1\s*\}/.test(atributos) && /(?<![\w-])titulo=/.test(atributos));

/** O trecho, já no nível de cima, tem uma etiqueta que desenha o h1. */
const temFonte = (deCima: string, comTitulo: Set<string>) => [...deCima.matchAll(ETIQUETA)].some(([, nome = "", atributos = ""]) => desenhaH1(nome, atributos, comTitulo));

/** O valor é JSX (começa por "<", talvez entre parênteses; "ok ? <…> : null" não é) com uma fonte no nível de cima. */
const jsxComFonte = (valor: string, comTitulo: Set<string>) => /^[\s(]*</.test(valor) && temFonte(nivelDeCima(valor), comTitulo);

/** Onde termina o valor que começa em `inicio`: no primeiro ";" fora de parênteses, colchetes e chaves (ou no fim do bloco). */
const fimDoValor = (texto: string, inicio: number) => {
  let fundo = 0;
  for (let p = inicio; p < texto.length; p++) {
    const c = texto.charAt(p);
    if ("([{".includes(c)) fundo++;
    else if (")]}".includes(c) && --fundo < 0) return p;
    else if (c === ";" && fundo === 0) return p;
  }
  return texto.length;
};

/** Onde começa a definição de um componente: function ou const no começo da linha (as de dentro de outra não contam). */
const DEFINICAO = /^(?:export\s+)?(?:default\s+)?(?:async\s+)?function\s+(\w+)|^(?:export\s+)?const\s+(\w+)\s*(?::[^=]+)?=/gm;
/** Os arquivos das rotas: as funções deles (Vender, Notas…) nunca são etiqueta de outra tela. */
const DA_ROTA = /(^|\/)(page|layout|loading|error|not-found)\.tsx$/;

/**
 * O que a definição devolve: o valor de cada return do corpo dela (fundo 1) e o JSX da flecha dela (fundo 0). O fundo
 * conta parênteses, colchetes e chaves: os return de funções de dentro (lista.map(…)) e de blocos (if { … }) ficam fora.
 */
const devolvidos = (definicao: string) => {
  let fundo = 0;
  let p = 0;
  return [...definicao.matchAll(/\breturn\b|=>(?=[\s(]*<)/g)].flatMap(({ 0: palavra, index: em }) => {
    for (; p < em; p++) fundo += "([{".includes(definicao.charAt(p)) ? 1 : ")]}".includes(definicao.charAt(p)) ? -1 : 0;
    const inicio = em + palavra.length;
    return fundo === (palavra === "=>" ? 0 : 1) ? [definicao.slice(inicio, fimDoValor(definicao, inicio))] : [];
  });
};

/** Os componentes que desenham o h1: os de fora das rotas em que todo valor devolvido é JSX com uma fonte direta no nível de cima. */
const componentesComTitulo = (arquivos: Arquivo[]) => new Set(arquivos.filter((a) => !DA_ROTA.test(a.nome)).flatMap(({ texto }) => {
  const definicoes = [...texto.matchAll(DEFINICAO)];
  return definicoes.filter((d, k) => {
    const valores = devolvidos(texto.slice(d.index, definicoes[k + 1]?.index));
    return valores.length > 0 && valores.every((v) => jsxComFonte(v, new Set()));
  }).map((d) => d[1] ?? d[2] ?? "");
}));

/** O valor da constante `nome` que vale no ponto `em`: a última declarada antes dele no arquivo (ou a primeira dele). */
const valorDaConstante = (texto: string, nome: string, em: number) => {
  const declaracoes = [...texto.matchAll(new RegExp(`\\bconst\\s+${nome}\\s*(?::[^=]+)?=`, "g"))];
  const d = declaracoes.filter((m) => m.index < em).at(-1) ?? declaracoes[0];
  return d === undefined ? "" : texto.slice(d.index + d[0].length, fimDoValor(texto, d.index + d[0].length));
};

/**
 * Os blocos <MoldeReal …>…</MoldeReal> de uma tela. A etiqueta de abertura (atributos entre aspas ou entre chaves de um
 * nível) não é filho; o molde auto-fechado (<MoldeReal … />), o sem fecho e o de abertura que não se lê ficam sem filhos.
 */
const blocosDe = (arquivo: Arquivo): Bloco[] => [...arquivo.texto.matchAll(/<MoldeReal(?=[\s>/])/g)].map(({ index: em }) => {
  const [abertura = ""] = /^<MoldeReal(?:[^<>"{}]|"[^"]*"|\{[^{}]*\})*>/.exec(arquivo.texto.slice(em)) ?? [];
  const fecho = abertura === "" || abertura.endsWith("/>") ? -1 : arquivo.texto.indexOf("</MoldeReal>", em);
  return { onde: `${arquivo.nome}:${linha(arquivo.texto, em)}`, arquivo, em, filhos: fecho < 0 ? "" : nivelDeCima(arquivo.texto.slice(em + abertura.length, fecho)) };
});

/** O bloco desenha o h1: uma fonte no nível de cima dos filhos, ou uma {constante} inteira ali cujo valor tem uma. */
const temTitulo = (bloco: Bloco, comTitulo: Set<string>) => temFonte(bloco.filhos, comTitulo)
  || [...bloco.filhos.matchAll(/(?<!=)\{\s*([A-Za-z_]\w*)\s*\}/g)].some(([, nome = ""]) => jsxComFonte(valorDaConstante(bloco.arquivo.texto, nome, bloco.em), comTitulo));

/** Os blocos sem título principal, como "caminho:linha". */
const semTitulo = (telas: Arquivo[], comTitulo: Set<string>) => telas.flatMap(blocosDe).filter((b) => !temTitulo(b, comTitulo)).map((b) => b.onde);

const arquivos: Arquivo[] = tsx(src).sort().map((caminho) => ({ nome: caminho.slice(src.length), texto: semComentarios(readFileSync(caminho, "utf8")) }));
const telas = arquivos.filter((a) => a.nome.startsWith("app/"));
const comTitulo = componentesComTitulo(arquivos);

describe("os arquivos em que a regra se apoia", () => {
  it("o teste enxerga os blocos das telas (se a contagem cair, a leitura quebrou), todos com começo, fim e filhos", () => {
    const blocos = telas.flatMap(blocosDe);
    // 171 em 09/12/2026: a folga é de 6 blocos
    expect(blocos.length).toBeGreaterThanOrEqual(165);
    expect(blocos.filter((b) => b.filhos === "").map((b) => b.onde)).toEqual([]);
  });

  it("o TituloPagina e o CabecalhoConnect desenham o h1; o Aviso, o Cartao, o EstadoVazio e as funções das rotas, não", () => {
    expect(["TituloPagina", "CabecalhoConnect"].filter((nome) => !comTitulo.has(nome))).toEqual([]);
    // Vender é a função de app/vender/page.tsx: tem o TituloPagina, mas nenhuma tela a usa como etiqueta
    expect(["Aviso", "Cartao", "EstadoVazio", "Vender"].filter((nome) => comTitulo.has(nome))).toEqual([]);
  });
});

describe("toda tela real tem título principal", () => {
  it("cada bloco <MoldeReal>…</MoldeReal> desenha um h1", () => {
    expect(semTitulo(telas, comTitulo)).toEqual([]);
  });
});

describe("a regra, em casos de mesa", () => {
  // Um ui.tsx de mentira com o Aviso colado no TituloPagina: cada componente vale pelo próprio pedaço, não pelo arquivo.
  const ui: Arquivo = {
    nome: "componentes/ui.tsx",
    texto: [
      'export function Aviso({ children }) { return <div role="note">{children}</div>; }',
      "export function TituloPagina({ titulo }) { return <h1>{titulo}</h1>; }",
      'export function Cartao({ titulo, nivelDoTitulo = 2 }) { const Titulo = nivelDoTitulo === 1 ? "h1" : "h2"; return <Titulo>{titulo}</Titulo>; }',
    ].join("\n"),
  };
  const cabecalhos: Arquivo = {
    nome: "app/caixa/cabecalhos.tsx",
    texto: [
      'export function CabecalhoDoCaixa() {\n  return <TituloPagina titulo="Caixa" />;\n}',
      'export const CabecalhoEmFlecha = () => (\n  <TituloPagina titulo="Caixa" />\n);',
      // às vezes devolve só o aviso: não é um componente com título
      'export function CabecalhoComAviso({ turno }) {\n  if (!turno) return <Aviso tom="aviso">Sem turno.</Aviso>;\n  return <TituloPagina titulo="Caixa" />;\n}',
      'export const CabecalhoEmBloco = () => {\n  return <TituloPagina titulo="Caixa" />;\n};',
      // sem return nem flecha com JSX: o teste não sabe o que ele desenha
      'export const CabecalhoPreguicoso = dynamic(() => import("./CabecalhoDoCaixa"));',
      // inicial minúscula, com nome de etiqueta do HTML: <header> continua sendo a etiqueta do HTML
      'export function header() {\n  return <h1>Caixa</h1>;\n}',
    ].join("\n"),
  };
  /** Os blocos sem título de uma tela de mentira: `antes` fica na linha 2 e o molde, com o `miolo`, na linha 3. */
  const infratores = (miolo: string, antes = "") => {
    const tela = { nome: "app/caixa/page.tsx", texto: semComentarios(`export default function Caixa() {\n  ${antes}\n  return <MoldeReal sessao={sessao}>${miolo}</MoldeReal>;\n}\n`) };
    return semTitulo([tela], componentesComTitulo([ui, cabecalhos, tela]));
  };
  const aviso = '<Aviso tom="aviso">Seu papel não abre o caixa.</Aviso>';
  const titulo = '<TituloPagina titulo="Caixa" />';
  /** Uma função de dentro com uma constante de mesmo nome: vale a declarada mais perto antes do bloco. */
  const resumo = (valor: string) => `function Resumo() { const cabecalho = ${valor}; return cabecalho; }`;

  it.each([
    { caso: "só o aviso, vizinho do TituloPagina", miolo: aviso, antes: "" },
    // a vizinha tem o título: o valor da constante acaba no próprio ";", não vai até o fim do arquivo
    { caso: "constante sem título, vizinha de outra", miolo: `{cabecalho}${aviso}`, antes: 'const cabecalho = <p>Caixa</p>; const resumo = <TituloPagina titulo="Resumo" />;' },
    { caso: "a constante mais perto antes do bloco não tem título", miolo: `{cabecalho}${aviso}`, antes: `${resumo(titulo)} const cabecalho = <p>Caixa</p>;` },
    { caso: "o cartão comum, que desenha h2", miolo: '<Cartao titulo="Caixa">Abra o turno.</Cartao>', antes: "" },
    { caso: "o cartão de nível 2", miolo: '<Cartao nivelDoTitulo={2} titulo="Caixa">Abra o turno.</Cartao>', antes: "" },
    { caso: "o cartão de nível 1 sem titulo", miolo: `<Cartao nivelDoTitulo={1}>${aviso}</Cartao>`, antes: "" },
    { caso: "o título só dentro de um comentário", miolo: `{/* ${titulo} */}${aviso}`, antes: "" },
    { caso: "o título só dentro de uma string", miolo: `<Aviso tom="aviso">{'${titulo}'}</Aviso>`, antes: "" },
    { caso: "o título só num {condição && …}", miolo: `{turno && ${titulo}}${aviso}`, antes: "" },
    { caso: "o título num ramo só do ternário", miolo: `{turno ? ${titulo} : ${aviso}}`, antes: "" },
    { caso: "um título em cada ramo do ternário (o conserto é tirá-lo da condição)", miolo: `{turno ? ${titulo} : <TituloPagina titulo="Sem turno" />}${aviso}`, antes: "" },
    { caso: "a constante com o título num ternário", miolo: `{cabecalho}${aviso}`, antes: `const cabecalho = turno ? ${titulo} : null;` },
    { caso: "o componente que às vezes devolve só o aviso", miolo: `<CabecalhoComAviso turno={turno} />${aviso}`, antes: "" },
    { caso: "o componente preguiçoso (dynamic), sem return", miolo: `<CabecalhoPreguicoso />${aviso}`, antes: "" },
    { caso: "a etiqueta do HTML com o nome de uma função minúscula que desenha h1", miolo: `<header className="mb-4">${aviso}</header>`, antes: "" },
    { caso: "um atributo que só termina em nivelDoTitulo", miolo: '<Cartao data-nivelDoTitulo={1} titulo="Caixa">Abra o turno.</Cartao>', antes: "" },
    { caso: "o cartão de nível 1 só com subtitulo", miolo: `<Cartao nivelDoTitulo={1} subtitulo="Abra o turno.">${aviso}</Cartao>`, antes: "" },
    { caso: "o título só dentro de um atributo entre aspas", miolo: '<Aviso tom="aviso" texto="<TituloPagina />">Seu papel não abre o caixa.</Aviso>', antes: "" },
    { caso: "o título num {condição && …} depois de uma chave solta num texto", miolo: `<Aviso tom="aviso" titulo="Chave }">Sem turno.</Aviso>{turno && ${titulo}}`, antes: "" },
    { caso: "a constante com título só num atributo de uma etiqueta, que não é filho", miolo: `<Recolhivel resumo={cabecalho}>${aviso}</Recolhivel>`, antes: `const cabecalho = ${titulo};` },
  ])("sem título: $caso", ({ miolo, antes }) => {
    expect(infratores(miolo, antes)).toEqual(["app/caixa/page.tsx:3"]);
  });

  // aqui o bloco sem título é o da linha 2; o da linha 3 tem o título
  it.each([
    { caso: "o molde auto-fechado, que não tem filhos", antes: `if (!turno) return <MoldeReal sessao={sessao} children={${aviso}} />;` },
    { caso: "a {constante} com título só no texto de um atributo do molde", antes: `const cabecalho = ${titulo}; if (!turno) return <MoldeReal sessao={sessao} rotulo="{cabecalho}">${aviso}</MoldeReal>;` },
    { caso: "a constante com título só num atributo do molde, que não é filho", antes: `const cabecalho = ${titulo}; if (!turno) return <MoldeReal sessao={sessao} cabecalho={cabecalho}>${aviso}</MoldeReal>;` },
  ])("sem título: $caso", ({ antes }) => {
    expect(infratores(titulo, antes)).toEqual(["app/caixa/page.tsx:2"]);
  });

  it.each([
    { caso: "o TituloPagina antes do aviso", miolo: `${titulo}${aviso}`, antes: "" },
    { caso: "o h1 escrito à mão", miolo: `<h1 className="text-2xl">Caixa</h1>${aviso}`, antes: "" },
    { caso: "o molde sem título só num comentário, que não é bloco", miolo: titulo, antes: `/* if (!turno) return <MoldeReal sessao={sessao}>${aviso}</MoldeReal>; */` },
    { caso: "o título fora da condição, só o aviso dentro dela", miolo: `${titulo}{!turno && ${aviso}}`, antes: "" },
    { caso: "constante do arquivo com TituloPagina", miolo: `{cabecalho}${aviso}`, antes: `const cabecalho = (<>${titulo}</>);` },
    { caso: "a constante mais perto antes do bloco tem título", miolo: `{cabecalho}${aviso}`, antes: `${resumo("<p>Resumo</p>")} const cabecalho = ${titulo};` },
    { caso: "componente que desenha o TituloPagina", miolo: `<CabecalhoDoCaixa />${aviso}`, antes: "" },
    { caso: "componente em flecha que desenha o TituloPagina", miolo: `<CabecalhoEmFlecha />${aviso}`, antes: "" },
    { caso: "o cartão que é a página inteira", miolo: '<Cartao nivelDoTitulo={1} titulo="Caixa">Abra o turno.</Cartao>', antes: "" },
    { caso: "componente em flecha com corpo em bloco", miolo: `<CabecalhoEmBloco />${aviso}`, antes: "" },
    { caso: "o título com uma chave solta no texto dele", miolo: `<TituloPagina titulo="Chave }" />${aviso}`, antes: "" },
    { caso: "um endereço com // num atributo, antes do título na mesma linha", miolo: `<a href="https://ora5g.com.br">Site</a>${titulo}${aviso}`, antes: "" },
    { caso: "a constante com \";\" dentro de chaves", miolo: `{cabecalho}${aviso}`, antes: 'const cabecalho = <TituloPagina titulo={["Caixa", turno].join("; ")} />;' },
  ])("com título: $caso", ({ miolo, antes }) => {
    expect(infratores(miolo, antes)).toEqual([]);
  });

  it("com título: a constante declarada depois da tela, no fim do arquivo", () => {
    const tela = { nome: "app/caixa/page.tsx", texto: `export default function Caixa() {\n  return <MoldeReal sessao={sessao}>{cabecalho}${aviso}</MoldeReal>;\n}\nconst cabecalho = ${titulo};\n` };
    expect(semTitulo([tela], new Set())).toEqual([]);
  });

  it("a abertura do molde que não se lê (chave dentro de chave) é apontada, não some calada", () => {
    const tela = { nome: "app/caixa/page.tsx", texto: `export default function Caixa() {\n  return <MoldeReal sessao={{ ...sessao }}>${titulo}</MoldeReal>;\n}\n` };
    expect(blocosDe(tela).map((b) => b.filhos)).toEqual([""]);
    expect(semTitulo([tela], new Set())).toEqual(["app/caixa/page.tsx:2"]);
  });

  it("a função de uma rota (page, layout, loading, error, not-found) não é componente com título; a mesma fora delas é", () => {
    const tela = `export default function Tela() {\n  return ${titulo};\n}\n`;
    const rotas = ["page", "layout", "loading", "error", "not-found"].map((rota) => ({ nome: `app/caixa/${rota}.tsx`, texto: tela }));
    expect([...componentesComTitulo(rotas)]).toEqual([]);
    expect([...componentesComTitulo([{ nome: "app/caixa/Tela.tsx", texto: tela }])]).toEqual(["Tela"]);
  });
});
