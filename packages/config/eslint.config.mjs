import { existsSync } from "node:fs";

import nextCoreWebVitals from "eslint-config-next/core-web-vitals";
import nextTypescript from "eslint-config-next/typescript";

// A regra no-html-link-for-pages procura app/ ou pages/ na pasta de onde o lint roda (a mesma conta abaixo). Nos pacotes
// sem páginas do Next (worker, banco, config, domínio) ela não confere nada e só imprime "Pages directory cannot be found"
// (aceite de 09/12: lint sem nenhum aviso). Na plataforma, que tem src/app, ela continua ligada.
const temPaginasDoNext = ["app", "src/app", "pages", "src/pages"].some((pasta) => existsSync(pasta));

const configuracao = [
  ...nextCoreWebVitals,
  ...nextTypescript,
  {
    ignores: [".next/**", "next-env.d.ts", "playwright-report/**", "test-results/**"],
  },
  ...(temPaginasDoNext ? [] : [{ rules: { "@next/next/no-html-link-for-pages": "off" } }]),
];

export default configuracao;
