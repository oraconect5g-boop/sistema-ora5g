import { describe, expect, it, vi } from "vitest";
import { consultarInventarioApple, type ConfigInventarioApple } from "./apple-inventario.ts";

const BASE = "https://api-business.apple.com";
const PATH = "/v1/mdmDevices";
const CONFIG: ConfigInventarioApple = { habilitado:true, contaExclusivamenteCorporativaConfirmada:true, privilegioDeConsultaConfirmado:true, tokenDeAcesso:"token-ficticio-apenas-teste" };
const item = (id:string) => ({ type:"mdmDevices", id, attributes:{productFamily:"PRODUCT_FAMILY_IPHONE",model:"iPhone16,1",deviceName:"DADO-NAO-UTILIZADO",imei:"DADO-NAO-UTILIZADO"} });
const lista = (ids:string[],total=ids.length,next?:string) => ({data:ids.map(item),links:{self:BASE+PATH,...(next?{next:BASE+PATH+"?cursor="+next}:{} )},meta:{paging:{total,...(next?{nextCursor:next}:{})}}});
const detalhe = (id:string, atributos:Record<string,unknown>={}) => ({data:{type:"mdmDeviceDetails",id,attributes:{
  deviceModel:"iPhone",osVersion:"26.1",platform:"PLATFORM_IOS",lastCheckInDateTime:"2026-12-29T00:00:00Z",isSupervised:true,...atributos}},links:{self:BASE+PATH+"/"+id+"/details"}});
