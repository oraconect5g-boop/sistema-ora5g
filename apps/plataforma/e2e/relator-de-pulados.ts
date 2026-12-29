import { relative } from "node:path";
import type { FullConfig, Reporter, Suite } from "@playwright/test/reporter";

// O relatório público contém somente a identificação do caso e o motivo declarado pelo teste.
export default class RelatorDePulados implements Reporter {
  private raiz = "";
  private suite?: Suite;

  onBegin(config: FullConfig, suite: Suite) {
    this.raiz = config.rootDir;
    this.suite = suite;
  }

  onEnd() {
    for (const teste of this.suite?.allTests() ?? []) {
      if (teste.outcome() !== "skipped") continue;
      const ultimo = teste.results.at(-1);
      const anotacoes = [...teste.annotations, ...(ultimo?.annotations ?? [])];
      const motivos = [...new Set(anotacoes.filter(a => a.type === "skip" || a.type === "fixme")
        .map(a => a.description).filter(Boolean))];
      console.log("PLAYWRIGHT_PULADO " + JSON.stringify({
        projeto: teste.parent.project()?.name,
        arquivo: relative(this.raiz, teste.location.file),
        linha: teste.location.line,
        titulo: teste.title,
        motivos: motivos.length ? motivos : ["Motivo não informado pelo Playwright"],
      }));
    }
  }
}
