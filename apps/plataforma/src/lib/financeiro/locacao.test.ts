import { describe, expect, it } from "vitest";
import { lerRelatorioLocacao } from "./locacao";
const totais={mensalidades:39960,caucoes:20000,correcoes:9990,devolucoes:19980,restituidas:5000,
  dinheiro_entradas:19980,dinheiro_saidas:24980,mensalidades_liquidas:9990,caucao_liquida:15000};
const exemplo={inicio:"2026-12-16",fim:"2026-12-16",totais,lojas:[{...totais,unidade_id:"loja-a",unidade_nome:"Loja A"}]};
describe("LOC-f — leitura estrita do relatório",()=>{
  it("confere as somas e converte centavos",()=>expect(lerRelatorioLocacao(exemplo).totais).toEqual(totais));
  it("não inventa zero quando falta um campo",()=>expect(()=>lerRelatorioLocacao({...exemplo,totais:{...totais,caucoes:undefined}})).toThrow());
  it("rejeita totais inconsistentes",()=>expect(()=>lerRelatorioLocacao({...exemplo,totais:{...totais,mensalidades_liquidas:0}})).toThrow());
  it("rejeita loja duplicada ou soma divergente",()=>{
    expect(()=>lerRelatorioLocacao({...exemplo,lojas:[...exemplo.lojas,...exemplo.lojas]})).toThrow();
    expect(()=>lerRelatorioLocacao({...exemplo,lojas:[]})).toThrow();
  });
  it("aceita líquido negativo de fato em período posterior",()=>{
    const t={mensalidades:0,caucoes:0,correcoes:9990,devolucoes:0,restituidas:5000,dinheiro_entradas:0,dinheiro_saidas:5000,mensalidades_liquidas:-9990,caucao_liquida:-5000};
    expect(lerRelatorioLocacao({...exemplo,totais:t,lojas:[{...t,unidade_id:"loja-a",unidade_nome:"Loja A"}]}).totais.caucao_liquida).toBe(-5000);
  });
});
