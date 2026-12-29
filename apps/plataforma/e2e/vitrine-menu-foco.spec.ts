import { expect, test, type Page } from "@playwright/test";

// A vitrine V6 (ONLINE-j): com o menu de tela cheia aberto no celular, o teclado anda só pelo topo e pelo menu. Nada atrás
// dele recebe o foco, nem o "Pular para o conteúdo" (achado da revisão do Codex no #141), e o Esc fecha o menu e devolve o
// foco ao botão. Sem login.
async function ondeEstaOFoco(page: Page): Promise<string> {
  return page.evaluate(() => {
    const el = document.activeElement;
    if (!el || el === document.body) return "fora da página";
    if (el.closest("#menu-vitrine")) return "menu";
    if (el.closest("[data-nav]")) return "topo";
    return `atrás do menu: ${el.className || el.tagName}`;
  });
}

async function andar(page: Page, tecla: "Tab" | "Shift+Tab", vezes: number): Promise<string[]> {
  const caminho: string[] = [];
  for (let i = 0; i < vezes; i++) {
    await page.keyboard.press(tecla);
    caminho.push(await ondeEstaOFoco(page));
  }
  return caminho;
}

test("com o menu aberto, Tab e Shift+Tab ficam no topo e no menu, e o Esc devolve o foco ao botão", async ({ page }) => {
  test.skip(test.info().project.name !== "celular-360", "o menu de tela cheia só existe no celular");
  await page.goto("/");
  // o movimento (e com ele o menu) liga depois da hidratação
  await expect(page.locator(".ora-site")).toHaveClass(/ora-vivo/);
  const botao = page.locator(".nav__menu");
  await botao.focus();
  await page.keyboard.press("Enter");
  await expect(botao).toHaveAttribute("aria-expanded", "true");
  // os links do menu só aceitam o foco depois que a classe de aberto entra (dois quadros depois do clique)
  await expect(page.locator("#menu-vitrine")).toHaveClass(/is-aberto/);

  // 12 passos passam do fim e voltam ao começo da página: o menu tem 6 links e o topo, 4 itens visíveis no celular
  for (const tecla of ["Tab", "Shift+Tab"] as const) {
    await botao.focus();
    const caminho = await andar(page, tecla, 12);
    test.info().annotations.push({ type: `caminho do ${tecla}`, description: caminho.join(" > ") });
    expect.soft(caminho.filter((onde) => onde.startsWith("atrás do menu")), `${tecla}: ${caminho.join(" > ")}`).toEqual([]);
    expect(caminho, tecla).toContain("menu");
  }

  await page.keyboard.press("Escape");
  await expect(botao).toHaveAttribute("aria-expanded", "false");
  await expect(botao).toBeFocused();
  // fechado, o resto da página volta a aceitar o foco (um elemento inerte não aceita)
  for (const seletor of [".pular", "main a"]) {
    await page.locator(seletor).first().focus();
    await expect(page.locator(seletor).first(), seletor).toBeFocused();
  }
});

// T1 (A35): Enter e Escape na mesma tarefa, antes dos dois quadros da abertura; e dois toques seguidos. O menu fecha e não
// reabre depois, o resto da página volta a aceitar o foco.
test("Escape ou segundo toque logo depois de abrir fecham o menu sem reabrir", async ({ page }) => {
  test.skip(test.info().project.name !== "celular-360", "o menu de tela cheia só existe no celular");
  await page.goto("/");
  await expect(page.locator(".ora-site")).toHaveClass(/ora-vivo/);
  const botao = page.locator(".nav__menu");
  const menu = page.locator("#menu-vitrine");
  for (const fechar of ["Escape", "toque"] as const) {
    await page.evaluate((modo) => {
      const b = document.querySelector<HTMLButtonElement>(".nav__menu");
      b?.click();
      if (modo === "Escape") document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
      else b?.click();
    }, fechar);
    await page.waitForTimeout(600); // passa dos dois quadros e do tempo de esconder
    await expect(botao, fechar).toHaveAttribute("aria-expanded", "false");
    await expect(menu, fechar).not.toHaveClass(/is-aberto/);
    await expect(menu, fechar).toBeHidden();
    await page.locator(".pular").first().focus();
    await expect(page.locator(".pular").first(), fechar).toBeFocused();
  }
});
