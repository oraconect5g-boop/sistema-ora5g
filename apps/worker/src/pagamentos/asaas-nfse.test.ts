import { describe, expect, it, vi } from "vitest";
import type { Cofre } from "../integracoes/cofre.ts";
import type { Transporte, RespostaHttp } from "../connect/transporte.ts";
import { prepararLeitorNfse } from "./asaas-nfse.ts";
const chave="$aact_hmlg_"+"f".repeat(30);
const cofre:Cofre={situacao:"lido",doCofre:new Set(["ASAAS_API_KEY"]),ler:n=>n==="ASAAS_API_KEY"?chave:""};
const cnpj="11222333000181"; // fixture de CNPJ do projeto
const conta={personType:"JURIDICA",status:"APPROVED",cpfCnpj:cnpj,commercialInfoExpiration:{isExpired:false,scheduledDate:"2099-01-01 00:00:00"},email:"privado-ficticio@invalid"};
const esperada={referencia:"ora-ficticia",valor_centavos:5490,cliente:"cus_ficticio"};
const nota={object:"invoice",type:"NFS-e",id:"inv_ficticia",value:54.9,externalReference:esperada.referencia,status:"SCHEDULED",customer:esperada.cliente,pdfUrl:"https://exemplo.invalid/privado"};
const r=(corpo:unknown,status=200):RespostaHttp=>({tipo:"resposta",status,corpo});
const pagina=(data:unknown[],totalCount=data.length,hasMore=false)=>({data,totalCount,hasMore});
function montarComConta(respostaConta:RespostaHttp,...respostas:RespostaHttp[]){
  const http=vi.fn<Transporte>();
  http.mockResolvedValueOnce(respostaConta);
  for(const resposta of respostas)http.mockResolvedValueOnce(resposta);
  const fabricante=vi.fn(()=>http);
  const leitor=prepararLeitorNfse(cofre,"sandbox",fabricante,true,cnpj)!;
  return {leitor,http,fabricante};
}
const montar=(...respostas:RespostaHttp[])=>montarComConta(r(conta),...respostas);

