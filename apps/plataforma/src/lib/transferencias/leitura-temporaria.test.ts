import { expect,it } from "vitest";
import { abrirLeitura,cifrarLeitura,codigoDePareamento,impressaoDoRascunho,lerPareamento,novasChaves,termoDaLeitura } from "./leitura-temporaria";
it("transporta código com zeros intactos sem expor chave receptora ou valor em claro",async()=>{
  const chaves=novasChaves();
  const codigo=codigoDePareamento(chaves);
  expect(codigo).not.toContain(chaves.receber);
  const celular=lerPareamento(codigo)!;
  const cifra=await cifrarLeitura(celular,"00012345678905");
  expect(cifra).not.toContain("00012345678905");
  expect(await abrirLeitura(chaves,cifra)).toBe("00012345678905");
  await expect(abrirLeitura(novasChaves(),cifra)).rejects.toThrow();
  await expect(abrirLeitura(chaves,cifra.slice(0,-2)+(Number.parseInt(cifra.slice(-2),16)^1).toString(16).padStart(2,"0"))).rejects.toThrow();
});
it("código de pareamento e termos inválidos são recusados, fingerprint muda com o rascunho",async()=>{
  expect(lerPareamento("https://example.invalid")).toBeNull();
  expect(termoDaLeitura("https://example.invalid")).toBeNull();
  expect(termoDaLeitura("x\ny")).toBeNull();
  await expect(cifrarLeitura(novasChaves(),"")).rejects.toThrow();
  expect(await impressaoDoRascunho("a")).not.toBe(await impressaoDoRascunho("b"));
});
