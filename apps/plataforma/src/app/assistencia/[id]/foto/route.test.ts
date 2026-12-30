import {beforeEach,describe,expect,it,vi} from "vitest";
const OS="00000000-0000-4000-8000-00000000e101",LOJA="00000000-0000-4000-8000-00000000e102",ORG="00000000-0000-4000-8000-00000000e103",CHAVE="00000000-0000-4000-8000-00000000e104",FOTO="00000000-0000-4000-8000-00000000e105";
const c=vi.hoisted(()=>({permissao:true,unidade:"",os:null as Record<string,unknown>|null,anterior:null as Record<string,unknown>|null,upload:vi.fn(),rpc:vi.fn()}));
vi.mock("../../../../lib/acesso/sessao",()=>({obterSessao:async()=>({situacao:{unidade_id:c.unidade},molde:{permissoes:new Set(c.permissao?["os.abrir"]:[])},supabase:{
  from:(t:string)=>({select:()=>({eq:()=>({maybeSingle:async()=>({data:t==="ordens_servico"?c.os:c.anterior,error:null})})})}),
  storage:{from:()=>({upload:c.upload})},rpc:c.rpc
}})}));
import {POST} from "./route";
import {faseDaFoto,ladosFaltantes} from "../../../../lib/assistencia/regras";
const caminho=`${ORG}/${LOJA}/${OS}/${CHAVE}.jpg`;
const jpeg=new Uint8Array([255,216,255,224,1,2,3,4,5,6,7,8]);
const req=(dados:Record<string,string>={},bytes=jpeg as Uint8Array<ArrayBuffer>,tipo="image/jpeg",origin="https://ora5g.com.br")=>{
  const f=new FormData();for(const [k,v] of Object.entries({unidade:LOJA,evento:"3",lado:"frente",chave:CHAVE,...dados}))f.set(k,v);
  f.set("arquivo",new File([bytes],"foto.jpg",{type:tipo}));
  return new Request(`https://ora5g.com.br/assistencia/${OS}/foto`,{method:"POST",headers:{origin,host:"ora5g.com.br"},body:f});
};
const ctx={params:Promise.resolve({id:OS})};
beforeEach(()=>{c.permissao=true;c.unidade=LOJA;c.os={id:OS,organizacao_id:ORG,unidade_id:LOJA,situacao:"aberta",local:"loja"};c.anterior=null;c.upload.mockReset().mockResolvedValue({error:null});c.rpc.mockReset().mockResolvedValue({data:FOTO,error:null});});
describe("rota OS server-mediated",()=>{
 it("valida bytes e envia sem overwrite, vincula snapshot exato pelo RPC",async()=>{
  expect(await (await POST(req(),ctx)).json()).toEqual({ok:true});
  expect(c.upload).toHaveBeenCalledWith(caminho,jpeg,{contentType:"image/jpeg",upsert:false});
  expect(c.rpc).toHaveBeenCalledWith("os_anexar_foto_classificada",{p_os:OS,p_caminho:caminho,p_sha256:expect.stringMatching(/^[0-9a-f]{64}$/),p_lado:"frente",p_evento_esperado:3,p_unidade_esperada:LOJA});
 });
 it("nega origem, papel, turno, fase, arquivo/PDF disfarçado antes de envio",async()=>{
  expect((await POST(req({},jpeg,"image/jpeg","https://outro.invalid"),ctx)).status).toBe(403);
  c.permissao=false;expect((await POST(req(),ctx)).status).toBe(403);c.permissao=true;
  expect((await POST(req({unidade:ORG}),ctx)).status).toBe(400);
  expect((await POST(req({lado:"outro formato"}),ctx)).status).toBe(400);
  expect((await POST(req({},new Uint8Array(13)),ctx)).status).toBe(400);
  expect((await POST(req({},jpeg,"image/png"),ctx)).status).toBe(400);
  c.os!.local="com_tecnico";expect((await POST(req(),ctx)).status).toBe(400);
  expect(c.upload).not.toHaveBeenCalled();expect(c.rpc).not.toHaveBeenCalled();
 });
 it("falha de upload não vincula; retry só se vínculo existente, sem baixar órfão",async()=>{
  c.upload.mockResolvedValue({error:{message:"duplicado"}});
  expect(await (await POST(req(),ctx)).json()).toEqual({ok:false,erro:"foto_nao_confirmada"});
  expect(c.rpc).not.toHaveBeenCalled();c.upload.mockClear();
  c.anterior={id:FOTO,os_id:OS,caminho};
  expect(await (await POST(req(),ctx)).json()).toEqual({ok:true});
  expect(c.upload).not.toHaveBeenCalled();expect(c.rpc).toHaveBeenCalledTimes(1);
 });
 it("RPC recusada depois de upload não anuncia sucesso; sem apagar arquivo ou reenviar",async()=>{
  c.rpc.mockResolvedValue({error:{code:"OR004",message:"Custódia mudou"},data:null});
  expect((await POST(req(),ctx)).status).toBe(409);
  expect(c.upload).toHaveBeenCalledTimes(1);expect(c.rpc).toHaveBeenCalledTimes(1);
 });
 it("multipart maior que limite recusa antes do Storage",async()=>{
  expect((await POST(req({},new Uint8Array(5*1024*1024+1)),ctx)).status).toBe(400);
  expect(c.upload).not.toHaveBeenCalled();
 });
 it("fase deriva evento real e faltantes não contam foto legada/outro/outro retorno",()=>{
  const e=[{id:1,tipo:"aberta",local_para:"loja"},{id:2,tipo:"enviada_ao_tecnico",local_para:"a_caminho_do_tecnico"},{id:3,tipo:"recebida_na_loja",local_para:"loja"}];
  expect(faseDaFoto(e,"loja","aberta")).toEqual({evento:3,fase:"retorno"});
  expect(faseDaFoto(e,"com_tecnico","aberta")).toBeNull();
  expect(ladosFaltantes([{lado:"frente",custodia_evento_id:1},{lado:"outro",custodia_evento_id:3},{lado:"frente",custodia_evento_id:null},{lado:"verso",custodia_evento_id:3}],3)).toEqual(["frente"]);
 });
});
