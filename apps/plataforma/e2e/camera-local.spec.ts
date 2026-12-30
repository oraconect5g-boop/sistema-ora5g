// Browser real, sem dispositivo e sem banco: carrega o MESMO leitor local da aplicação sobre fixtures sintéticas.
// Não executa contra domínio externo, nem usa imagens da câmera/cliente; writer só gera fixtures no Node.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import ts from "typescript";
import { prepareZXingModule, writeBarcode, ZXING_WASM_SHA256 } from "zxing-wasm/writer";
const cameraLocal = JSON.parse(readFileSync(new URL("../camera-local.json",import.meta.url),"utf8")) as { caminho:string; bytes:number; versao:string; sha256:string; integridade:string };

test.skip(Boolean(process.env.ORA_E2E_URL), "Somente build local descartável");
const require = createRequire(import.meta.url);
const diretorio = join(dirname(require.resolve("barcode-detector/ponyfill")), "../es");
const prefixo = "/__fixture_camera";
const moduloOriginal = readFileSync(new URL("../src/lib/catalogo/detector-camera.ts", import.meta.url), "utf8");
const modulo = ts.transpileModule(moduloOriginal.replace('import cameraLocal from "../../../camera-local.json";',
  "const cameraLocal = "+JSON.stringify(cameraLocal)+";"), { compilerOptions: {target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext} }).outputText;

type Fixture={valor:string; imagem:string};
let fixtures: Fixture[];
test.beforeAll(async()=>{
  const bytes=readFileSync(require.resolve("zxing-wasm/writer/zxing_writer.wasm"));
  expect(createHash("sha256").update(bytes).digest("hex")).toBe(ZXING_WASM_SHA256);
  await prepareZXingModule({overrides:{wasmBinary:new Uint8Array(bytes).buffer,locateFile:(p:string)=>{if(p==="zxing_writer.wasm")return require.resolve("zxing-wasm/writer/zxing_writer.wasm");throw new Error("Writer de teste não usa rede");}},fireImmediately:true});
  fixtures=[];
  for(const [formato,valor] of [["EAN13","5901234123457"],["QRCode","ORA-FICTICIO-QR"],["Code128","0001234567890"]] as const){
    const r=await writeBarcode(valor,{format:formato,scale:4,addQuietZones:true,addHRT:false});
    if(!r.image) throw new Error("Fixture sintética indisponível");
    fixtures.push({valor,imagem:Buffer.from(await r.image.arrayBuffer()).toString("base64")});
  }
});

async function abrir(page:Page,baseURL:string,wasmPermitido:boolean,assetFalha=false){
  const origem=new URL(baseURL).origin;
  expect(new URL(origem).hostname).toBe("127.0.0.1");
  const externos:string[]=[],pedidos:string[]=[];
  const mapa=JSON.stringify({imports:{"barcode-detector/ponyfill":prefixo+"/ponyfill.js"}});
  await page.route("**/*",async rota=>{
    const u=new URL(rota.request().url());
    if(u.origin!==origem){externos.push(u.origin);return rota.abort();}
    pedidos.push(u.pathname);
    if(u.pathname===prefixo) return rota.fulfill({contentType:"text/html",headers:{
      "Content-Security-Policy":`default-src 'none'; script-src 'self' 'nonce-ora-camera'${wasmPermitido?" 'wasm-unsafe-eval'":""}; connect-src 'self'; img-src blob: data:`,
    },body:`<!doctype html><meta charset="utf-8"><script type="importmap" nonce="ora-camera">${mapa}</script><p>Fixture fictícia</p>`});
    if(u.pathname===prefixo+"/detector.js") return rota.fulfill({contentType:"application/javascript",body:modulo});
    if(u.pathname===prefixo+"/ponyfill.js"||u.pathname===prefixo+"/zxing-exported.js"){
      return rota.fulfill({contentType:"application/javascript",body:readFileSync(join(diretorio,u.pathname.split("/").at(-1)!))});
    }
    if(u.pathname===cameraLocal.caminho && assetFalha) return rota.fulfill({status:404,body:"Asset ausente"});
    if(u.pathname===cameraLocal.caminho) return rota.continue(); // o WASM vem do build/HTTP real, não do mock
    return rota.abort();
  });
  await page.goto(origem+prefixo);
  return {externos,pedidos};
}

