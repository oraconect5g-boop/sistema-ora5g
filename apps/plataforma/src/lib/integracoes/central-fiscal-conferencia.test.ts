import { describe, expect, it } from "vitest";
import { montarCentral } from "@ora5g/dominio/integracoes";
import { CENTRAL, situacaoDaConfiguracao } from "./central";

const fiscal=CENTRAL.find(i=>i.id==="fiscal")!;
const novo="2026-12-31T12:00:00Z";
const antigo="2026-12-30T12:00:00Z";
const chaves=fiscal.variaveis.map(nome=>({nome,final:null,gravada_em:novo,gravada_por:null}));
const relato=(relatado_em:string)=>({relatado_em,integracoes:[{id:"fiscal",ligada:true,presentes:fiscal.variaveis.slice(),erro:null}]});
describe("Prontidão fiscal na Central sem dados de operação",()=>{
  it("sem relato, cadastro não prova conferência",()=>expect(situacaoDaConfiguracao(montarCentral([fiscal],chaves,null)[0]!)).toBe("sem_conferencia"));
  it("chave mais nova que relato requer nova conferência",()=>expect(situacaoDaConfiguracao(montarCentral([fiscal],chaves,relato(antigo))[0]!)).toBe("sem_conferencia"));
  it("relato atual mantém configuração conferida, não emissão",()=>expect(situacaoDaConfiguracao(montarCentral([fiscal],chaves,relato(novo))[0]!)).toBe("ligada"));
  it("chave faltante continua pendente",()=>expect(situacaoDaConfiguracao(montarCentral([fiscal],[],null)[0]!)).toBe("aguardando_chave"));
});
