import { describe, expect, it } from "vitest";
import { avisosPixMensal, lerCotacaoPixMensal } from "./pix-mensal";

const ligada={valor:5490,habilitada:true};
describe("Mensagens de prontidão Pix mensal (sem rede)",()=>{
  it("distingue ambiente OFF",()=>expect(avisosPixMensal(false,true,false,ligada,true)).toEqual(["Pix Automático ainda não homologado neste ambiente."]));
  it("distingue erro de consulta de ausência de preço",()=>expect(avisosPixMensal(true,true,true,null,true)).toEqual(["Não deu para consultar a cotação mensal agora. Isso não prova falta de preço nem de liberação nesta loja."]));
  it("distingue cotação inválida",()=>expect(avisosPixMensal(true,true,false,null,true)).toEqual(["A cotação mensal voltou incompleta ou inválida. Confira o preço e a liberação desta loja antes de solicitar."]));
  it("distingue loja OFF",()=>expect(avisosPixMensal(true,true,false,{...ligada,habilitada:false},true)).toEqual(["Pix Automático ainda não liberado nesta loja."]));
  it("distingue falha ao conferir adesões de lista vazia válida",()=>{
    expect(avisosPixMensal(true,true,false,ligada,false)).toEqual(["Não foi possível conferir as adesões desta loja. Isso não significa que não existam. Confira antes de solicitar outra."]);
    expect(avisosPixMensal(true,true,false,ligada,true)).toEqual([]);
  });
  it("mostra os dois bloqueios juntos",()=>expect(avisosPixMensal(false,true,true,null,true)).toHaveLength(2));
  it("consulta ausente não presume preço inexistente",()=>expect(avisosPixMensal(true,false,false,null,true)[0]).toContain("Não deu para consultar"));
});
describe("Contrato JSONB da cotação Pix mensal",()=>{
  it("aceita inteiro numérico seguro e habilitada boolean false explícito",()=>{
    expect(lerCotacaoPixMensal({valor_centavos:5490,habilitada:false})).toEqual({valor:5490,habilitada:false});
    expect(lerCotacaoPixMensal({valor_centavos:5490,habilitada:true})).toEqual({valor:5490,habilitada:true});
  });
  it("rejeita valores ou habilitação ausentes/malformados sem fingir loja desligada",()=>{
    for(const ruim of [null,[],{}, {valor_centavos:true,habilitada:true},{valor_centavos:false,habilitada:false},{valor_centavos:"5490",habilitada:true},{valor_centavos:[5490],habilitada:true},{valor_centavos:0,habilitada:false},{valor_centavos:-1,habilitada:true},{valor_centavos:1.5,habilitada:true},{valor_centavos:Number.MAX_SAFE_INTEGER+1,habilitada:true},{valor_centavos:5490},{valor_centavos:5490,habilitada:null},{valor_centavos:5490,habilitada:"false"},{valor_centavos:5490,habilitada:0}]) expect(lerCotacaoPixMensal(ruim)).toBeNull();
  });
});
