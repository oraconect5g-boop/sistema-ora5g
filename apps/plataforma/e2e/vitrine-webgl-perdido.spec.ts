import { createHash } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";

async function conferirGloboParado(page: Page) {
  const parado = page.locator(".ora-globo-static");
  await expect(parado).toBeVisible();
  await expect(parado.locator("svg.ora-globo-pontos circle")).toHaveCount(60);
  const { largura, altura, fundo } = await parado.evaluate(async (el) => {
    const fundo = getComputedStyle(el, "::before").backgroundImage;
    const imagem = new Image();
    imagem.src = "/vitrine/texturas/globo-parado.webp";
    await imagem.decode();
    return { largura: imagem.naturalWidth, altura: imagem.naturalHeight, fundo };
  });
  expect(fundo).toContain("/vitrine/texturas/globo-parado.webp");
  expect([largura, altura]).toEqual([1024, 1024]);
  const resposta = await page.request.get("/vitrine/texturas/globo-parado.webp");
  expect(resposta.ok()).toBe(true);
  expect(createHash("sha256").update(await resposta.body()).digest("hex"))
    .toBe("49aa4621adb65d634c822389d23d6e319fcf669228fe84e6567f4abc36fa3494");
}


// Os pedidos das texturas por aparelho (2048 no projeto de celular, 4096 no de computador) são medidos na regressão
// final, nos projetos do playwright.config; aqui fica que é um só tamanho e nenhum com movimento reduzido.
// T7 (A35): com o globo ao vivo já pronto, o contexto do WebGL do canvas.globo de verdade cai (WEBGL_lose_context no
// mesmo contexto que o Three.js usa, não num canvas de sondagem). O globo parado volta, o canvas some, o ponto do voo sai
// da tela, o sinal "Ora Connect" fica aceso como no início sem WebGL e o "Ver loja" continua levando à loja. Sem login.
test("WebGL perdido depois de pronto: volta o globo parado, o sinal acende e o CTA funciona", async ({ page }) => {
  const texturas: string[] = [];
  page.on("request", (r) => { if (/\/vitrine\/texturas\/terra-/.test(r.url())) texturas.push(new URL(r.url()).pathname); });
  await page.goto("/");
  const site = page.locator(".ora-site");
  await expect(site).toHaveClass(/ora-vivo/);
  // sem WebGL 2 no navegador do teste o globo ao vivo nem liga: esse caminho é o do início sem WebGL, já coberto.
  // Só pula sem WebGL 2 de verdade; com ele, o globo ao vivo TEM de ligar (a falha não vira skip)
  const temWebGL2 = await page.evaluate(() => Boolean(document.createElement("canvas").getContext("webgl2")));
  test.skip(!temWebGL2, "o navegador do teste não tem WebGL 2");
  await expect(site).toHaveClass(/ora-webgl/, { timeout: 15_000 });
  // o par exato pela regra do globo (largura até 760 ou até 4 núcleos: 2048), nunca os dois tamanhos
  const tam = await page.evaluate(() => ((document.documentElement.clientWidth || innerWidth) <= 760 || (navigator.hardwareConcurrency || 8) <= 4 ? 2048 : 4096));
  expect([...texturas].sort()).toEqual([`/vitrine/texturas/terra-cor-${tam}.webp`, `/vitrine/texturas/terra-relevo-${tam}.webp`]);

  const perdeu = await page.evaluate(() => {
    const canvas = document.querySelector<HTMLCanvasElement>("canvas.globo");
    const gl = canvas?.getContext("webgl2");
    const extensao = gl?.getExtension("WEBGL_lose_context");
    extensao?.loseContext();
    return Boolean(extensao);
  });
  test.skip(!perdeu, "sem WEBGL_lose_context neste navegador");

  await expect(site).not.toHaveClass(/ora-webgl/);
  await expect(page.locator("canvas.globo")).not.toHaveClass(/is-pronto/);
  await conferirGloboParado(page);
  await expect(page.locator(".ponto-voo")).not.toHaveClass(/is-voando/);
  await expect(page.locator("[data-ora-luz]")).toHaveClass(/pousado/);

  const cta = page.locator("main a.botao", { hasText: "Ver loja" }).first();
  await cta.scrollIntoViewIfNeeded();
  await cta.click();
  await expect(page).toHaveURL(/\/loja/);
});

