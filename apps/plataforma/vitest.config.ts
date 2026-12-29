import type { Reporter } from "vitest/node";
import { defineConfig } from "vitest/config";

const relatorDePulados: Reporter = {
  onTestRunEnd(modulos) {
    for (const modulo of modulos) {
      for (const teste of modulo.children.allTests("skipped")) {
        const resultado = teste.result();
        if (resultado.state === "skipped") {
          console.log("VITEST_PULADO " + JSON.stringify({
            arquivo: modulo.relativeModuleId, titulo: teste.fullName,
            motivo: resultado.note ?? "Motivo não informado pelo Vitest",
          }));
        }
      }
    }
  },
};

export default defineConfig({
  // O tsconfig usa jsx "preserve" (o Next compila o JSX). Nos testes, o Vite precisa compilar
  // as páginas .tsx que um teste importa (ex.: /conta no REV-014).
  oxc: { jsx: { runtime: "automatic" } },
  test: {
    include: ["src/**/*.test.ts"],
    reporters: process.env.CI ? ["default", relatorDePulados] : undefined,
  },
});