test("nativo completo não carrega fallback; nativo sem consulta de formatos cede ao leitor local",async({page,baseURL},info)=>{
  const {externos,pedidos}=await abrir(page,baseURL!,true);
  const nativo=await page.evaluate(async prefix=>{
    const m=await import(prefix+"/detector.js");
    Object.defineProperty(globalThis,"BarcodeDetector",{configurable:true,value:class{
      static async getSupportedFormats(){return m.FORMATOS_DA_CAMERA;}
      async detect(){return [{rawValue:"NATIVO-FICTICIO"}];}
    }});
    return (await (await m.criarDetectorDaCamera()).detect(document.createElement("canvas")))[0]?.rawValue;
  },prefixo);
  expect(nativo).toBe("NATIVO-FICTICIO");
  expect(pedidos.some(p=>p.includes("ponyfill")||p.endsWith(".wasm"))).toBe(false);
  const resposta=page.waitForResponse(r=>new URL(r.url()).pathname===cameraLocal.caminho);
  const resultado=await page.evaluate(async ({prefix,fixtures})=>{
    let construcoesNativas=0, leiturasNativas=0;
    Object.defineProperty(globalThis,"BarcodeDetector",{configurable:true,value:class{
      constructor(){construcoesNativas++;}
      async detect(){leiturasNativas++;return [];}
    }});
    const m=await import(prefix+"/detector.js");
    const inicio=performance.now();
    const detector=await m.criarDetectorDaCamera();
    const carregamentoMs=performance.now()-inicio;
    const imagens=await Promise.all(fixtures.map(async f=>createImageBitmap(new Blob([Uint8Array.from(atob(f.imagem),c=>c.charCodeAt(0))],{type:"image/png"}))));
    const lidos:string[][]=[];
    for(const imagem of imagens){
      const canvas=document.createElement("canvas");canvas.width=imagem.width;canvas.height=imagem.height;
      canvas.getContext("2d")!.drawImage(imagem,0,0);
      lidos.push((await detector.detect(canvas)).map((x:{rawValue:string})=>x.rawValue));
    }
    const par=document.createElement("canvas");par.width=imagens[0]!.width+imagens[2]!.width+80;par.height=Math.max(imagens[0]!.height,imagens[2]!.height)+40;
    const ctx=par.getContext("2d")!;ctx.fillStyle="white";ctx.fillRect(0,0,par.width,par.height);
    ctx.drawImage(imagens[0]!,10,10);ctx.drawImage(imagens[2]!,imagens[0]!.width+50,10);
    const dois=(await detector.detect(par)).map((x:{rawValue:string})=>x.rawValue).sort();
    imagens.forEach(i=>i.close());
    await m.criarDetectorDaCamera();
    return {lidos,dois,carregamentoMs,construcoesNativas,leiturasNativas};
  },{prefix:prefixo,fixtures});
  const r=await resposta;
  expect(r.status()).toBe(200);
  expect(r.headers()["content-type"]).toContain("application/wasm");
  expect(r.headers()["cache-control"]).toContain("immutable");
  expect(resultado.construcoesNativas).toBe(0);
  expect(resultado.leiturasNativas).toBe(0);
  expect(resultado.lidos).toEqual(fixtures.map(f=>[f.valor]));
  expect(resultado.dois).toEqual([fixtures[0]!.valor,fixtures[2]!.valor].sort());
  expect(pedidos.filter(p=>p===cameraLocal.caminho)).toHaveLength(1);
  expect(externos).toEqual([]);
  await info.attach("medição local do fallback", {body:JSON.stringify({bytes:cameraLocal.bytes,carregamentoMs:resultado.carregamentoMs}),contentType:"application/json"});
});

