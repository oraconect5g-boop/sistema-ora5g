import { setImmediate } from "node:timers/promises";
import { afterEach, expect, it, vi } from "vitest";
import { LerCodigo } from "./LerCodigo";

// Exercita o efeito com o diálogo aberto, sem DOM nem dispositivo.
const tela = vi.hoisted(() => ({
  aviso: vi.fn(), aberto: vi.fn(), video: { play: vi.fn() },
  efeito: vi.fn<() => (() => void) | undefined>(),
}));
vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  useState: (inicial: unknown) => inicial === false ? [true, tela.aberto] : [null, tela.aviso],
  useRef: () => ({ current: tela.video }),
  useEffect: (efeito: () => (() => void) | undefined) => tela.efeito.mockImplementation(efeito),
}));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

function preparar(detector: unknown, transferencia = false) {
  class AreaDeTexto {}
  const campo = Object.assign(transferencia ? new AreaDeTexto() : {}, {
    value: "anterior", dispatchEvent: vi.fn(), form: { requestSubmit: vi.fn() },
  });
  const stop = vi.fn();
  const getUserMedia = vi.fn(async () => ({ getTracks: () => [{ stop }] }));
  vi.stubGlobal("BarcodeDetector", detector);
  vi.stubGlobal("navigator", { mediaDevices: { getUserMedia } });
  vi.stubGlobal("HTMLTextAreaElement", AreaDeTexto);
  vi.stubGlobal("document", { getElementById: (id: string) => id === "campo" ? campo : null });
  LerCodigo({ alvo: "campo", enviar: !transferencia, identificador: transferencia });
  return { campo, getUserMedia, stop };
}

it("mantém a entrada manual/USB quando o construtor rejeita os formatos", async () => {
  const recebeu = vi.fn();
  const { campo, getUserMedia } = preparar(class {
    constructor({ formats }: { formats: string[] }) {
      recebeu(formats);
      throw new TypeError("Formato incompatível");
    }
  });
  tela.efeito();
  await setImmediate();
  expect(recebeu).toHaveBeenCalledWith(expect.arrayContaining(["ean_13", "qr_code"]));
  expect(tela.aviso).toHaveBeenCalledWith(expect.stringContaining("Digite o número ou use um leitor USB/Bluetooth"));
  expect(getUserMedia).not.toHaveBeenCalled();
  expect(campo.value).toBe("anterior");
  expect(campo.form.requestSubmit).not.toHaveBeenCalled();
});

it("no PDV usa só formatos comuns, dispara input, envia uma vez e libera a câmera", async () => {
  const recebeu = vi.fn();
  const { campo, stop, getUserMedia } = preparar(class {
    static async getSupportedFormats() { return ["aztec", "qr_code", "ean_8"]; }
    constructor(opcoes: unknown) { recebeu(opcoes); }
    async detect() { return [{ rawValue: " 12345670 " }]; }
  });
  const fechar = tela.efeito();
  await setImmediate();
  expect(recebeu).toHaveBeenCalledWith({ formats: ["ean_8", "qr_code"] });
  expect(getUserMedia).toHaveBeenCalledWith({ video: { facingMode: "environment" }, audio: false });
  expect(campo.value).toBe("12345670");
  expect(campo.dispatchEvent).toHaveBeenCalledWith(expect.objectContaining({ type: "input", bubbles: true }));
  expect(campo.form.requestSubmit).toHaveBeenCalledTimes(1);
  expect(tela.aberto).toHaveBeenCalledWith(false);
  fechar?.();
  expect(stop).toHaveBeenCalledTimes(1);
});

it.each([
  ["352099001700010", "352099001700010"],
  ["8955 1000 0000 0000 013", "8955100000000000013"],
])("na transferência ignora EAN e acrescenta %s sem enviar", async (codigo, numero) => {
  const { campo, stop } = preparar(class {
    async detect() { return [{ rawValue: "7892509123456" }, { rawValue: codigo }]; }
  }, true);
  const fechar = tela.efeito();
  await setImmediate();
  expect(campo.value).toBe(`anterior\n${numero}`);
  expect(campo.form.requestSubmit).not.toHaveBeenCalled();
  fechar?.();
  expect(stop).toHaveBeenCalledTimes(1);
});

it.each([
  ["sem formato comum", async () => ["aztec"]],
  ["consulta recusada", async () => { throw new Error(); }],
] as const)("não pede câmera se a consulta falhar (%s)", async (_, consultar) => {
  const construir = vi.fn();
  const { getUserMedia } = preparar(class {
    static getSupportedFormats = consultar;
    constructor() { construir(); }
  });
  tela.efeito();
  await setImmediate();
  expect(construir).not.toHaveBeenCalled();
  expect(getUserMedia).not.toHaveBeenCalled();
  expect(tela.aviso).toHaveBeenCalledWith(expect.stringContaining("USB/Bluetooth"));
});

it("distingue permissão negada de falta de suporte", async () => {
  const { getUserMedia } = preparar(class {});
  getUserMedia.mockRejectedValueOnce(new Error("Permissão negada"));
  tela.efeito();
  await setImmediate();
  expect(tela.aviso).toHaveBeenCalledWith(expect.stringContaining("Confira a permissão"));
});

it("fechar durante a consulta dos formatos impede o pedido de câmera", async () => {
  const { getUserMedia } = preparar(class {
    static async getSupportedFormats() { return ["qr_code"]; }
  });
  const fechar = tela.efeito();
  fechar?.();
  await setImmediate();
  expect(getUserMedia).not.toHaveBeenCalled();
  expect(tela.aviso).not.toHaveBeenCalled();
});

it("libera a câmera concedida após fechar, sem iniciar o vídeo", async () => {
  const { stop, getUserMedia } = preparar(class {});
  const fechar = tela.efeito();
  expect(getUserMedia).toHaveBeenCalledTimes(1);
  fechar?.();
  await setImmediate();
  expect(stop).toHaveBeenCalledTimes(1);
  expect(tela.video.play).not.toHaveBeenCalled();
});
