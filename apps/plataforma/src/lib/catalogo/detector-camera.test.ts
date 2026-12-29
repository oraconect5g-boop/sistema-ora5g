import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import manifesto from "../../../camera-local.json";

const mocks=vi.hoisted(()=>({preparar:vi.fn(),criar:vi.fn()}));
vi.mock("barcode-detector/ponyfill",()=>({
  ZXING_WASM_VERSION:"3.1.9",ZXING_WASM_SHA256:"98354cd653ca45dd875673c34ab4b0e995672f3eda758d6ab79a1ed8b77811f1",
  prepareZXingModule:mocks.preparar,
  BarcodeDetector:class { constructor(options:unknown){ mocks.criar(options); } async detect(){return[];} },
}));
const bytes=readFileSync(createRequire(import.meta.url).resolve("zxing-wasm/reader/zxing_reader.wasm"));
function resposta(){return new Response(new Uint8Array(bytes),{headers:{"content-type":"application/wasm"}});}
beforeEach(()=>{
  vi.resetModules();vi.clearAllMocks();
  mocks.preparar.mockResolvedValue(undefined);
  vi.stubGlobal("BarcodeDetector",undefined);
  vi.stubGlobal("fetch",vi.fn(async()=>resposta()));
});
afterEach(()=>vi.unstubAllGlobals());

it("nativo completo usa exclusivamente o construtor nativo",async()=>{
  const { criarDetectorDaCamera, FORMATOS_DA_CAMERA }=await import("./detector-camera");
  const criar=vi.fn();
  vi.stubGlobal("BarcodeDetector",class { static async getSupportedFormats(){return FORMATOS_DA_CAMERA;} constructor(o:unknown){criar(o);} async detect(){return[];} });
  await criarDetectorDaCamera();
  expect(criar).toHaveBeenCalledWith({formats:[...FORMATOS_DA_CAMERA]});
  expect(fetch).not.toHaveBeenCalled();expect(mocks.preparar).not.toHaveBeenCalled();
});
it("quando nativo incompleto, fallback local verifica hash, passa bytes e limita locateFile; cache só em memória",async()=>{
  vi.stubGlobal("BarcodeDetector",class { static async getSupportedFormats(){return ["qr_code"];} constructor(){throw Error("não usar");} });
  const { criarDetectorDaCamera }=await import("./detector-camera");
  await criarDetectorDaCamera();await criarDetectorDaCamera();
  expect(fetch).toHaveBeenCalledTimes(1);expect(fetch).toHaveBeenCalledWith(manifesto.caminho,expect.objectContaining({mode:"same-origin",redirect:"error",credentials:"omit",integrity:manifesto.integridade}));
  expect(mocks.preparar).toHaveBeenCalledTimes(1);expect(mocks.criar).toHaveBeenCalledTimes(2);
  const config=mocks.preparar.mock.calls[0]![0].overrides;
  expect(config.wasmBinary.byteLength).toBe(manifesto.bytes);
  expect(config.locateFile("zxing_reader.wasm")).toBe(manifesto.caminho);
  expect(()=>config.locateFile("https://outro.invalid/writer.wasm")).toThrow();
});
it("nativo sem consulta dos formatos não é usado mesmo que aceite opções silenciosamente",async()=>{
  const construir=vi.fn();
  const detectar=vi.fn(async()=>[]);
  vi.stubGlobal("BarcodeDetector",class { constructor(o:unknown){construir(o);} detect=detectar; });
  const { criarDetectorDaCamera, FORMATOS_DA_CAMERA }=await import("./detector-camera");
  const detector=await criarDetectorDaCamera();
  expect(construir).not.toHaveBeenCalled();expect(detectar).not.toHaveBeenCalled();
  expect(fetch).toHaveBeenCalledExactlyOnceWith(manifesto.caminho,expect.objectContaining({mode:"same-origin",redirect:"error",credentials:"omit",integrity:manifesto.integridade}));
  expect(mocks.preparar).toHaveBeenCalledOnce();
  const config=mocks.preparar.mock.calls[0]![0].overrides;
  expect(Buffer.from(config.wasmBinary)).toEqual(bytes);
  expect(mocks.criar).toHaveBeenCalledExactlyOnceWith({formats:[...FORMATOS_DA_CAMERA]});
  expect(await detector.detect({} as HTMLCanvasElement)).toEqual([]);
});
it("hash inválido falha antes de instanciar; nova abertura pode tentar novamente",async()=>{
  const outro=new Uint8Array(bytes);outro[0]=(outro[0]??0)^1;
  vi.mocked(fetch).mockResolvedValueOnce(new Response(outro,{headers:{"content-type":"application/wasm"}}));
  const { criarDetectorDaCamera }=await import("./detector-camera");
  await expect(criarDetectorDaCamera()).rejects.toThrow("Hash");
  expect(mocks.preparar).not.toHaveBeenCalled();
  await criarDetectorDaCamera();expect(mocks.preparar).toHaveBeenCalledTimes(1);
});
it("falha de MIME/rede/CSP nunca cai em CDN",async()=>{
  const { criarDetectorDaCamera }=await import("./detector-camera");
  vi.mocked(fetch).mockResolvedValueOnce(new Response("x",{headers:{"content-type":"text/html"}}));
  await expect(criarDetectorDaCamera()).rejects.toThrow("indisponível");
  vi.mocked(fetch).mockRejectedValueOnce(new Error("sem rede"));
  await expect(criarDetectorDaCamera()).rejects.toThrow("sem rede");
  mocks.preparar.mockRejectedValueOnce(new Error("CSP"));
  await expect(criarDetectorDaCamera()).rejects.toThrow("CSP");
  for(const [url] of vi.mocked(fetch).mock.calls) expect(url).toBe(manifesto.caminho);
});
