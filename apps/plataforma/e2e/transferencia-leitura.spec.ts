// Next/React reais, dois contextos de navegador e SQL real no PGlite descartável.
// Supabase HTTP/Auth são fixtures explícitas; nenhum token, foto ou identificador real.
import { spawn,type ChildProcess } from "node:child_process";
import { randomUUID,createHmac,createHash } from "node:crypto";
import { existsSync,readFileSync } from "node:fs";
import { createServer as criarHttp,type Server } from "node:http";
import { createServer } from "node:net";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { expect,test,type BrowserContext } from "@playwright/test";
import { prepareZXingModule,readBarcodes,ZXING_WASM_SHA256 } from "zxing-wasm/reader";
import { comoUsuario,criarBanco,type Sessao } from "../../../packages/banco/src/banco-de-teste";
import { ids,montarCenario } from "../../../packages/banco/src/cenario";

test.skip(Boolean(process.env.ORA_E2E_URL),"Somente build local descartável");
const app=fileURLToPath(new URL("..",import.meta.url)),require=createRequire(import.meta.url);
const s1:Sessao={usuario:ids.dono,sessao:randomUUID()},s2:Sessao={usuario:ids.dono,sessao:randomUUID()};
const sessoes=new Map<string,{sessao:Sessao;usuario:Record<string,unknown>;cookie:string}>();
function sessaoFicticia(s:Sessao){
  const exp=Math.floor(Date.now()/1000)+3600;
  const usuario={id:s.usuario,aud:"authenticated",role:"authenticated",email:"ficticio@example.invalid",app_metadata:{},user_metadata:{},created_at:new Date().toISOString()};
  const enc=(x:unknown)=>Buffer.from(JSON.stringify(x)).toString("base64url");
  const prefixo=enc({alg:"HS256",typ:"JWT"})+"."+enc({sub:s.usuario,session_id:s.sessao,role:"authenticated",aud:"authenticated",exp,iat:exp-3600,aal:"aal1"});
  const token=prefixo+"."+createHmac("sha256","fixture-local-sem-credencial").update(prefixo).digest("base64url");
  const cookie="base64-"+enc({access_token:token,refresh_token:randomUUID(),token_type:"bearer",expires_in:3600,expires_at:exp,user:usuario});
  sessoes.set("Bearer "+token,{sessao:s,usuario,cookie});
  return cookie;
}
let db:Awaited<ReturnType<typeof criarBanco>>,http:Server,filho:ChildProcess|undefined,origem="",logs="";
const cookie1=sessaoFicticia(s1),cookie2=sessaoFicticia(s2);
const erros:string[]=[];
let fila=Promise.resolve();
let segurarEstado: (()=>Promise<void>)|null=null;
test.beforeAll(async()=>{
  test.skip(test.info().project.name!=="computador","O próprio cenário usa desktop e celular independentes");
  test.setTimeout(120_000);
  for(const nome of [".env",".env.local",".env.production",".env.production.local"])expect(existsSync(app+nome),"Fixture não pode ler configuração local").toBe(false);
  db=await criarBanco();await montarCenario(db);
  for(const s of [s1,s2])await comoUsuario(db,s,()=>db.query("select public.selecionar_unidade($1)",[ids.lojaA]));
  // PGlite usa uma conexão; serializar o contexto temporário de role/claims.
  http=criarHttp((req,res)=>{
    fila=fila.then(async()=>{
      res.setHeader("content-type","application/json");
      const enviar=(status:number,dado:unknown)=>{res.statusCode=status;res.end(JSON.stringify(dado));};
      const conta=sessoes.get(req.headers.authorization??"");
      if(!conta){erros.push("auth não previsto");enviar(401,{message:"fixture não autorizada"});return;}
      if(req.url==="/auth/v1/user"&&req.method==="GET"){enviar(200,conta.usuario);return;}
      const partes:Buffer[]=[];for await(const p of req)partes.push(Buffer.from(p));
      const args=JSON.parse(Buffer.concat(partes).toString()||"{}");
      try{
        let dado:unknown;
        if(req.url==="/rest/v1/rpc/molde_da_sessao")dado=await comoUsuario(db,conta.sessao,async()=>(await db.query<{v:unknown}>("select public.molde_da_sessao($1,$2) as v",[args.p_permissoes_da_loja,args.p_permissoes_da_rede])).rows[0]?.v,{criarSessao:false});
        else if(req.url==="/rest/v1/rpc/transferencia_lojas")dado=await comoUsuario(db,conta.sessao,async()=>(await db.query("select * from public.transferencia_lojas()")).rows,{criarSessao:false});
        else if(req.url==="/rest/v1/rpc/transferencia_leitura")dado=await comoUsuario(db,conta.sessao,async()=>(await db.query<{v:unknown}>("select public.transferencia_leitura($1,$2::jsonb) as v",[args.p_acao,JSON.stringify(args.p_dados)])).rows[0]?.v,{criarSessao:false});
        else{erros.push("RPC não previsto");enviar(404,{});return;}
        if(req.url==="/rest/v1/rpc/transferencia_leitura"&&args.p_acao==="estado"&&segurarEstado){
          const segurar=segurarEstado;segurarEstado=null;await segurar();
        }
        enviar(200,dado);
      }catch(e){enviar(403,{code:(e as {code?:string}).code??"42501",message:"fixture recusou"});}
    }).catch(()=>{erros.push("falha fixture");res.statusCode=500;res.end("{}");});
  });
  await new Promise<void>((ok,falha)=>http.listen(0,"127.0.0.1",ok).on("error",falha));
  const enderecoRpc=http.address();
  if(!enderecoRpc||typeof enderecoRpc==="string")throw new Error("Fixture RPC sem porta");
  const reserva=createServer();
  await new Promise<void>((ok,falha)=>reserva.listen(0,"127.0.0.1",ok).on("error",falha));
  const endereco=reserva.address();
  if(!endereco||typeof endereco==="string")throw new Error("Fixture Next sem porta");
  const porta=endereco.port;
  await new Promise<void>((ok,falha)=>reserva.close(e=>e?falha(e):ok()));
  origem=`http://127.0.0.1:${porta}`;
  filho=spawn(process.execPath,[require.resolve("next/dist/bin/next"),"start","-H","127.0.0.1","-p",String(porta)],{
    cwd:app,env:{PATH:process.env.PATH,HOME:process.env.HOME,LANG:"C.UTF-8",
      NODE_OPTIONS:`--import=${fileURLToPath(new URL("./transferencia-leitura.fixture.mjs",import.meta.url))}`,
      ORA_FIXTURE_LEITURA_PORTA:String(enderecoRpc.port),APP_ENV:"development",NEXT_PUBLIC_APP_URL:origem,
      NEXT_PUBLIC_SUPABASE_URL:"https://ora-leitura-fixture.invalid",NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY:"sb_publishable_fixture-ficticia",
      NEXT_TELEMETRY_DISABLED:"1",NODE_ENV:"production"},stdio:["ignore","pipe","pipe"],
  });
  filho.stdout?.on("data",d=>{logs+=String(d);});filho.stderr?.on("data",d=>{logs+=String(d);});
  await expect.poll(()=>logs.includes("Ready in"),{timeout:15000}).toBe(true);
});
test.afterAll(async()=>{
  if(filho&&filho.exitCode===null){const f=filho;await new Promise<void>(ok=>{f.once("exit",()=>ok());f.kill("SIGTERM");});}
  if(http)await new Promise<void>(ok=>http.close(()=>ok()));
  await db?.close();
  expect(erros).toEqual([]);
  expect(logs).not.toContain("FIXTURE-LEITURA: pedido inesperado bloqueado");
});
test("dois contextos: código explícito, leitura cifrada e conferência sem pedir remessa",async({browser},info)=>{
  test.skip(info.project.name!=="computador","O próprio cenário usa desktop e celular independentes");
  test.setTimeout(60_000);
  const externo:string[]=[];
  const preparar=async(c:BrowserContext,cookie:string)=>{
    await c.addCookies([{name:"sb-ora-leitura-fixture-auth-token",value:cookie,url:origem}]);
    await c.route("**/*",async rota=>{
      const u=new URL(rota.request().url());
      if(u.origin!==origem){externo.push(u.origin);return rota.abort();}
      // Prefetch do menu/sino é independente desta prova e não deve tocar outros RPCs.
      if(u.pathname!=="/transferencias/remessa"&&!u.pathname.startsWith("/_next/")&&!u.pathname.startsWith("/icon")&&!u.pathname.startsWith("/apple-icon"))return rota.abort();
      return rota.continue();
    });
    return c.newPage();
  };
  const desktop=await browser.newContext({viewport:{width:1280,height:800}});
  const celular=await browser.newContext({viewport:{width:360,height:640},isMobile:true,hasTouch:true});
  try{
    // O cenário exige os contextos em modo online explícito do navegador. Isso não pressupõe
    // acesso à internet: as duas navegações HTTP 200 abaixo provam o loopback isolado.
    await desktop.setOffline(false);await celular.setOffline(false);
    const d=await preparar(desktop,cookie1),c=await preparar(celular,cookie2);
    const caminho=`/transferencias/remessa?origem=${ids.lojaB}&destino=${ids.lojaA}`;
    expect((await d.goto(origem+caminho))?.status()).toBe(200);
    expect((await c.goto(origem+"/transferencias/remessa"))?.status()).toBe(200);
    await expect.poll(()=>d.evaluate(()=>navigator.onLine),{message:"Contexto desktop online"}).toBe(true);
    await expect.poll(()=>c.evaluate(()=>navigator.onLine),{message:"Contexto celular online"}).toBe(true);
    await expect(d.getByText("Sem internet:",{exact:false})).toHaveCount(0);
    await expect(c.getByText("Sem internet:",{exact:false})).toHaveCount(0);
    await d.getByRole("button",{name:"Gerar código de pareamento"}).click();
    const qr=d.getByRole("img",{name:/QR de pareamento temporário/});
    await expect(qr).toBeVisible();
    const codigo=await d.getByLabel("Código de pareamento (não compartilhe)").inputValue();
    expect(/^ORA-LEITURA\.[0-9a-f]{64}\.[0-9a-f]{64}$/.test(codigo)).toBe(true);
    // Decodifica o próprio SVG rendered em screenshot de Chromium, não uma imagem de cliente/dispositivo.
    const wasm=readFileSync(require.resolve("zxing-wasm/reader/zxing_reader.wasm"));
    expect(createHash("sha256").update(wasm).digest("hex")).toBe(ZXING_WASM_SHA256);
    await prepareZXingModule({overrides:{wasmBinary:new Uint8Array(wasm).buffer,locateFile:p=>{if(p==="zxing_reader.wasm")return require.resolve("zxing-wasm/reader/zxing_reader.wasm");throw new Error("Reader de teste não usa rede");}},fireImmediately:true});
    const qrLido=await readBarcodes(new Uint8Array(await qr.screenshot()),{formats:["QRCode"],tryHarder:true,maxNumberOfSymbols:1});
    expect(qrLido[0]?.text===codigo).toBe(true);
    await c.getByRole("button",{name:"Enviar leitura ao computador"}).click();
    await c.getByLabel("Código mostrado no computador").fill(qrLido[0]!.text);
    await c.getByLabel("Código do produto",{exact:true}).fill("00012345678905");
    await c.getByRole("button",{name:"Enviar esta leitura"}).click();
    await expect(c.getByRole("status").filter({hasText:"Leitura enviada"})).toBeVisible();
    const receber=d.getByRole("button",{name:"Receber na busca deste rascunho"});
    await expect(receber).toBeVisible();
    await expect(d.getByLabel("Buscar produto")).toHaveValue("");
    await receber.click();
    await expect(d.getByLabel("Buscar produto")).toHaveValue("00012345678905");
    await expect(d.getByText("Nenhum produto na remessa ainda.")).toBeVisible();
    expect(d.url()).toBe(origem+caminho);
    expect(c.url()).toBe(origem+"/transferencias/remessa");
    await fila;
    expect((await db.query<{n:number}>("select count(*)::int as n from privado.transferencia_leitura_temporaria")).rows[0]?.n).toBe(0);
    expect(logs.includes(codigo.split(".")[1]!)||logs.includes(codigo.split(".")[2]!)||logs.includes("00012345678905")).toBe(false);
    const gerar=async()=>{
      await d.getByRole("button",{name:"Gerar código de pareamento"}).click();
      return d.getByLabel("Código de pareamento (não compartilhe)").inputValue();
    };
    const enviarCelular=async (par:string)=>{
      await c.getByRole("button",{name:"Enviar leitura ao computador"}).click();
      await c.getByLabel("Código mostrado no computador").fill(par);
      await c.getByLabel("Código do produto",{exact:true}).fill("00012345678906");
      await c.getByRole("button",{name:"Enviar esta leitura"}).click();
    };
    // Rascunho diferente depois de chegar a leitura: não preencher nem aproveitar automaticamente.
    const antigo=await gerar();
    await enviarCelular(antigo);
    await expect(d.getByRole("button",{name:"Receber na busca deste rascunho"})).toBeVisible();
    // Distingue clique perdido do submit entregue ao Next/Form sem navegação.
    let enviosDasLojas=0;
    await d.exposeBinding("oraFixtureEnvioDasLojas",()=>{enviosDasLojas++;});
    await d.evaluate(()=>{
      const f=document.querySelector<HTMLSelectElement>("select[name=origem]")?.form;
      if(!f)throw new Error("Formulário das lojas não encontrado");
      f.addEventListener("submit",()=>{void (window as Window & {oraFixtureEnvioDasLojas?:()=>Promise<void>}).oraFixtureEnvioDasLojas?.();},{capture:true,once:true});
    });
    const seletorOrigem=d.getByLabel("De (origem)");
    await seletorOrigem.selectOption(ids.lojaC);
    await expect(seletorOrigem).toHaveValue(ids.lojaC);
    // A leitura está pronta, mas o envio da troca de lojas é barrado pelo AvisoDeRede
    // quando a própria rede do contexto está offline: o evento não chega ao formulário.
    await desktop.setOffline(true);
    await expect.poll(()=>d.evaluate(()=>navigator.onLine)).toBe(false);
    await expect(d.getByRole("alert").filter({hasText:"Sem internet: nada é gravado"})).toBeVisible();
    await d.getByRole("button",{name:"Usar estas lojas"}).click();
    await expect(d.getByRole("alert").filter({hasText:"o envio não saiu do aparelho e nada foi gravado"})).toBeVisible();
    expect(enviosDasLojas).toBe(0);
    expect(d.url()).toBe(origem+caminho);
    await expect(d.getByRole("button",{name:"Receber na busca deste rascunho"})).toBeVisible();
    await desktop.setOffline(false);
    await expect.poll(()=>d.evaluate(()=>navigator.onLine),{message:"Contexto desktop reconectado"}).toBe(true);
    await expect(d.getByText("Sem internet:",{exact:false})).toHaveCount(0);
    // Revalida uma resposta HTTP real sem mudar o rascunho nem contornar o submit.
    expect(await d.evaluate(async()=> (await fetch(location.href,{cache:"no-store"})).status)).toBe(200);
    await expect(seletorOrigem).toHaveValue(ids.lojaC);
    await d.getByRole("button",{name:"Usar estas lojas"}).click();
    await expect.poll(()=>enviosDasLojas,{message:"Submit das lojas entregue ao navegador"}).toBe(1);
    await expect(d).toHaveURL(new RegExp(`origem=${ids.lojaC}`));
    await expect(d.getByRole("button",{name:"Receber na busca deste rascunho"})).toHaveCount(0);
    // O campo pode preservar digitação prévia na navegação do cliente, mas a segunda leitura nunca foi aplicada.
    expect(await d.getByLabel("Buscar produto").inputValue()).not.toBe("00012345678906");
    await fila;
    // Reproduz a concorrência: o poll de estado já leu o banco, mas sua resposta
    // ainda está pendente quando o operador escolhe outras lojas e envia o formulário.
    let consultaPendente=false;
    let soltar!:()=>void;
    const portao=new Promise<void>(ok=>{soltar=ok;});
    segurarEstado=async()=>{consultaPendente=true;await portao;};
    try{
      await gerar();
      await expect.poll(()=>consultaPendente).toBe(true);
      await d.getByLabel("De (origem)").selectOption(ids.lojaB);
      await d.evaluate(()=>{
        const form=document.querySelector<HTMLSelectElement>("select[name=origem]")?.form;
        if(!form)throw new Error("Formulário das lojas não encontrado");
        form.addEventListener("submit",()=>{document.documentElement.dataset.trocaPendente="sim";},{capture:true,once:true});
      });
      await Promise.all([
        d.getByRole("button",{name:"Usar estas lojas"}).click(),
        expect(d.locator("html")).toHaveAttribute("data-troca-pendente","sim").finally(()=>soltar()),
      ]);
      await expect(d).toHaveURL(new RegExp(`origem=${ids.lojaB}`));
      await expect(d.getByRole("img",{name:/QR de pareamento temporário/})).toHaveCount(0);
      await expect(d.getByRole("button",{name:"Receber na busca deste rascunho"})).toHaveCount(0);
    }finally{soltar();segurarEstado=null;}
    await fila;
    // Expiração reproduzida no banco descartável antes do consumo.
    const expira=await gerar();
    await enviarCelular(expira);
    await expect(d.getByRole("button",{name:"Receber na busca deste rascunho"})).toBeVisible();
    await fila;await db.exec("update privado.transferencia_leitura_temporaria set expira_em=clock_timestamp()-interval '1 second'");
    await d.getByRole("button",{name:"Receber na busca deste rascunho"}).click();
    await expect(d.getByRole("status").filter({hasText:"Leitura indisponível"})).toBeVisible();
    // Outra unidade do mesmo usuário no celular não pode enviar ao desktop.
    await fila;await comoUsuario(db,s2,()=>db.query("select public.selecionar_unidade($1)",[ids.lojaB]),{criarSessao:false});
    await c.reload();
    const errado=await gerar();
    await enviarCelular(errado);
    await expect(c.getByRole("status").filter({hasText:"Leitura indisponível"})).toBeVisible();
    await expect(d.getByRole("button",{name:"Receber na busca deste rascunho"})).toHaveCount(0);
    await d.getByRole("button",{name:"Encerrar pareamento"}).click();
    await expect(d.getByRole("status").filter({hasText:"Pareamento encerrado"})).toBeVisible();
    await fila;
    expect(externo).toEqual([]);
    expect(logs.includes("00012345678906")||logs.includes(antigo.split(".")[1]!)||logs.includes(expira.split(".")[1]!)||logs.includes(errado.split(".")[1]!)).toBe(false);
    expect((await db.query<{n:number}>("select count(*)::int as n from public.transferencias")).rows[0]?.n).toBe(0);
  }finally{await desktop.close();await celular.close();}
});