const resposta = (dados:unknown,status=200) => new Response(JSON.stringify(dados),{status,headers:{"content-type":"application/json"}});
function fake(...respostas:Response[]) {
  const f=vi.fn<typeof fetch>();
  respostas.forEach(r=>f.mockResolvedValueOnce(r));
  return f;
}
describe("Apple Business MDM F2: inventário bloqueado por padrão, nenhuma operação de controle",()=>{
  it("sem as três confirmações e token, não envia requisição",async()=>{
    const f=fake();
    for (const c of [{},{...CONFIG,habilitado:false},{...CONFIG,contaExclusivamenteCorporativaConfirmada:false},{...CONFIG,privilegioDeConsultaConfirmado:false}])
      expect(await consultarInventarioApple(c,f)).toEqual({estado:"desligado"});
    expect(await consultarInventarioApple({...CONFIG,tokenDeAcesso:""},f)).toEqual({estado:"falha",codigo:"configuracao"});
    expect(await consultarInventarioApple({...CONFIG,tokenDeAcesso:"foo\r\nbar"},f)).toEqual({estado:"falha",codigo:"configuracao"});
    expect(f).not.toHaveBeenCalled();
  });
  it("respeita cursor e filtros, confirma detalhes apenas de iPhones listados, não retorna dados pessoais/desnecessários",async()=>{
    const f=fake(resposta(lista(["FICTICIO1"],2,"cursor-1")),resposta(lista(["FICTICIO2"],2)),resposta(detalhe("FICTICIO1")),resposta(detalhe("FICTICIO2",{lastCheckInDateTime:null,isSupervised:null})));
    expect(await consultarInventarioApple(CONFIG,f)).toEqual({estado:"ok",ativos:[
      {referenciaPrivada:"FICTICIO1",modelo:"iPhone",plataforma:"ios",versaoOs:"26.1",supervisionado:true,ultimoContato:"2026-12-29T00:00:00.000Z",inscricaoReportada:true},
      {referenciaPrivada:"FICTICIO2",modelo:"iPhone",plataforma:"ios",versaoOs:"26.1",supervisionado:null,ultimoContato:null,inscricaoReportada:true},
    ]});
    expect(f).toHaveBeenCalledTimes(4);
    const urls=f.mock.calls.map(([u])=>new URL(String(u)));
    expect(urls.map(u=>u.pathname)).toEqual([PATH,PATH,PATH+"/FICTICIO1/details",PATH+"/FICTICIO2/details"]);
    expect(urls[1]?.searchParams.get("cursor")).toBe("cursor-1");
    for(const u of urls.slice(0,2)){
      expect(u.searchParams.get("filter[productFamily]")).toBe("PRODUCT_FAMILY_IPHONE");
      expect(u.searchParams.get("fields[mdmDevices]")).toBe("productFamily,model");
    }
    for(const u of urls.slice(2))expect(u.searchParams.get("fields[mdmDeviceDetails]")).toBe("deviceModel,osVersion,platform,lastCheckInDateTime,isSupervised");
    for(const [u,init] of f.mock.calls){
      expect(new URL(String(u)).origin).toBe(BASE);
      expect(init).toMatchObject({method:"GET",redirect:"manual",cache:"no-store",headers:{Accept:"application/json",Authorization:"Bearer token-ficticio-apenas-teste"}});
      expect(init?.body).toBeUndefined();
    }
  });
  it("aceita cursor documentado por meta ou link, mantendo os filtros fixos",async()=>{
    const a=lista(["FICTICIO1"],2,"x");delete a.links.next;
    const b=lista(["FICTICIO1"],2,"x");delete b.meta.paging.nextCursor;
    for(const pagina of [a,b]){
      const f=fake(resposta(pagina),resposta(lista(["FICTICIO2"],2)),resposta(detalhe("FICTICIO1")),resposta(detalhe("FICTICIO2")));
      expect((await consultarInventarioApple(CONFIG,f)).estado).toBe("ok");
      expect(new URL(String(f.mock.calls[1]?.[0])).searchParams.get("cursor")).toBe("x");
    }
  });
  it("recusa cursores discordantes, envelope sem total, corpo excessivo e link self adulterado",async()=>{
    const a=lista(["FICTICIO1"],2,"x");a.links.next=BASE+PATH+"?cursor=y";
    const b=lista(["FICTICIO1"]);b.links.self="https://malicioso.invalid"+PATH;
    for(const r of [resposta(a),resposta(b),resposta({data:[],links:{self:BASE+PATH}}),new Response("x".repeat(1_000_001),{headers:{"content-type":"application/json"}})]){
      const f=fake(r);
      expect(await consultarInventarioApple(CONFIG,f)).toEqual({estado:"falha",codigo:"resposta_invalida"});
      expect(f).toHaveBeenCalledTimes(1);
    }
  });
  it("página realmente vazia e completa não confirma vínculo de nenhum aparelho",async()=>{
    const f=fake(resposta(lista([])));
    expect(await consultarInventarioApple(CONFIG,f)).toEqual({estado:"ok",ativos:[]});
    expect(f).toHaveBeenCalledTimes(1);
  });
  it.each([
    "https://malicioso.invalid/v1/mdmDevices?cursor=x",
    "https://api-business.apple.com.evil.invalid/v1/mdmDevices?cursor=x",
    "https://api-business.apple.com/v1/mdmDevices/OUTRO/details?cursor=x",
    "https://api-business.apple.com/v1/mdmDevices?cursor=x&filter%5BproductFamily%5D=PRODUCT_FAMILY_MAC",
    "https://api-business.apple.com/v1/mdmDevices?cursor=x&cursor=y",
    "https://usuario@api-business.apple.com/v1/mdmDevices?cursor=x",
  ])("não segue link de paginação fora do contrato: %s",async(next)=>{
    const r=lista(["FICTICIO1"],2,"x");r.links.next=next;
    const f=fake(resposta(r));
    expect(await consultarInventarioApple(CONFIG,f)).toEqual({estado:"falha",codigo:"resposta_invalida"});
    expect(f).toHaveBeenCalledTimes(1);
  });
  it("redirect HTTP não é seguido",async()=>{
    const f=fake(new Response(null,{status:302,headers:{location:"https://malicioso.invalid/"}}));
    expect(await consultarInventarioApple(CONFIG,f)).toEqual({estado:"falha",codigo:"redirecionamento"});
    expect(f).toHaveBeenCalledTimes(1);
  });
  it.each([[401,"nao_autorizado"],[403,"nao_autorizado"],[404,"nao_encontrado"],[429,"limite"],[500,"indisponivel"]] as const)("erro %s no segundo pedido não devolve inventário parcial",async(status,codigo)=>{
    const f=fake(resposta(lista(["FICTICIO1"],2,"x")),resposta({errors:[{detail:"token-e-id-que-nao-podem-sair"}]},status));
    expect(await consultarInventarioApple(CONFIG,f)).toEqual({estado:"falha",codigo});
    expect(f).toHaveBeenCalledTimes(2);
  });
  it("erro no detalhe não retorna nem o aparelho detalhado antes",async()=>{
    const f=fake(resposta(lista(["FICTICIO1","FICTICIO2"])),resposta(detalhe("FICTICIO1")),resposta({},429));
    expect(await consultarInventarioApple(CONFIG,f)).toEqual({estado:"falha",codigo:"limite"});
  });
  it("duplicata, mudança no total, cursor repetido e falta de página falham fechados",async()=>{
    const casos=[
      [lista(["FICTICIO1"],2,"x"),lista(["FICTICIO1"],2)],
      [lista(["FICTICIO1"],2,"x"),lista(["FICTICIO2"],3)],
      [lista(["FICTICIO1"],3,"x"),lista(["FICTICIO2"],3,"x")],
      [lista(["FICTICIO1"],2)],
      [lista([],501)],
    ];
    for(const paginas of casos)expect(await consultarInventarioApple(CONFIG,fake(...paginas.map(p=>resposta(p))))).toEqual({estado:"falha",codigo:"inventario_incompleto"});
  });
  it("recusa ID/categoria inválida, detalhe de outro aparelho ou data malformada",async()=>{
    const naoIphone=lista(["FICTICIO1"]);naoIphone.data[0]!.attributes.productFamily="PRODUCT_FAMILY_MAC";
    for(const r of [lista(["../outro"]),naoIphone])expect(await consultarInventarioApple(CONFIG,fake(resposta(r)))).toEqual({estado:"falha",codigo:"resposta_invalida"});
    for(const d of [detalhe("OUTRO"),detalhe("FICTICIO1",{platform:"PLATFORM_MACOS"}),detalhe("FICTICIO1",{lastCheckInDateTime:"data inválida"})])
      expect(await consultarInventarioApple(CONFIG,fake(resposta(lista(["FICTICIO1"])),resposta(d)))).toEqual({estado:"falha",codigo:"resposta_invalida"});
  });
  it("rede/JSON inválido devolvem código seguro, sem erro bruto nem token",async()=>{
    const f=vi.fn<typeof fetch>().mockRejectedValue(new Error("token-ficticio-apenas-teste FICTICIO1"));
    expect(await consultarInventarioApple(CONFIG,f)).toEqual({estado:"falha",codigo:"indisponivel"});
    expect(await consultarInventarioApple(CONFIG,fake(new Response("texto inválido",{headers:{"content-type":"application/json"}})))).toEqual({estado:"falha",codigo:"resposta_invalida"});
  });
});
