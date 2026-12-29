import { expect, it } from "vitest";
import { conferirEmissor } from "./conferencia";
const loja = {cnpj:"11.222.333/0001-81", endereco:"Rua A", inscricaoEstadual:"123"};
it("separa mercadorias e serviço sem escolher automaticamente o documento", () => {
  const mercadorias = conferirEmissor(loja, ["aparelho"]);
  expect(mercadorias).toEqual([
    expect.stringMatching(/NF-e \(modelo 55\).*confirme.*Base ERP/),
    expect.stringMatching(/NFC-e \(modelo 65\).*qual emissor usar na UF/),
  ]);
  expect(mercadorias[1]).not.toContain("Base ERP");
  expect(conferirEmissor(loja, ["chip", "servico"])).toEqual([...mercadorias, expect.stringContaining("NFCom")]);
  expect(conferirEmissor(loja, ["servico"])).toEqual([expect.stringContaining("NFS-e")]);
});
it("sinaliza cadastro incompleto e venda vazia", () => {
  expect(conferirEmissor({cnpj:"00000000000000", endereco:" ", inscricaoEstadual:null}, [])).toHaveLength(3);
});
