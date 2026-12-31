import { expect, it, vi } from "vitest";
import { consultarApplePatrimonial, rodadaApplePatrimonial, type ConfigApplePatrimonial } from "./apple-patrimonio.ts";

const org="11111111-0000-4000-8000-000000000001", outraOrg="11111111-0000-4000-8000-000000000002";
const lojaA="22222222-0000-4000-8000-000000000001", lojaB="22222222-0000-4000-8000-000000000002";
const idA="33333333-0000-4000-8000-000000000001", idB="33333333-0000-4000-8000-000000000002";
const refA="APPLE-PRIVADO-A", refB="APPLE-PRIVADO-B";
const base="https://api-business.apple.com/v1/mdmDevices";
const ativos=[{id:idA,organizacao:org,unidade:lojaA,plataforma:"apple",natureza:"corporativo_proprio"},
  {id:idB,organizacao:org,unidade:lojaB,plataforma:"apple",natureza:"corporativo_proprio"}] as const;
const vinculos=[{ativoId:idA,organizacao:org,unidade:lojaA,referenciaPrivada:refA,confirmado:true},
  {ativoId:idB,organizacao:org,unidade:lojaB,referenciaPrivada:refB,confirmado:true}] as const;
const config:ConfigApplePatrimonial={habilitado:true,organizacao:org,unidade:lojaA,
  conta:{organizacao:org,exclusivamenteCorporativaConfirmada:true,privilegioDeConsultaConfirmado:true,
    autorizacaoDaRedeConfirmada:true,tokenDeAcesso:"TOKEN-FICTICIO"},
  consultaDaUnidadeConfirmada:true,ativos,vinculos};
const lista=(refs:string[])=>Response.json({data:refs.map(id=>({id,type:"mdmDevices",
  attributes:{productFamily:"PRODUCT_FAMILY_IPHONE",model:"MODELO-PRIVADO",deviceName:"NOME-PRIVADO"}})),
  links:{self:base},meta:{paging:{total:refs.length}}});
const detalhe=(id:string,supervisionado:boolean|null=true)=>Response.json({
  data:{id,type:"mdmDeviceDetails",attributes:{platform:"PLATFORM_IOS",isSupervised:supervisionado,serialNumber:"SERIAL-PRIVADO",deviceName:"NOME-PRIVADO"}},
  links:{self:base+"/"+id+"/details"}});
const fake=(...respostas:Response[])=>{const f=vi.fn<typeof fetch>();for(const r of respostas)f.mockResolvedValueOnce(r);return f;};

it("desligado ou sem autorização independente de rede e unidade não transmite nem lista",async()=>{
  for(const c of [{...config,habilitado:false},{...config,consultaDaUnidadeConfirmada:false},
    {...config,conta:{...config.conta,autorizacaoDaRedeConfirmada:false}},
    {...config,conta:{...config.conta,privilegioDeConsultaConfirmado:false}},
    {...config,conta:{...config.conta,exclusivamenteCorporativaConfirmada:false}}]){
    const f=fake();expect(await consultarApplePatrimonial(c,f)).toEqual({estado:"desligado"});expect(f).not.toHaveBeenCalled();
  }
});
it("associação exata da rede inteira, ordem independente; só a loja autorizada sai",async()=>{
  const f=fake(lista([refB,refA]),detalhe(refB,null),detalhe(refA));
  const r=await consultarApplePatrimonial(config,f);
  expect(r).toEqual({estado:"ok",ativos:[{ativoId:idA,inscricaoReportada:true,supervisionado:true}]});
  expect(f.mock.calls.map(([u,i])=>[new URL(String(u)).pathname,i?.method])).toEqual([
    ["/v1/mdmDevices","GET"],["/v1/mdmDevices/"+refB+"/details","GET"],["/v1/mdmDevices/"+refA+"/details","GET"]]);
  for(const x of [refA,refB,idB,lojaB,"TOKEN-FICTICIO","NOME-PRIVADO","SERIAL-PRIVADO","MODELO-PRIVADO"])expect(JSON.stringify(r)).not.toContain(x);
});
it("recusa configuração cruzada, ambígua, locada, pessoal ou não confirmada antes de GET",async()=>{
  const variante=(v:Partial<ConfigApplePatrimonial>)=>({...config,...v});
  const casos=[variante({conta:{...config.conta,organizacao:outraOrg}}),
    variante({ativos:[{...ativos[0],natureza:"locacao"},ativos[1]]}),
    variante({ativos:[{...ativos[0],natureza:"byod"},ativos[1]]}),
    variante({ativos:[{...ativos[0],plataforma:"android"},ativos[1]]}),
    variante({ativos:[ativos[0],{...ativos[1],organizacao:outraOrg}]}),
    variante({ativos:[...ativos,ativos[0]]}),
    variante({vinculos:[vinculos[0],{...vinculos[1],unidade:lojaA}]}),
    variante({vinculos:[vinculos[0],{...vinculos[1],referenciaPrivada:refA}]}),
    variante({vinculos:[vinculos[0],{...vinculos[1],confirmado:false}]}),
    variante({vinculos:[vinculos[0],{...vinculos[1],ativoId:idA}]}),
    variante({vinculos:[{...vinculos[0],referenciaPrivada:"../x"},vinculos[1]]}),
    variante({vinculos:[vinculos[0]],ativos:[ativos[1]]}),
    variante({vinculos:[vinculos[1]]}),variante({vinculos:[]})];
  for(const c of casos){const f=fake();expect(await consultarApplePatrimonial(c,f)).toEqual({estado:"falha"});expect(f).not.toHaveBeenCalled();}
});
it("lista ausente, extra ou duplicada não consulta detalhe nem revela qual loja falhou",async()=>{
  for(const refs of [[refA],[refA,refB,"EXTRA"],[refA,refA],[]]){
    const f=fake(lista(refs));expect(await consultarApplePatrimonial(config,f)).toEqual({estado:"falha"});expect(f).toHaveBeenCalledTimes(1);
  }
});
it("falha de detalhe da outra loja não devolve sucesso parcial nem identificadores",async()=>{
  const f=fake(lista([refA,refB]),detalhe(refA),new Response("PRIVADO",{status:403}));
  expect(await consultarApplePatrimonial(config,f)).toEqual({estado:"falha"});expect(f).toHaveBeenCalledTimes(3);
});

