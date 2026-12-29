import { expect, type Page } from "@playwright/test";

export async function conferirVisibilidadeDaSenha(page: Page, endereco: string) {
  await page.goto(endereco);
  const senha = page.getByLabel("Senha", { exact: true });
  await senha.fill("abc123");
  await expect(senha).toHaveAttribute("type", "password");
  await page.getByRole("button", { name: "Mostrar a senha" }).click();
  await expect(senha).toHaveAttribute("type", "text");
  await page.getByRole("button", { name: "Ocultar a senha" }).click();
  await expect(senha).toHaveAttribute("type", "password");
}

export async function conferirEsperaDoLogin(page: Page, endereco: string) {
  await page.goto(endereco);
  const senha = page.getByLabel("Senha", { exact: true });
  // a página já responde a toque (o estado do envio só existe depois disso)
  await page.getByRole("button", { name: "Mostrar a senha" }).click();
  await expect(senha).toHaveAttribute("type", "text");
  // Campos vazios: o servidor recusa sem consultar o Supabase, então nenhuma tentativa de login é contada.
  // O navegador não deixaria enviar vazio; aqui a trava dele sai para o pedido chegar ao servidor.
  await page.locator("form input[required]").evaluateAll((campos) => campos.forEach((campo) => campo.removeAttribute("required")));

  // segura o pedido no caminho, para a espera durar o bastante para ser conferida
  let soltar = () => {};
  const segurado = new Promise<void>((resolver) => { soltar = resolver; });
  await page.route("**/entrar", async (rota) => {
    if (rota.request().method() !== "POST") return rota.fallback();
    await segurado;
    await rota.continue();
  });

  try {
    await page.getByRole("button", { name: "Entrar na plataforma" }).click();
    const esperando = page.getByRole("button", { name: "Entrando…" });
    await expect(esperando).toBeDisabled();
    await expect(esperando).toHaveAttribute("aria-busy", "true");
    await expect(page.getByRole("button", { name: "Entrar na plataforma" })).toHaveCount(0);
  } finally {
    soltar();
  }
  await expect(page.getByText("Preencha e-mail e senha.")).toBeVisible();
  const deVolta = page.getByRole("button", { name: "Entrar na plataforma" });
  await expect(deVolta).toBeEnabled();
  await expect(deVolta).toHaveAttribute("aria-busy", "false");
}
