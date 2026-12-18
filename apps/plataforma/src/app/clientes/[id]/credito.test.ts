import { beforeEach,expect,it,vi } from "vitest";
import { registrarCredito } from "./acoes";
const rpc=vi.hoisted(()=>vi.fn());
vi.mock("next/navigation",()=>({redirect:(url:string)=>{throw new Error(url);}}));
vi.mock("../../../lib/acesso/sessao",()=>({obterSessao:async()=>({situacao:{unidade_id:"00000000-0000-4000-8000-000000000002"},supabase:{rpc}})}));
function exemplo(){
  const f=new FormData();
  for(const [k,v] of Object.entries({cliente:"00000000-0000-4000-8000-000000000001",loja:"00000000-0000-4000-8000-000000000002",referencia:"EX-1",data:"2026-01-01",confirmar:"sim"})) f.set(k,v);
  for(const valor of ["49,99","20,01"])f.append("valor",valor);
  for(const dia of ["2026-02-01","2026-03-01"])f.append("vencimento",dia);
  return f;
}
beforeEach(()=>{rpc.mockReset().mockResolvedValue({error:null});});
it("preserva valores e vencimentos do contrato",async()=>{
  await expect(registrarCredito(exemplo())).rejects.toThrow("registrado#credito");
  expect(rpc).toHaveBeenCalledWith("credito_cadastrar",expect.objectContaining({p_parcelas:[{centavos:4999,vencimento:"2026-02-01"},{centavos:2001,vencimento:"2026-03-01"}]}));
});
it("interrompe cadastro sem confirmação, com outra loja ou com parcela sem valor",async()=>{
  for(const campo of ["loja","confirmar","valor"]){
    const f=exemplo();
    if(campo==="loja") f.set(campo,"00000000-0000-4000-8000-000000000003"); else f.delete(campo);
    await expect(registrarCredito(f)).rejects.toThrow("erro#credito");
  }
  expect(rpc).not.toHaveBeenCalled();
});
it("informa duplicidade sem tentar de novo",async()=>{
  rpc.mockResolvedValue({error:{code:"23505"}});
  await expect(registrarCredito(exemplo())).rejects.toThrow("duplicado#credito");
  expect(rpc).toHaveBeenCalledTimes(1);
});
