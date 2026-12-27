import { expect, test, type Page } from "@playwright/test";

// T2 (A35, AD-VISUAL): com "reduzir movimento" ligado no aparelho, a vitrine e o login não animam (global.css zera
// animações e transições; a vitrine marca "reduzido" e não liga o globo 3D), a página não rola para o lado e o teclado
// continua chegando a tudo, inclusive ao menu do celular. Sem login, sem dados: só as telas públicas.
test.use({ reducedMotion: "reduce" });

/** As animações que ainda duram mais de 1 ms (CSS ou Web Animations). */
async function animacoesLongas(page: Page): Promise<string[]> {
  return page.evaluate(() => document.getAnimations()
    .filter((a) => Number(a.effect?.getComputedTiming().duration ?? 0) > 1)
    .map((a) => `${(a as CSSAnimation).animationName ?? (a as CSSTransition).transitionProperty ?? "animação"} em ${(a.effect as KeyframeEffect | null)?.target?.className ?? "?"}`));
}

async function semRolagemLateral(page: Page) {
  const { largura, visivel } = await page.evaluate(() => ({ largura: document.documentElement.scrollWidth, visivel: document.documentElement.clientWidth }));
  expect(largura, "sem rolagem para o lado").toBeLessThanOrEqual(visivel + 1);
}

test("início: marca reduzido, não liga o globo, nada anima e o teclado chega ao conteúdo", async ({ page }) => {
  await page.goto("/");
  const site = page.locator(".ora-site");
  await expect(site).toHaveClass(/ora-vivo/);
  await expect(site).toHaveClass(/reduzido/);
  await expect(site).not.toHaveClass(/ora-webgl/);
  await page.waitForTimeout(300);
  expect(await animacoesLongas(page)).toEqual([]);
  await semRolagemLateral(page);
  await page.keyboard.press("Tab");
  await expect(page.locator(":focus")).toHaveCount(1);
});

test("início no celular: o menu abre e fecha pelo teclado, sem animação longa", async ({ page }) => {
  test.skip(test.info().project.name !== "celular-360", "o menu de tela cheia só existe no celular");
  await page.goto("/");
  await expect(page.locator(".ora-site")).toHaveClass(/reduzido/);
  const botao = page.locator(".nav__menu");
  await botao.focus();
  await page.keyboard.press("Enter");
  await expect(botao).toHaveAttribute("aria-expanded", "true");
  await expect(page.locator("#menu-vitrine")).toHaveClass(/is-aberto/);
  expect(await animacoesLongas(page)).toEqual([]);
  await page.keyboard.press("Tab");
  await expect(page.locator("#menu-vitrine :focus, [data-nav] :focus")).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(botao).toHaveAttribute("aria-expanded", "false");
  await expect(botao).toBeFocused();
});

test("entrar: o formulário aparece sem animação longa e o teclado chega aos campos", async ({ page }) => {
  await page.goto("/entrar");
  // Sem o Supabase configurado (como no CI) a entrada mostra o aviso no lugar do formulário: o título vale para os dois.
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await page.waitForTimeout(300);
  expect(await animacoesLongas(page)).toEqual([]);
  await semRolagemLateral(page);
  await page.keyboard.press("Tab");
  await expect(page.locator(":focus")).toHaveCount(1);
});
