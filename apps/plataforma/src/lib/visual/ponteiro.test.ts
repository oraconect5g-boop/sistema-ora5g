// A mancha do trilho segue o mouse (Sinal M14): regra pura, com link e evento falsos (sem navegador).
import { describe, expect, it } from "vitest";

import { posicaoNoItem, seguirPonteiro } from "./ponteiro";

function linkFalso() {
  const gravado: Record<string, string> = {};
  const link = {
    getBoundingClientRect: () => ({ left: 100, top: 200, width: 232, height: 44 }),
    style: { setProperty: (nome: string, valor: string) => void (gravado[nome] = valor) },
  };
  return { link, gravado, alvo: { closest: (s: string) => (s === "a" ? link : null) } };
}

describe("a mancha do trilho segue o mouse", () => {
  it("a posição é dentro da caixa do link, presa às bordas", () => {
    const caixa = { left: 100, top: 200, width: 232, height: 44 };
    expect(posicaoNoItem(caixa, 150.4, 222)).toEqual({ px: "50px", py: "22px" });
    expect(posicaoNoItem(caixa, 10, 900)).toEqual({ px: "0px", py: "44px" });
  });

  it("mouse sobre um link: grava --px e --py nele", () => {
    const l = linkFalso();
    seguirPonteiro({ pointerType: "mouse", target: l.alvo, clientX: 300, clientY: 210 });
    expect(l.gravado).toEqual({ "--px": "200px", "--py": "10px" });
  });

  it("toque, caneta, ou fora de um link: nada muda (o CSS fica no centro)", () => {
    const l = linkFalso();
    for (const pointerType of ["touch", "pen"]) seguirPonteiro({ pointerType, target: l.alvo, clientX: 300, clientY: 210 });
    seguirPonteiro({ pointerType: "mouse", target: { closest: () => null }, clientX: 300, clientY: 210 });
    seguirPonteiro({ pointerType: "mouse", target: null, clientX: 300, clientY: 210 });
    expect(l.gravado).toEqual({});
  });
});
