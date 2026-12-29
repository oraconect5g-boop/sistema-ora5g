import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
const manifesto = JSON.parse(readFileSync(new URL("../camera-local.json", import.meta.url), "utf8")) as {
  licencas: { caminho: string; sha256: string };
};

test.skip(Boolean(process.env.ORA_E2E_URL), "Somente build local descartável");
test("licenças do leitor são distribuídas sem relatório interno, com MIME e hash fixados", async ({ page, baseURL }) => {
  const origem = new URL(baseURL!).origin;
  expect(new URL(origem).hostname).toBe("127.0.0.1");
  const pedidos: string[] = [];
  await page.route("**/*", async rota => {
    pedidos.push(rota.request().url());
    if (new URL(rota.request().url()).origin !== origem) return rota.abort();
    return rota.continue();
  });
  const resposta = await page.goto(origem + manifesto.licencas.caminho);
  expect(resposta?.status()).toBe(200);
  expect(resposta?.headers()["content-type"]).toContain("text/plain");
  expect(resposta?.headers()["cache-control"]).toContain("immutable");
  expect(resposta?.headers()["x-content-type-options"]).toBe("nosniff");
  const bytes = await resposta!.body();
  expect(createHash("sha256").update(bytes).digest("hex")).toBe(manifesto.licencas.sha256);
  const texto = bytes.toString("utf8");
  expect(texto).toContain("Copyright (c) 2023 Ze-Zheng Wu");
  expect(texto).toContain("Permission is hereby granted");
  expect(texto).toContain("Apache License");
  expect(texto).toContain("END OF TERMS AND CONDITIONS");
  expect(texto).not.toMatch(/GHSA-|Auditoria de dependências|Provas do leitor|backend do writer/);
  expect(pedidos.every(url => new URL(url).origin === origem)).toBe(true);
});