test("CSP não enfraquecida: sem wasm-unsafe-eval a inicialização falha, sem CDN",async({page,baseURL})=>{
  const {externos}=await abrir(page,baseURL!,false);
  const falhou=await page.evaluate(async prefix=>{
    Object.defineProperty(globalThis,"BarcodeDetector",{configurable:true,value:undefined});
    const m=await import(prefix+"/detector.js");
    try{await m.criarDetectorDaCamera();return false;}catch{return true;}
  },prefixo);
  expect(falhou).toBe(true);expect(externos).toEqual([]);
});

test("asset ausente falha sem rede externa nem tentativa de writer",async({page,baseURL})=>{
  const {externos,pedidos}=await abrir(page,baseURL!,true,true);
  const falhou=await page.evaluate(async prefix=>{
    Object.defineProperty(globalThis,"BarcodeDetector",{configurable:true,value:undefined});
    const m=await import(prefix+"/detector.js");
    try{await m.criarDetectorDaCamera();return false;}catch{return true;}
  },prefixo);
  expect(falhou).toBe(true);expect(externos).toEqual([]);
  expect(pedidos.filter(p=>p.endsWith(".wasm"))).toEqual([cameraLocal.caminho]);
});

test("UPC-A e EAN13 com zero inicial: conserva resposta bruta sem normalizar nem inferir pack",async({page,baseURL},info)=>{
  const {externos}=await abrir(page,baseURL!,true);
  const pares:Fixture[]=[];
  for (const [formato,valor] of [["UPCA","123456789012"],["EAN13","0123456789012"],["ITF","00012345678905"]] as const) {
    const r=await writeBarcode(valor,{format:formato,scale:4,addQuietZones:true,addHRT:false});
    if(!r.image) throw new Error("Fixture UPC/GTIN sintética indisponível");
    pares.push({valor,imagem:Buffer.from(await r.image.arrayBuffer()).toString("base64")});
  }
  const resultado=await page.evaluate(async({prefix,pares})=>{
    const m=await import(prefix+"/detector.js");
    const nativo:string[]=[];
    for(const p of pares){
      Object.defineProperty(globalThis,"BarcodeDetector",{configurable:true,value:class{
        static async getSupportedFormats(){return m.FORMATOS_DA_CAMERA;}
        async detect(){return [{rawValue:p.valor}];}
      }});
      nativo.push((await (await m.criarDetectorDaCamera()).detect(document.createElement("canvas")))[0]!.rawValue);
    }
    Object.defineProperty(globalThis,"BarcodeDetector",{configurable:true,value:undefined});
    const detector=await m.criarDetectorDaCamera(), fallback:string[][]=[];
    for(const p of pares){
      const imagem=await createImageBitmap(new Blob([Uint8Array.from(atob(p.imagem),c=>c.charCodeAt(0))],{type:"image/png"}));
      const canvas=document.createElement("canvas");canvas.width=imagem.width;canvas.height=imagem.height;
      canvas.getContext("2d")!.drawImage(imagem,0,0);imagem.close();
      fallback.push((await detector.detect(canvas)).map((x:{rawValue:string})=>x.rawValue));
    }
    return {nativo,fallback};
  },{prefix:prefixo,pares});
  expect(resultado.nativo).toEqual(pares.map(p=>p.valor));
  // UPC-A e EAN13 iniciando em zero podem produzir barras iguais: não inventar o dígito do rótulo.
  for(const retorno of resultado.fallback.slice(0,2)){
    expect(retorno).toHaveLength(1);
    expect(["123456789012","0123456789012"]).toContain(retorno[0]);
  }
  expect(resultado.fallback[2]).toEqual(["00012345678905"]);
  expect(externos).toEqual([]);
  await info.attach("representação bruta UPC e GTIN em fixtures", {body:JSON.stringify(resultado),contentType:"application/json"});
  console.info("Representação das fixtures UPC/GTIN:",JSON.stringify(resultado));
});
