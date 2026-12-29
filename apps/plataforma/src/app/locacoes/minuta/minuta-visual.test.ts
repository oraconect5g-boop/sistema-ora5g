// Prova visual das duas telas em HTML renderizado localmente com CSS do projeto: sem servidor de dados,
// login, captura ou chamada externa. Sem armazenar arquivos de clientes; o PDF é um Buffer fictício.
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { chromium } from "@playwright/test";
import { it, expect } from "vitest";
import postcss, { type AcceptedPlugin } from "postcss";
import tailwind from "@tailwindcss/postcss";
import { MinutaLocacao } from "./MinutaLocacao";
import { ConsultaDaLocacao } from "../../loja/[produto]/analise/ConsultaDaLocacao";

// Opt-in: exige Chromium instalado. Rode sem rede/credenciais com ORA_MINUTA_VISUAL_LOCAL=1.
it.skipIf(process.env.ORA_MINUTA_VISUAL_LOCAL !== "1")("consulta e minuta fictícia cabem em 360px e imprimem A4 com marca", async () => {
  const browser = await chromium.launch({ headless: true, args: ["--no-sandbox", "--disable-dev-shm-usage"] });
  try {
  const page = await browser.newPage({ viewport: { width: 360, height: 780 } });
  const from = resolve("src/app/global.css");
  // Tailwind traz sua própria versão de tipos PostCSS; o contrato de plugin funciona no runtime testado.
  const css = (await postcss([tailwind() as unknown as AcceptedPlugin]).process(await readFile(from, "utf8"), { from })).css;
  await page.setViewportSize({ width: 360, height: 780 });
  await page.route("**/*", route => route.abort());
  await page.setContent('<html lang="pt-BR"><head><meta charset="utf-8"></head><body><main>'+renderToStaticMarkup(createElement(ConsultaDaLocacao,{preco:149900,entrada:44970,planoAtivo:false}))+'</main></body></html>');
  await page.addStyleTag({ content: css });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(360);
  expect(await page.locator("#entrada-sugerida").inputValue()).toBe("449,70");
  expect(await page.getByRole("link", { name: "Abrir atendimento comercial no WhatsApp" }).count()).toBe(1);
  await page.setContent('<html lang="pt-BR"><head><meta charset="utf-8"></head><body><main>'+renderToStaticMarkup(createElement(MinutaLocacao))+'</main></body></html>');
  await page.addStyleTag({ content: css });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(360);
  await page.setViewportSize({ width: 794, height: 1123 });
  await page.emulateMedia({ media: "print" });
  expect(await page.getByRole("button", { name: "Imprimir ou salvar minuta em PDF" }).isVisible()).toBe(false);
  expect(await page.locator(".minuta-marca").isVisible()).toBe(true);
  expect(await page.locator(".minuta-documento").evaluate(el => getComputedStyle(el, "::before").content)).toContain("MINUTA FICTÍCIA");
  const pdf = await page.pdf({ preferCSSPageSize: true, printBackground: true });
  expect(pdf.subarray(0, 5).toString()).toBe("%PDF-");
  expect(pdf.length).toBeGreaterThan(1000);
  } finally { await browser.close(); }
}, 60000);
