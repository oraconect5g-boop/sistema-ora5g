import { expect, test } from "@playwright/test";

import { conferirEsperaDoLogin, conferirVisibilidadeDaSenha } from "./comportamento-do-login";
import { iniciarServidor } from "./servidor-auxiliar";

test.describe.configure({ mode: "serial" });

test("o sistema recusa iniciar sem as variáveis obrigatórias", async () => {
  test.skip(test.info().project.name !== "computador", "basta rodar uma vez");

  const servidor = iniciarServidor({ APP_ENV: "", NEXT_PUBLIC_APP_URL: "" });
  const codigo = await servidor.esperarEncerrar();

  expect(codigo, "o processo deveria encerrar com erro").toBe(1);
  expect(servidor.saida()).toContain("APP_ENV: obrigatória e não definida");
  expect(servidor.saida()).toContain("NEXT_PUBLIC_APP_URL: obrigatória e não definida");
});

test("REV-004: o sistema recusa iniciar com chave privilegiada no campo público", async () => {
  test.skip(test.info().project.name !== "computador", "basta rodar uma vez");

  // JWT FICTÍCIO com papel service_role (assinatura inválida): não é credencial real.
  const conteudo = Buffer.from(JSON.stringify({ iss: "teste", role: "service_role" })).toString("base64url");
  const servidor = iniciarServidor({
    APP_ENV: "development",
    NEXT_PUBLIC_APP_URL: "http://127.0.0.1:3199",
    NEXT_PUBLIC_SUPABASE_URL: "https://exemplo.supabase.co",
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: ["eyJhbGciOiJIUzI1NiJ9", conteudo, "assinaturaFalsa"].join("."),
  });
  const codigo = await servidor.esperarEncerrar();

  expect(codigo, "o processo deveria encerrar com erro").toBe(1);
  expect(servidor.saida()).toContain("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY");
  expect(servidor.saida()).not.toContain(conteudo);
});

test("CONFIG-001: com só o par público, o sistema sobe e oferece o login, sem chave secreta nem banco", async ({ page }) => {
  test.skip(test.info().project.name !== "computador", "basta rodar uma vez");

  // Endereço .invalid e chave FICTÍCIA: nada é autenticado; só a configuração exigida na subida importa.
  // As duas do grupo servidor ficam vazias de propósito (vazia = não definida, nem lida do .env.local).
  const servidor = iniciarServidor({
    APP_ENV: "development",
    NEXT_PUBLIC_APP_URL: "http://127.0.0.1:3199",
    NEXT_PUBLIC_SUPABASE_URL: "https://exemplo.supabase.invalid",
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: ["sb", "publishable", "valorFicticioDeTeste123"].join("_"),
    SUPABASE_SECRET_KEY: "",
    DATABASE_URL: "",
  });
  try {
    await servidor.esperarNoAr();
    const entrada = await (await fetch(`${servidor.url}/entrar`)).text();
    expect(entrada).toContain("Entrar na plataforma");
    expect(entrada).not.toContain("O login ainda não está configurado");
    expect(servidor.saida()).not.toMatch(/SUPABASE_SECRET_KEY|DATABASE_URL/);
    // O CI já sobe este servidor com configuração fictícia. O envio vazio volta antes de autenticar.
    // Em ambiente com login configurado, entrar.spec.ts cobre as duas interações.
    if (!process.env.NEXT_PUBLIC_SUPABASE_URL || !process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY) {
      await test.step("mostrar e ocultar a senha na fixture", () => conferirVisibilidadeDaSenha(page, `${servidor.url}/entrar`));
      await test.step("aguardar o envio vazio e recuperar o botão", () => conferirEsperaDoLogin(page, `${servidor.url}/entrar`));
    }
  } finally {
    await servidor.parar();
  }
});

// DEMO-a (ADR-022), portão de 27/12 com falha fechada (lib/acesso/portao-da-demo.ts): em produção, em homologação sem a
// conta autorizada e com ORA_DEMO_DESLIGADA=1 a demonstração sai (a página, a troca de perfil e de loja, o botão da página
// inicial e o link da entrada); só APP_ENV=development explícito, sem conta, a deixa livre (as fixtures).
test("a demonstração só fica livre em desenvolvimento explícito; produção, homologação sem conta e a chave desligada: 404", async () => {
  test.skip(test.info().project.name !== "computador", "basta rodar uma vez");

  const fechados: Record<string, string>[] = [
    { APP_ENV: "producao" }, { APP_ENV: "homologacao" }, { APP_ENV: "development", ORA_DEMO_DESLIGADA: "1" },
  ];
  for (const ambiente of fechados) {
    const fechada = iniciarServidor({ NEXT_PUBLIC_APP_URL: "http://127.0.0.1:3199", ...ambiente });
    try {
      await fechada.esperarNoAr();
      for (const caminho of ["/demo", "/demo/vender", "/demo/perfil/usar?p=dono", "/demo/loja/usar?l=santa-candida"]) {
        expect((await fetch(`${fechada.url}${caminho}`, { redirect: "manual" })).status, `${JSON.stringify(ambiente)} ${caminho}`).toBe(404);
      }
      expect(await (await fetch(fechada.url)).text()).not.toContain("Ver demonstração");
      const entrada = await fetch(`${fechada.url}/entrar`);
      expect(entrada.status).toBe(200);
      expect(await entrada.text()).not.toContain("Ver a demonstração");
    } finally {
      await fechada.parar();
    }
  }
  const livre = iniciarServidor({ APP_ENV: "development", NEXT_PUBLIC_APP_URL: "http://127.0.0.1:3199" });
  try {
    await livre.esperarNoAr();
    expect((await fetch(`${livre.url}/demo`)).status).toBe(200);
    expect(await (await fetch(livre.url)).text()).toContain("Ver demonstração");
  } finally {
    await livre.parar();
  }
});
