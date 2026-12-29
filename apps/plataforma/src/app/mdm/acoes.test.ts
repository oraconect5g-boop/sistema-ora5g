import { beforeEach,describe,expect,it,vi } from "vitest";
const c=vi.hoisted(()=>({permissoes:new Set<string>(),rpc:vi.fn()}));
vi.mock("next/navigation",()=>({redirect:(url:string)=>{throw new Error("redirect:"+url);}}));
vi.mock("../../lib/acesso/sessao",()=>({obterSessao:async()=>({molde:{permissoes:c.permissoes},supabase:{rpc:c.rpc}})}));
import { cadastrarMdm } from "./acoes";
import { lerAtivosMdm } from "./regras";
import { montarMenu } from "../../lib/acesso/menu";
const ativo={id:"00000000-0000-4000-8000-000000000001",patrimonio:"ORA-001",plataforma:"android",situacao:"inscricao_nao_verificada"};
const f=(over:Record<string,string>={})=>{const d=new FormData();for(const [k,v] of Object.entries({patrimonio:"ora-001",plataforma:"android",termo:"termo-001",corporativo:"sim",chave:"chave-teste-001",...over}))d.set(k,v);return d;};
beforeEach(()=>{c.permissoes.clear();c.rpc.mockReset();});
describe("MDM cadastro corporativo",()=>{
  it("menu por permissão, sem ampliar perfis",()=>{
    expect(montarMenu(new Set()).visiveis).not.toContain("mdm");
    expect(montarMenu(new Set(["mdm.consultar"])).visiveis).toContain("mdm");
  });
  it("não envia RPC sem autorização ou declaração/identificadores válidos",async()=>{
    expect((await cadastrarMdm({erro:""},f())).erro).toContain("não autorizado");
    c.permissoes.add("mdm.cadastrar");
    for(const dados of [f({corporativo:"nao"}),f({termo:""}),f({plataforma:"outro"}),f({patrimonio:"<script>"})])expect((await cadastrarMdm({erro:""},dados)).erro).toContain("Confira");
    const duplicado=f();duplicado.append("patrimonio","ORA-002");
    expect((await cadastrarMdm({erro:""},duplicado)).erro).toContain("Confira");
    expect(c.rpc).not.toHaveBeenCalled();
  });
  it("envia só código, plataforma, referência e declaração; não afirma inscrição",async()=>{
    c.permissoes.add("mdm.cadastrar");c.rpc.mockResolvedValue({data:ativo,error:null});
    await expect(cadastrarMdm({erro:""},f())).rejects.toThrow("redirect:/mdm");
    expect(c.rpc).toHaveBeenCalledExactlyOnceWith("mdm_registrar_ativo",{p_patrimonio:"ORA-001",p_plataforma:"android",p_termo:"TERMO-001",p_corporativo:true,p_chave:"chave-teste-001"});
  });
  it("falha ou resposta inesperada não confirma e não reenvia",async()=>{
    c.permissoes.add("mdm.cadastrar");c.rpc.mockResolvedValue({data:{...ativo,situacao:"inscrito"},error:null});
    expect((await cadastrarMdm({erro:""},f())).erro).toContain("não confirmada");
    expect(c.rpc).toHaveBeenCalledTimes(1);
    expect(lerAtivosMdm([{...ativo,situacao:"inscrito"}])).toBeNull();
    expect(lerAtivosMdm([ativo,ativo])).toBeNull();
    expect(lerAtivosMdm([ativo])).toEqual([ativo]);
  });
});
