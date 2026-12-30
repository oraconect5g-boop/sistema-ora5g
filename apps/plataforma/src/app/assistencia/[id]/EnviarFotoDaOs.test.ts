import { describe, expect, it, vi } from "vitest";
vi.mock("next/navigation",()=>({useRouter:vi.fn()}));
import { EnviarFotoDaOs } from "./EnviarFotoDaOs";

describe("foto da custódia: identidade de componente",()=>{
  it("preserva a identidade somente no mesmo contexto; RSC retorno e ABA usam estado novo",()=>{
    const entrada = {os:"os-a",unidade:"loja-a",evento:5,fase:"entrada" as const};
    const retorno = {...entrada,evento:10,fase:"retorno" as const};
    const a=EnviarFotoDaOs(entrada), b=EnviarFotoDaOs(retorno);
    expect(a.key).toBe(EnviarFotoDaOs({...entrada}).key);
    expect(b.key).not.toBe(a.key);
    expect(b.key).not.toBe(EnviarFotoDaOs({...retorno,evento:11}).key);
    expect(b.key).not.toBe(EnviarFotoDaOs({...retorno,unidade:"loja-b"}).key);
    expect(b.key).not.toBe(EnviarFotoDaOs({...retorno,os:"os-b"}).key);
    expect(b.key).not.toBe(EnviarFotoDaOs({...retorno,fase:"entrada"}).key);
    // React desmonta A ao renderizar B, mesmo se o estado retornasse a A depois.
    expect(EnviarFotoDaOs(entrada).key).toBe(a.key);
  });
});