describe("NFS-e leitura isolada, sem emissão",()=>{
  it("default OFF, chave ausente/no ambiente e sandbox incompatível não constroem transporte",()=>{
    const f=vi.fn<()=>Transporte>();
    expect(prepararLeitorNfse(cofre,"sandbox",f,false,cnpj)).toBeNull();
    expect(prepararLeitorNfse({...cofre,doCofre:new Set()},"sandbox",f,true,cnpj)).toBeNull();
    expect(prepararLeitorNfse({...cofre,situacao:"sem_migration"},"sandbox",f,true,cnpj)).toBeNull();
    expect(prepararLeitorNfse(cofre,"producao",f,true,cnpj)).toBeNull();
    expect(prepararLeitorNfse(cofre,"sandbox",f,true)).toBeNull();
    for(const ruim of ["11222333","11222333000180","00000000000000","11.222.333/0001-8a"])
      expect(prepararLeitorNfse(cofre,"sandbox",f,true,ruim)).toBeNull();
    expect(f).not.toHaveBeenCalled();
  });
  it.each([
    r({...conta,cpfCnpj:"11222333000262"}),r({...conta,cpfCnpj:"11222333"}),r({...conta,cpfCnpj:"11222333000180"}),
    r({...conta,personType:"FISICA"}), r({...conta,status:"DENIED"}),r({...conta,status:"PENDING"}),r({...conta,status:"AWAITING_ACTION_AUTHORIZATION"}),
    r({...conta,commercialInfoExpiration:{isExpired:true,scheduledDate:"2099-01-01"}}),
    r({...conta,commercialInfoExpiration:{isExpired:false,scheduledDate:"2020-01-01"}}),
    r({...conta,commercialInfoExpiration:{isExpired:false,scheduledDate:"2099-02-31"}}),
    r({...conta,commercialInfoExpiration:{isExpired:"false",scheduledDate:"2099-01-01"}}),
    r({...conta,commercialInfoExpiration:null}),r({...conta,commercialInfoExpiration:undefined}),
    r({}),r(null),r(conta,401),r(conta,403),r(conta,429),r(conta,500),
    {tipo:"falha",enviada:true,motivo:"segredo-ficticio"}
  ] as RespostaHttp[])("conta incompatível/expirada/inconclusiva bloqueia toda leitura fiscal: %j",async resposta=>{
    for(const acao of [
      (l:ReturnType<typeof montar>["leitor"])=>l.consultarConfiguracao(),
      (l:ReturnType<typeof montar>["leitor"])=>l.lerPorId(nota.id,esperada),
      (l:ReturnType<typeof montar>["leitor"])=>l.localizarReferencia(esperada),
    ]){
      const {leitor,http}=montarComConta(resposta,r(nota));
      const resultado=await acao(leitor);
      expect(resultado).toEqual(typeof resultado==="string"?"inconclusiva":{situacao:"inconclusiva"});
      expect(http.mock.calls.map(([p])=>[p.metodo,p.caminho,p.corpo])).toEqual([["GET","/myAccount/commercialInfo/",undefined]]);
      expect(JSON.stringify(resultado)).not.toContain(cnpj);
      expect(JSON.stringify(resultado)).not.toContain("privado-ficticio");
      expect(JSON.stringify(resultado)).not.toContain("segredo-ficticio");
    }
  });
  it("normaliza apenas CNPJ completo formatado, sem aceitar outra filial da mesma raiz",async()=>{
    const {leitor,http}=montarComConta(r({...conta,cpfCnpj:"11.222.333/0001-81"}),r({serviceProvisionCityDefaultType:null}));
    expect(await leitor.consultarConfiguracao()).toEqual("configuracao_retornada");
    expect(http).toHaveBeenCalledTimes(2);
  });
  it("não reutiliza prova entre operações se a situação da conta mudar",async()=>{
    const {leitor,http}=montar(r({serviceProvisionCityDefaultType:null}),r({...conta,status:"PENDING"}),r(nota));
    expect(await leitor.consultarConfiguracao()).toBe("configuracao_retornada");
    expect(await leitor.lerPorId(nota.id,esperada)).toEqual({situacao:"inconclusiva"});
    expect(http.mock.calls.map(([p])=>p.caminho)).toEqual(["/myAccount/commercialInfo/","/fiscalInfo/","/myAccount/commercialInfo/"]);
  });
  it("lê configuração sem devolver conteúdo privado nem supor autorização",async()=>{
    const {leitor,http,fabricante}=montar(r({serviceProvisionCityDefaultType:null,private:"ficticio"}));
    expect(await leitor.consultarConfiguracao()).toBe("configuracao_retornada");
    expect(fabricante).toHaveBeenCalledWith("https://api-sandbox.asaas.com/v3");
    expect(http.mock.calls).toEqual([
      [{metodo:"GET",caminho:"/myAccount/commercialInfo/",cabecalhos:{access_token:chave,"User-Agent":"Ora5G-Plataforma/1.0"}}],
      [{metodo:"GET",caminho:"/fiscalInfo/",cabecalhos:{access_token:chave,"User-Agent":"Ora5G-Plataforma/1.0"}}],
    ]);
  });
  it.each([401,403,429,500])("HTTP %i fica inconclusivo sem tentativa extra",async status=>{
    const {leitor,http}=montar(r({mensagem:"privada"},status));
    expect(await leitor.consultarConfiguracao()).toBe("inconclusiva");
    expect(http).toHaveBeenCalledTimes(2);
  });
  it("404 explícito e resposta inesperada, sem fingir configuração",async()=>{
    expect(await montar(r(null,404)).leitor.consultarConfiguracao()).toBe("sem_configuracao");
    expect(await montar(r({})).leitor.consultarConfiguracao()).toBe("inconclusiva");
    expect(await montar({tipo:"falha",enviada:true,motivo:"timeout"}).leitor.consultarConfiguracao()).toBe("inconclusiva");
  });
  it("ref exata localizada, GET por ID, sem raw; SCHEDULED é distinto de AUTHORIZED",async()=>{
    const {leitor,http}=montar(r(pagina([nota])),r({...nota,status:"AUTHORIZED"}));
    expect(await leitor.localizarReferencia(esperada)).toEqual({situacao:"localizada",nota:{id:nota.id,estado:"AUTHORIZED"}});
    expect(http.mock.calls.map(([p])=>[p.metodo,p.caminho,p.corpo])).toEqual([
      ["GET","/myAccount/commercialInfo/",undefined],
      ["GET","/invoices?externalReference=ora-ficticia&limit=100&offset=0",undefined],
      ["GET","/invoices/inv_ficticia",undefined],
    ]);
    expect(await montar(r(nota)).leitor.lerPorId(nota.id,esperada)).toEqual({situacao:"localizada",nota:{id:nota.id,estado:"SCHEDULED"}});
  });
  it("lista encontrou ID mas detalhe 404 é evidência contraditória",async()=>{
    const {leitor,http}=montar(r(pagina([nota])),r(null,404));
    expect(await leitor.localizarReferencia(esperada)).toEqual({situacao:"inconclusiva"});
    expect(http.mock.calls.map(([p])=>[p.metodo,p.caminho])).toEqual([
      ["GET","/myAccount/commercialInfo/"],
      ["GET","/invoices?externalReference=ora-ficticia&limit=100&offset=0"],
      ["GET","/invoices/inv_ficticia"],
    ]);
  });
  it("zero de lista completa é não localizada, mas não autoriza criar nota",async()=>{
    expect(await montar(r(pagina([]))).leitor.localizarReferencia(esperada)).toEqual({situacao:"nao_localizada"});
    expect(await montar(r(null,404)).leitor.lerPorId(nota.id,esperada)).toEqual({situacao:"nao_localizada"});
  });
  it.each([
    pagina([nota,{...nota,id:"inv_outra"}]), pagina([nota,nota]),
    pagina([nota],2,true), pagina([] ,1,false), {data:[nota]},
    pagina([{...nota,externalReference:"outra"}]), pagina([{...nota,value:55}]),
    pagina([{...nota,status:"NOVO"}]), pagina([{...nota,type:"NF-e"}]),
  ])("lista incompleta, duplicada ou divergente não confirma e não obtém outra nota: %j",async corpo=>{
    const {leitor,http}=montar(r(corpo));
    expect(await leitor.localizarReferencia(esperada)).toEqual({situacao:"inconclusiva"});
    expect(http).toHaveBeenCalledTimes(2);
  });
  it.each(["cus_outro",undefined,null,{}])("cliente divergente ou ausente na lista e no detalhe não confirma",async customer=>{
    for(const corpo of [pagina([{...nota,customer}]),pagina([nota,{...nota,id:"inv_outra",customer}])]){
      const {leitor,http}=montar(r(corpo));
      expect(await leitor.localizarReferencia(esperada)).toEqual({situacao:"inconclusiva"});
      expect(http).toHaveBeenCalledTimes(2);
    }
    const direta=montar(r({...nota,customer}));
    expect(await direta.leitor.lerPorId(nota.id,esperada)).toEqual({situacao:"inconclusiva"});
    expect(direta.http).toHaveBeenCalledTimes(2);
    const depoisDaLista=montar(r(pagina([nota])),r({...nota,customer}));
    expect(await depoisDaLista.leitor.localizarReferencia(esperada)).toEqual({situacao:"inconclusiva"});
    expect(depoisDaLista.http).toHaveBeenCalledTimes(3);
  });
  it.each(["", "cliente", "cus_", "cus_../x", "cus_"+"a".repeat(77), undefined,null,{}])("cliente esperado inválido não faz GET algum",async cliente=>{
    const {leitor,http}=montar();
    const e={...esperada,cliente:cliente as string};
    expect(await leitor.lerPorId(nota.id,e)).toEqual({situacao:"inconclusiva"});
    expect(await leitor.localizarReferencia(e)).toEqual({situacao:"inconclusiva"});
    expect(http).not.toHaveBeenCalled();
  });
  it("ID ou ref incompatível no detalhe e entrada malformada nunca confirmam",async()=>{
    const {leitor,http}=montar(r(pagina([nota])),r({...nota,id:"inv_outra"}));
    expect(await leitor.localizarReferencia(esperada)).toEqual({situacao:"inconclusiva"});
    expect(http).toHaveBeenCalledTimes(3);
    const outro=montar();
    expect(await outro.leitor.lerPorId("inv_../x",esperada)).toEqual({situacao:"inconclusiva"});
    expect(await outro.leitor.localizarReferencia({...esperada,referencia:"x&customer=y"})).toEqual({situacao:"inconclusiva"});
    expect(outro.http).not.toHaveBeenCalled();
  });
});
