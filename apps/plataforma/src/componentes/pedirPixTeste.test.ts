import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { pedirPixTeste } from "./acoes";

const rpc=vi.hoisted(()=>vi.fn());
vi.mock("../lib/acesso/sessao",()=>({obterSessao:async()=>({
  supabase:{rpc},situacao:{unidade_id:"00000000-0000-4000-8000-000000000001"}
})}));
function pedido(){
  const f=new FormData();
  for(const [k,v] of Object.entries({carteira:"credito",contrato:"00000000-0000-4000-8000-000000000010",
    unidade:"00000000-0000-4000-8000-000000000001",asaas:"cus_01",confirmado:"sim"}))f.set(k,v);
  return f;
}
beforeEach(()=>{
  vi.stubEnv("APP_ENV","homologacao");
  vi.stubEnv("ORA_PIX_AUTOMATICO_TESTE","1");
  rpc.mockReset().mockResolvedValue({data:{estado:"aguardando"},error:null});
});
afterEach(()=>{vi.unstubAllEnvs();});
it("envia somente referência da loja, contrato, carteira e cliente de teste",async()=>{
  expect(await pedirPixTeste("",pedido())).toContain("Pedido em teste");
  expect(rpc).toHaveBeenCalledWith("pix_adesao_teste",{p_carteira:"credito",p_contrato:"00000000-0000-4000-8000-000000000010",
    p_unidade:"00000000-0000-4000-8000-000000000001",p_asaas:"cus_01"});
});
it("bloqueia produção e ambiente sem ativação",async()=>{
  vi.stubEnv("APP_ENV","producao");
  await pedirPixTeste("",pedido());
  vi.stubEnv("APP_ENV","homologacao");
  vi.stubEnv("ORA_PIX_AUTOMATICO_TESTE","0");
  await pedirPixTeste("",pedido());
  expect(rpc).not.toHaveBeenCalled();
});
it.each([["unidade","00000000-0000-4000-8000-000000000002"],["carteira","financeira"],["confirmado",""],["asaas","inválido"]])(
  "bloqueia campo divergente %s",async(k,v)=>{
    const f=pedido();f.set(k,v);
    await pedirPixTeste("",f);
    expect(rpc).not.toHaveBeenCalled();
  });
