import { expect, test } from "@playwright/test";

// T7 (A35): com o globo ao vivo já pronto, o contexto do WebGL do canvas.globo de verdade cai (WEBGL_lose_context no
// mesmo contexto que o Three.js usa, não num canvas de sondagem). O globo parado volta, o canvas some, o ponto do voo sai
// da tela, o sinal "Ora Connect" fica aceso como no início sem WebGL e o "Ver loja" continua levando à loja. Sem login.
test("WebGL perdido depois de pronto: volta o globo parado, o sinal acende e o CTA funciona", async ({ page }) => {
  await page.goto("/");
  const site = page.locator(".ora-site");
  await expect(site).toHaveClass(/ora-vivo/);
  // sem WebGL 2 no navegador do teste o globo ao vivo nem liga: esse caminho é o do início sem WebGL, já coberto
  const ligou = await site.evaluate((el) => new Promise<boolean>((ok) => {
    const fim = Date.now() + 8000;
    const olhar = () => (el.classList.contains("ora-webgl") ? ok(true) : Date.now() > fim ? ok(false) : setTimeout(olhar, 100));
    olhar();
  }));
  test.skip(!ligou, "o navegador do teste não liga o globo ao vivo (sem WebGL 2)");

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
  await expect(page.locator(".ora-globo-static")).toBeVisible();
  await expect(page.locator(".ponto-voo")).not.toHaveClass(/is-voando/);
  await expect(page.locator("[data-ora-luz]")).toHaveClass(/pousado/);

  const cta = page.locator("main a.botao", { hasText: "Ver loja" }).first();
  await cta.scrollIntoViewIfNeeded();
  await cta.click();
  await expect(page).toHaveURL(/\/loja/);
});