// J09: o relevo não chega (bloqueado aqui, sem rede de fora) com o WebGL ativo. O globo ao vivo nunca liga: fica o parado,
// o ponto não voa, o sinal acende e o "Ver loja" leva à loja. Só um par de texturas é pedido.
test("relevo do globo falha com WebGL ativo: fica o globo parado, sem voo, e o CTA funciona", async ({ page }) => {
  const texturas: string[] = [];
  page.on("request", (r) => { if (/\/vitrine\/texturas\/terra-/.test(r.url())) texturas.push(new URL(r.url()).pathname); });
  await page.route(/\/vitrine\/texturas\/terra-relevo-\d+\.webp$/, (rota) => rota.abort());
  await page.goto("/");
  const site = page.locator(".ora-site");
  await expect(site).toHaveClass(/ora-vivo/);
  const temWebGL2 = await page.evaluate(() => Boolean(document.createElement("canvas").getContext("webgl2")));
  test.skip(!temWebGL2, "o navegador do teste não tem WebGL 2: o globo ao vivo nem é tentado");
  await expect.poll(() => texturas.length, { timeout: 8000 }).toBe(2);

  await expect(page.locator("[data-ora-luz]")).toHaveClass(/pousado/);
  await expect(site).not.toHaveClass(/ora-webgl/);
  await expect(page.locator("canvas.globo")).not.toHaveClass(/is-pronto/);
  await conferirGloboParado(page);
  await expect(page.locator(".ponto-voo")).not.toHaveClass(/is-voando/);
  const tamanhos = new Set(texturas.map((t) => /-(\d+)\.webp$/.exec(t)?.[1]));
  expect(tamanhos.size, texturas.join(", ")).toBe(1);

  const cta = page.locator("main a.botao", { hasText: "Ver loja" }).first();
  await cta.scrollIntoViewIfNeeded();
  await cta.click();
  await expect(page).toHaveURL(/\/loja/);
});

test("movimento reduzido: nenhuma textura do globo é pedida", async ({ page }) => {
  const texturas: string[] = [];
  page.on("request", (r) => { if (/\/vitrine\/texturas\/terra-/.test(r.url())) texturas.push(r.url()); });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  await expect(page.locator(".ora-site")).toHaveClass(/reduzido/);
  await conferirGloboParado(page);
  await page.waitForTimeout(1500);
  expect(texturas).toEqual([]);
});

test("sem WebGL 2: usa a imagem fiel, conserva os pontos e não baixa texturas", async ({ page }) => {
  const texturas: string[] = [];
  page.on("request", (r) => { if (/\/vitrine\/texturas\/terra-/.test(r.url())) texturas.push(r.url()); });
  await page.addInitScript(() => {
    const getContext = HTMLCanvasElement.prototype.getContext;
    Object.defineProperty(HTMLCanvasElement.prototype, "getContext", {
      value: function (this: HTMLCanvasElement, tipo: string, ...args: unknown[]) {
        if (tipo === "webgl2") return null;
        return Reflect.apply(getContext, this, [tipo, ...args]);
      },
    });
  });
  await page.goto("/");
  await expect(page.locator(".ora-site")).toHaveClass(/ora-vivo/);
  await expect(page.locator(".ora-site")).not.toHaveClass(/ora-webgl/);
  await conferirGloboParado(page);
  await expect(page.locator("[data-ora-luz]")).toHaveClass(/pousado/);
  expect(texturas).toEqual([]);
});
