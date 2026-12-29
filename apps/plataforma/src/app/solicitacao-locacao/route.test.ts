import { afterEach,beforeEach,describe,expect,it,vi } from "vitest";
import { hashToken,COOKIE_SOLICITACAO } from "../../lib/locacao/solicitacao";
const rpc=vi.hoisted(()=>vi.fn());
vi.mock("@supabase/supabase-js",()=>({createClient:()=>({rpc})}));
vi.mock("../../lib/supabase/configuracao",()=>({configuracaoSupabase:()=>({url:"https://ficticio.example",chavePublica:"publica-ficticia"})}));
import { GET,POST } from "./route";
const token="A".repeat(43),url="https://ora.example/solicitacao-locacao";
const post=(x:unknown,origem="https://ora.example",headers:Record<string,string>={})=>new Request(url,{method:"POST",headers:{"Content-Type":"application/json",origin:origem,...headers},body:JSON.stringify(x)});
const aviso="canal-sem-coleta-v1";
beforeEach(()=>{vi.stubEnv("ORA_LOCACAO_SOLICITACAO","1");vi.stubEnv("NEXT_PUBLIC_APP_URL","https://ora.example");rpc.mockReset().mockResolvedValue({data:true,error:null});});
afterEach(()=>vi.unstubAllEnvs());
describe("canal informativo sem coleta",()=>{
 it("flag off recusa POST, GET informativo não grava nem consulta",async()=>{
  vi.stubEnv("ORA_LOCACAO_SOLICITACAO","");expect((await POST(post({token,aviso}))).status).toBe(404);
  const r=await GET(new Request(url));expect(await r.text()).toContain("desabilitado");expect(r.headers.get("cache-control")).toContain("no-store");expect(rpc).not.toHaveBeenCalled();
 });
 it("origem falsa, host forjado, corpo extra e grande recusados sem RPC",async()=>{
  expect((await POST(post({token,aviso},"https://mal.example",{host:"ora.example","x-forwarded-host":"ora.example"}))).status).toBe(404);
  expect((await POST(post({token,aviso},"https://ora.example",{host:"mal.example","x-forwarded-host":"ora.example"}))).status).toBe(404);
  expect((await POST(post({token,aviso,cliente:"não aceito"}))).status).toBe(404);
  expect((await POST(post({token:"x".repeat(600),aviso}))).status).toBe(404);expect(rpc).not.toHaveBeenCalled();
 });
 it("troca única só hashes, cookie seguro, recusa replay sem divulgar credencial",async()=>{
  const r=await POST(post({token,aviso}));expect(r.status).toBe(200);expect(await r.json()).toEqual({ok:true});
  expect(rpc).toHaveBeenCalledWith("locacao_solicitacao_abrir",{p_token_hash:hashToken(token),p_sessao_hash:expect.stringMatching(/^[0-9a-f]{64}$/),p_aviso:aviso});
  const cookie=r.headers.get("set-cookie")??"";expect(cookie).toContain(COOKIE_SOLICITACAO+"=");expect(cookie).toContain("Secure; HttpOnly; SameSite=Strict");expect(cookie).not.toContain(token);
  rpc.mockResolvedValueOnce({data:false,error:null});const novo=await POST(post({token,aviso}));expect(novo.status).toBe(404);expect(novo.headers.get("set-cookie")).toBeNull();
 });
 it("GET apenas confere hash da sessão, sem refletir token, identidade ou arquivo",async()=>{
  const r=await GET(new Request(url,{headers:{cookie:COOKIE_SOLICITACAO+"="+token}}));const html=await r.text();
  expect(rpc).toHaveBeenCalledOnce();expect(rpc).toHaveBeenCalledWith("locacao_solicitacao_sessao",{p_sessao_hash:hashToken(token)});
  expect(html).not.toContain(token);expect(html).toContain("identidade não foi confirmada");expect(html).not.toContain('type="file"');
  expect(r.headers.get("referrer-policy")).toBe("no-referrer");expect(r.headers.get("x-robots-tag")).toContain("noindex");expect(r.headers.get("content-security-policy")).toContain("default-src 'none'");expect(r.headers.get("cache-control")).toContain("no-store");
 });
});
