// O vidro do Sinal no trilho (porte de 27/12): só CSS no escopo .trilho, sem mexer no que o trilho aprovado faz.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const ler = (caminho: string) => readFileSync(join(__dirname, "..", "..", caminho), "utf8");

describe("o vidro do Sinal no trilho", () => {
  const css = ler("componentes/trilho-sinal.css").replace(/\/\*[\s\S]*?\*\//g, "");

  it("toda regra é do trilho; o efeito do ponteiro não pega clique; reduzir movimento tira a transição", () => {
    const seletores = css.match(/^[^@\s{}][^{]*\{/gm) ?? [];
    expect(seletores.length).toBeGreaterThan(3);
    for (const s of seletores) expect(s, s).toMatch(/^\.trilho/);
    expect(css).toMatch(/\.trilho nav a::before \{[^}]*pointer-events: none/);
    expect(css).toMatch(/@media \(prefers-reduced-motion: reduce\)/);
    // A sombra do trilho aberto continua a do tema (hover:shadow-flutuante): o vidro não a apaga.
    expect(css).not.toContain("box-shadow: inset -1px");
  });

  it("M14: a mancha segue o mouse só com hover fino e sem reduzir movimento; o centro é o padrão; isolada no link", () => {
    const fora = css.replace(/@media[^{]*\{[\s\S]*?\}\s*\}/g, "");
    expect(fora).toMatch(/\.trilho nav a::before \{[^}]*radial-gradient\(90px 60px at 50% 50%/);
    expect(fora).not.toContain("--px");
    expect(css).toMatch(/\.trilho nav a \{ isolation: isolate; \}/);
    const seguir = css.match(/@media \(hover: hover\) and \(pointer: fine\) and \(prefers-reduced-motion: no-preference\) \{([\s\S]*?\})\s*\}/);
    expect(seguir?.[1]).toMatch(/radial-gradient\(90px 60px at var\(--px, 50%\) var\(--py, 50%\)/);
    expect(ler("componentes/Trilho.tsx")).toContain("<nav onPointerMove={seguirPonteiro} ");
  });

  it("o trilho continua o mesmo: rótulo, fixar, item ativo e links; só ganha o CSS", () => {
    const trilho = ler("componentes/Trilho.tsx");
    expect(trilho).toContain('import "./trilho-sinal.css";');
    for (const trecho of ['aria-label="Menu principal"', "aria-pressed={fixo}", 'aria-current={ativo ? "page" : undefined}', "href={item.href}"]) {
      expect(trilho, trecho).toContain(trecho);
    }
  });
});
