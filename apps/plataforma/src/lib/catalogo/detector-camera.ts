// A câmera nativa não carrega a dependência. Fallback utiliza exclusivamente o reader fixado da Ora.
import cameraLocal from "../../../camera-local.json";

export const FORMATOS_DA_CAMERA = ["ean_13", "ean_8", "upc_a", "upc_e", "code_128", "code_39", "itf", "qr_code"] as const;
export type DetectorDaCamera = { detect: (fonte: HTMLVideoElement | HTMLCanvasElement) => Promise<{ rawValue: string }[]> };
type ConstrutorDeDetector = {
  new (opcoes: { formats: string[] }): DetectorDaCamera;
  getSupportedFormats?: () => Promise<readonly string[]>;
};
const construtor = () => (globalThis as unknown as { BarcodeDetector?: ConstrutorDeDetector }).BarcodeDetector;

type Modulo = typeof import("barcode-detector/ponyfill");
let inicializacao: Promise<Modulo> | null = null;
async function prepararLeitorLocal(): Promise<Modulo> {
  const modulo = await import("barcode-detector/ponyfill");
  if (modulo.ZXING_WASM_VERSION !== cameraLocal.versao || modulo.ZXING_WASM_SHA256 !== cameraLocal.sha256) throw new Error("Leitor local incompatível");
  const controle = new AbortController();
  const limite = setTimeout(() => controle.abort(), 12000);
  try {
    const resposta = await fetch(cameraLocal.caminho, {
      credentials: "omit", redirect: "error", integrity: cameraLocal.integridade, mode: "same-origin", signal: controle.signal,
    });
    if (!resposta.ok || resposta.headers.get("content-type")?.split(";")[0]?.trim() !== "application/wasm") throw new Error("Leitor local indisponível");
    const bytes = await resposta.arrayBuffer();
    if (bytes.byteLength !== cameraLocal.bytes) throw new Error("Tamanho do leitor local incorreto");
    const digest = await crypto.subtle.digest("SHA-256", bytes);
    const hex = Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2,"0")).join("");
    if (hex !== cameraLocal.sha256) throw new Error("Hash do leitor local incorreto");
    if (controle.signal.aborted) throw new Error("Leitor local demorou");
    const abortado = new Promise<never>((_, rejeitar) => {
      controle.signal.addEventListener("abort", () => rejeitar(new Error("Leitor local demorou")), { once: true });
    });
    await Promise.race([modulo.prepareZXingModule({
      overrides: { wasmBinary: bytes, locateFile: (p: string) => {
        if (p === "zxing_reader.wasm") return cameraLocal.caminho;
        throw new Error("Artefato de câmera inesperado");
      } },
      fireImmediately: true,
    }), abortado]);
    return modulo;
  } finally { clearTimeout(limite); }
}
export async function criarDetectorDaCamera(): Promise<DetectorDaCamera> {
  const Nativo = construtor();
  if (Nativo) {
    try {
      const suportados = Nativo.getSupportedFormats ? await Nativo.getSupportedFormats() : FORMATOS_DA_CAMERA;
      if (FORMATOS_DA_CAMERA.every(f => suportados.includes(f))) return new Nativo({ formats: [...FORMATOS_DA_CAMERA] });
    } catch {
      // Implementação nativa parcial ou incompatível: tenta o leitor local, sem trocar a câmera.
    }
  }
  if (!inicializacao) inicializacao = prepararLeitorLocal().catch((erro: unknown) => { inicializacao = null; throw erro; });
  const modulo = await inicializacao;
  return new modulo.BarcodeDetector({ formats: [...FORMATOS_DA_CAMERA] });
}