it("outra loja da mesma conta tem projeção própria; a contagem de colegas não aparece",async()=>{
  const soA=await consultarApplePatrimonial({...config,ativos:[ativos[0]],vinculos:[vinculos[0]]},fake(lista([refA]),detalhe(refA)));
  const redeA=await consultarApplePatrimonial(config,fake(lista([refA,refB]),detalhe(refA),detalhe(refB)));
  expect(redeA).toEqual(soA);
  expect(await consultarApplePatrimonial({...config,unidade:lojaB},fake(lista([refA,refB]),detalhe(refA),detalhe(refB,null))))
    .toEqual({estado:"ok",ativos:[{ativoId:idB,inscricaoReportada:true,supervisionado:null}]});
});
it("alteração da associação durante o GET não troca a projeção",async()=>{
  const mutavel={...config,vinculos:vinculos.map(v=>({...v}))};
  const f=vi.fn<typeof fetch>()
    .mockImplementationOnce(async()=>{mutavel.vinculos[0]!.unidade=lojaB;mutavel.vinculos[1]!.ativoId=idA;return lista([refA,refB]);})
    .mockResolvedValueOnce(detalhe(refA)).mockResolvedValueOnce(detalhe(refB));
  expect(await consultarApplePatrimonial(mutavel,f)).toEqual({estado:"ok",ativos:[{ativoId:idA,inscricaoReportada:true,supervisionado:true}]});
});

it("ponte worker-banco: sem conta comprovada não prepara; recusa prévia incoerente; só grava projeção conferida",async()=>{
 const conta="44444444-0000-4000-8000-000000000001", rodada="55555555-0000-4000-8000-000000000001";
 const alvo={organizacao:org,conta,unidade:lojaA};
 const acesso={habilitado:true,contaConfirmada:conta,tokenDeAcesso:"TOKEN-FICTICIO"};
 const previa={...alvo,rodada,ativos,vinculos};
 const preparar=vi.fn(async()=>previa), concluir=vi.fn(async()=>true);
 const banco={preparar,concluir};const f=fake();
 expect(await rodadaApplePatrimonial(banco,alvo,{...acesso,contaConfirmada:"errada"},f)).toBe("desligado");
 expect(preparar).not.toHaveBeenCalled();expect(f).not.toHaveBeenCalled();
 preparar.mockResolvedValueOnce({...previa,unidade:lojaB});
 expect(await rodadaApplePatrimonial(banco,alvo,acesso,f)).toBe("falha");expect(f).not.toHaveBeenCalled();expect(concluir).not.toHaveBeenCalled();
 concluir.mockResolvedValueOnce(false);
 expect(await rodadaApplePatrimonial(banco,alvo,acesso,fake(lista([refA,refB]),detalhe(refA),detalhe(refB)))).toBe("falha");
 expect(concluir).toHaveBeenCalledExactlyOnceWith(alvo,rodada,[{ativoId:idA,inscricaoReportada:true,supervisionado:true}]);
 expect(await rodadaApplePatrimonial(banco,alvo,acesso,fake(lista([refA,refB]),detalhe(refA),detalhe(refB)))).toBe("registrado");
});
