import { expect, it } from "vitest";
import { conferirEmissor } from "./conferencia";
const loja = {cnpj:"11.222.333/0001-81", endereco:"Rua A", inscricaoEstadual:"123"};
it("separa mercadorias e serviço sem escolher automaticamente o documento", () => {
  expect(conferirEmissor(loja, ["chip","servico"])).toEqual([expect.stringContaining("NFC-e"),expect.stringContaining("NFCom")]);
  expect(conferirEmissor(loja, ["aparelho"])).toHaveLength(1);
});
it("sinaliza cadastro incompleto e venda vazia", () => {
  expect(conferirEmissor({cnpj:"00000000000000", endereco:" ", inscricaoEstadual:null}, [])).toHaveLength(3);
});
