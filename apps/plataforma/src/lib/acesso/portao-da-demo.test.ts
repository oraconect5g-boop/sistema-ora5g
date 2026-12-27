// Portão da demonstração (27/12): falha fechada. Só APP_ENV=development explícito abre sem conta; homologação exige o
// UUID válido; o resto fecha, mesmo com UUID. Ambientes fictícios montados aqui.
import { describe, expect, it } from "vitest";

import { ehDaDemo, portaoDaDemo } from "./portao-da-demo";

const ID = "0b9f6c1e-3c58-4f0e-9d53-1b7a50f2a9c4";

describe("portaoDaDemo", () => {
  it("desenvolvimento explícito: sem ID, livre (fixtures); com UUID, só a pessoa; com valor inválido, fechada", () => {
    expect(portaoDaDemo({ APP_ENV: "development" })).toEqual({ tipo: "livre" });
    expect(portaoDaDemo({ APP_ENV: "development", ORA_DEMO_USUARIO_ID: "" })).toEqual({ tipo: "livre" });
    expect(portaoDaDemo({ APP_ENV: "development", ORA_DEMO_USUARIO_ID: ` ${ID.toUpperCase()} ` })).toEqual({ tipo: "pessoal", usuario: ID });
    for (const ruim of ["nao-e-uuid", "00000000-0000-0000-0000-000000000000", `${ID}x`]) {
      expect(portaoDaDemo({ APP_ENV: "development", ORA_DEMO_USUARIO_ID: ruim }), ruim).toEqual({ tipo: "fechada" });
    }
  });

  it("homologação: só com UUID válido; sem ele, fechada", () => {
    expect(portaoDaDemo({ APP_ENV: "homologacao", ORA_DEMO_USUARIO_ID: ID })).toEqual({ tipo: "pessoal", usuario: ID });
    expect(portaoDaDemo({ APP_ENV: "homologacao" })).toEqual({ tipo: "fechada" });
    expect(portaoDaDemo({ APP_ENV: "homologacao", ORA_DEMO_USUARIO_ID: "x" })).toEqual({ tipo: "fechada" });
  });

  it("produção, APP_ENV ausente, digitado errado ou desconhecido: fechada, mesmo com UUID; NODE_ENV não abre", () => {
    for (const ambiente of [
      { APP_ENV: "producao" }, { APP_ENV: "producao", ORA_DEMO_USUARIO_ID: ID }, {}, { ORA_DEMO_USUARIO_ID: ID },
      { NODE_ENV: "production" }, { NODE_ENV: "development" }, { NODE_ENV: "test" }, { APP_ENV: "developement" },
      { APP_ENV: "Development" }, { APP_ENV: "homologação", ORA_DEMO_USUARIO_ID: ID }, { APP_ENV: "staging", ORA_DEMO_USUARIO_ID: ID },
    ]) expect(portaoDaDemo(ambiente), JSON.stringify(ambiente)).toEqual({ tipo: "fechada" });
  });

  it("ORA_DEMO_DESLIGADA=1 fecha em qualquer ambiente", () => {
    for (const APP_ENV of ["development", "homologacao"]) {
      expect(portaoDaDemo({ APP_ENV, ORA_DEMO_DESLIGADA: "1", ORA_DEMO_USUARIO_ID: ID })).toEqual({ tipo: "fechada" });
    }
  });

  it("caminhos da demo", () => {
    for (const c of ["/demo", "/demo/perfil", "/demo/perfil/usar", "/demo/loja/usar"]) expect(ehDaDemo(c), c).toBe(true);
    for (const c of ["/demonstracao", "/", "/entrar", "/vender"]) expect(ehDaDemo(c), c).toBe(false);
  });
});
