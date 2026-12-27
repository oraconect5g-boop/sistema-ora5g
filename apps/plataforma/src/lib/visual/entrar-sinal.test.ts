// O vidro do Sinal na entrada (porte de 27/12): só o painel decorativo; o formulário continua o mesmo.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const ler = (caminho: string) => readFileSync(join(__dirname, "..", "..", caminho), "utf8");

describe("o vidro do Sinal na entrada", () => {
  it("o CSS fica no escopo da entrada e o horizonte não pega clique", () => {
    const css = ler("app/entrar/entrar-sinal.css").replace(/\/\*[\s\S]*?\*\//g, "");
    const seletores = css.match(/^[^@\s{}][^{]*\{/gm) ?? [];
    expect(seletores.length).toBeGreaterThan(1);
    for (const s of seletores) expect(s, s).toMatch(/^\s*\.ora-entrada-/);
    expect(css).toMatch(/\.ora-entrada-horizonte \{[^}]*pointer-events: none/);
  });

  it("o vidro e o horizonte ficam no painel escondido dos leitores de tela; o formulário não muda", () => {
    const pagina = ler("app/entrar/page.tsx");
    const painel = pagina.slice(pagina.indexOf('<section aria-hidden'));
    expect(painel).toContain('className="ora-entrada-vidro');
    expect(painel).toContain('className="ora-entrada-horizonte"');
    const formulario = pagina.slice(0, pagina.indexOf('<section aria-hidden'));
    expect(formulario).not.toContain("ora-entrada-");
    for (const trecho of ['<form action={entrar}', 'id="email"', 'autoComplete="email"', 'type="submit"']) expect(formulario, trecho).toContain(trecho);
  });
});
