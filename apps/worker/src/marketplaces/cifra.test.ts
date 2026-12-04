// Os tokens das contas cifrados (lote MKTPL-b): a chave no formato (32 bytes em base64), o texto que só volta com a mesma
// chave e o mesmo contexto, e nada parcial quando algo não confere. Chaves e tokens FICTÍCIOS.
import { describe, expect, it } from "vitest";

import { chaveDaCifra, contextoDoToken, criarCifra } from "./cifra.ts";

const CHAVE = Buffer.alloc(32, 9).toString("base64");
const OUTRA = Buffer.alloc(32, 8).toString("base64");

describe("a cifra dos tokens", () => {
  it("a chave é base64 de exatamente 32 bytes", () => {
    expect(chaveDaCifra(CHAVE)?.length).toBe(32);
    expect(chaveDaCifra(` ${CHAVE}\n`)?.length).toBe(32);
    for (const ruim of ["", "curta", Buffer.alloc(16, 1).toString("base64"), Buffer.alloc(33, 1).toString("base64"), CHAVE.replace("=", "")]) expect(chaveDaCifra(ruim), ruim).toBeNull();
  });

  it("cifra e decifra com o mesmo contexto; outro contexto, outra chave ou texto mexido dão nulo", () => {
    const cifra = criarCifra(chaveDaCifra(CHAVE) as Buffer);
    const contexto = contextoDoToken("mercado_livre", "207035636", "acesso");
    const cifrado = cifra.cifrar("APP_USR-ficticio", contexto);
    expect(cifrado).toMatch(/^v1\.[A-Za-z0-9_-]{16}\.[A-Za-z0-9_-]{22}\.[A-Za-z0-9_-]+$/);
    expect(cifrado).not.toContain("APP_USR");
    expect(cifra.cifrar("APP_USR-ficticio", contexto)).not.toBe(cifrado); // vetor novo a cada vez
    expect(cifra.decifrar(cifrado, contexto)).toBe("APP_USR-ficticio");
    expect(cifra.decifrar(cifrado, contextoDoToken("mercado_livre", "207035637", "acesso"))).toBeNull();
    expect(cifra.decifrar(cifrado, contextoDoToken("mercado_livre", "207035636", "renovacao"))).toBeNull();
    expect(criarCifra(chaveDaCifra(OUTRA) as Buffer).decifrar(cifrado, contexto)).toBeNull();
    const partes = cifrado.split(".");
    const mexido = [...partes.slice(0, 3), (partes[3] as string).startsWith("A") ? `B${(partes[3] as string).slice(1)}` : `A${(partes[3] as string).slice(1)}`].join(".");
    expect(cifra.decifrar(mexido, contexto)).toBeNull();
    expect(cifra.decifrar("v0.x.y.z", contexto)).toBeNull();
    expect(() => criarCifra(Buffer.alloc(16))).toThrow();
  });

  it("o maior token aceito pelos adaptadores cabe no limite do banco (4.100 letras)", () => {
    const cifra = criarCifra(chaveDaCifra(CHAVE) as Buffer);
    const contexto = contextoDoToken("tiktok_shop", "x", "renovacao");
    const cifrado = cifra.cifrar("t".repeat(2000), contexto);
    expect(cifrado.length).toBeLessThanOrEqual(4100);
    expect(cifra.decifrar(cifrado, contexto)).toBe("t".repeat(2000));
  });
});
