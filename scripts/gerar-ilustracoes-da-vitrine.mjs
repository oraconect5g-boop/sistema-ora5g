// Gera as imagens paradas da vitrine V6 a partir do código 3D. Os aparelhos são ilustrações próprias;
// o globo usa as texturas originais locais, com créditos em docs/aceite/ONLINE-j.md.
//   - os dois aparelhos (src/componentes/vitrine/movimento/aparelhos-3d.ts), na pose em que o 3D começa: elas ficam por
//     baixo do 3D e aparecem sozinhas sem WebGL, com movimento reduzido, sem JavaScript, no topo da loja e nos cartões;
//   - o globo parado (movimento/globo.ts), na posição do topo da home e sem pontos (os pontos parados são o SVG da página).
// O Vite junta o TypeScript num script só, e o Chromium do Playwright desenha com WebGL por software (SwiftShader).
// Uso: node scripts/gerar-ilustracoes-da-vitrine.mjs [--somente-globo] (grava em apps/plataforma/public/vitrine/)
import { writeFileSync } from "node:fs";
import { join } from "node:path";

import { chromium } from "@playwright/test";
import { build } from "vite";

const PLATAFORMA = join(import.meta.dirname, "..", "apps", "plataforma");
const MOVIMENTO = join(PLATAFORMA, "src", "componentes", "vitrine", "movimento");
const PUBLICO = join(PLATAFORMA, "public", "vitrine");

async function juntar(arquivo, nome) {
  const saida = await build({
    configFile: false,
    publicDir: false,
    logLevel: "warn",
    build: { write: false, minify: false, lib: { entry: join(MOVIMENTO, arquivo), formats: ["iife"], name: nome } },
  });
  return (Array.isArray(saida) ? saida[0] : saida).output[0].code;
}

const somenteGlobo = process.argv.includes("--somente-globo");
const aparelhos = somenteGlobo ? null : await juntar("aparelhos-3d.ts", "Aparelhos");
const globo = await juntar("globo.ts", "Globo");
const navegador = await chromium.launch({ args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
try {
  function gravar(caminho, dataUrl) {
    if (!dataUrl.startsWith("data:image/webp;base64,")) throw new Error(`${caminho}: o navegador não gerou webp`);
    writeFileSync(join(PUBLICO, caminho), Buffer.from(dataUrl.split(",")[1], "base64"));
    console.log("gravado:", caminho);
  }

  // Os aparelhos: a figura tem o tamanho da imagem (3:2), e o 3D desenha um quadro no tempo 0 (giro -0,46, sem o balanço).
  // No código o modelo do celular se chama "poco"; o arquivo leva o nome da seção.
  for (const [modelo, nome] of somenteGlobo ? [] : [["iphone", "iphone"], ["poco", "celular"]]) {
    for (const largura of [1600, 800]) {
      const altura = Math.round(largura / 1.5);
      const pagina = await navegador.newPage({ viewport: { width: largura, height: altura }, deviceScaleFactor: 1 });
      await pagina.setContent(`<body style="margin:0"><div id="raiz"><figure data-modelo-3d="${modelo}" style="margin:0;position:relative;width:${largura}px"><img alt="" style="display:block;width:${largura}px;height:${altura}px"></figure></div></body>`);
      await pagina.addScriptTag({ content: aparelhos });
      const dataUrl = await pagina.evaluate(async () => {
        let quadro = null;
        window.Aparelhos.iniciarAparelhos3D(document.getElementById("raiz"), (f) => { quadro = f; return () => {}; }, new AbortController().signal);
        await new Promise((r) => setTimeout(r, 300)); // o IntersectionObserver vê a figura
        quadro(1 / 60, 0);
        // no mesmo quadro do desenho: depois dele o navegador limpa o canvas do WebGL
        return document.querySelector("canvas").toDataURL("image/webp", 0.9);
      });
      gravar(join("aparelhos", `ilustracao-${nome}-${largura}.webp`), dataUrl);
      await pagina.close();
    }
  }

  // O globo parado: o mesmo shader do globo ao vivo, no estado do topo da home (centro em -15°, -53°), ocupando o quadro.
  const LADO = 1024;
  const pagina = await navegador.newPage({ viewport: { width: LADO, height: LADO }, deviceScaleFactor: 1 });
  // O shader carrega URLs absolutas. Responda apenas com os dois arquivos locais e o HTML
  // do renderizador, sem rede externa ou servidor da aplicação.
  const origem = "http://ora-vitrine.invalid";
  await pagina.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== origem) return route.abort();
    if (url.pathname === "/") return route.fulfill({
      contentType: "text/html",
      body: `<body style="margin:0"><canvas style="display:block;width:${LADO}px;height:${LADO}px"></canvas></body>`,
    });
    const textura = /^\/vitrine\/texturas\/(terra-(?:cor|relevo)-4096\.webp)$/.exec(url.pathname);
    if (textura) return route.fulfill({ contentType: "image/webp", path: join(PUBLICO, "texturas", textura[1]) });
    return route.abort();
  });
  await pagina.goto(origem);
  await pagina.addScriptTag({ content: globo });
  gravar(join("texturas", "globo-parado.webp"), await pagina.evaluate(async (lado) => {
    const canvas = document.querySelector("canvas");
    let g = null;
    await new Promise((pronto, falhou) => {
      const timer = setTimeout(() => falhou(new Error("Tempo limite ao carregar o globo")), 15000);
      g = window.Globo.criarGlobo(canvas, {
        leve: false, regioes: [{ lat: 0, lon: 0 }], acento: "#7597ff",
        aoFicarPronto: () => { clearTimeout(timer); pronto(); },
        aoFalhar: () => { clearTimeout(timer); falhou(new Error("Falha ao carregar texturas ou shaders")); },
      });
    });
    g.medir(lado, lado);
    g.aplicar({ cx: lado / 2, cy: lado / 2, r: lado / 2, lat: -15, lon: -53 });
    g.desenhar();
    return canvas.toDataURL("image/webp", 0.9);
  }, LADO));
} finally {
  await navegador.close();
}
