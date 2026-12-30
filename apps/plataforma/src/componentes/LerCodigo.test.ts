import { setImmediate } from "node:timers/promises";
import { Children, isValidElement } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { Dialogo } from "./Dialogo";
import { LerCodigo } from "./LerCodigo";
import cameraLocal from "../../camera-local.json";
import { FORMATOS_DA_CAMERA } from "../lib/catalogo/detector-camera";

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

function preparar(detector: unknown, transferencia = false, marcador?: string) {
  class AreaDeTexto {}
  const campo = Object.assign(transferencia ? new AreaDeTexto() : {}, {
    value: "anterior", dispatchEvent: vi.fn(), form: { requestSubmit: vi.fn() },
  });
  const stop = vi.fn();
  const getUserMedia = vi.fn(async () => ({ getTracks: () => [{ stop }] }));
  vi.stubGlobal("BarcodeDetector", detector);
  vi.stubGlobal("isSecureContext", true);
  vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("Leitor local indisponível no teste de componente"); }));
  vi.stubGlobal("navigator", { mediaDevices: { getUserMedia } });
  vi.stubGlobal("HTMLTextAreaElement", AreaDeTexto);
  const origem = { value: "" };
  vi.stubGlobal("document", { getElementById: (id: string) => id === "campo" ? campo : id === marcador ? origem : null });
  LerCodigo({ alvo: "campo", enviar: !transferencia, identificador: transferencia, marcador });
  return { campo, getUserMedia, stop, origem };
}

it("a câmera usa o diálogo nativo compartilhado e seu fechamento encerra a leitura", () => {
  const leitor = LerCodigo({ alvo: "campo" });
  const modal = Children.toArray(leitor.props.children).find(el => isValidElement(el) && el.type === Dialogo);
  if (!isValidElement<{ aberto: boolean; titulo: string; aoFechar(): void }>(modal)) throw new Error("Diálogo de câmera ausente");
  expect(modal.props).toMatchObject({ aberto: true, titulo: "Ler código pela câmera" });
  modal.props.aoFechar();
  expect(tela.aberto).toHaveBeenCalledWith(false);
});

it("mantém a entrada manual/USB quando o construtor rejeita os formatos", async () => {
  const recebeu = vi.fn();
  const { campo, getUserMedia } = preparar(class {
    static async getSupportedFormats() { return FORMATOS_DA_CAMERA; }
    constructor({ formats }: { formats: string[] }) {
      recebeu(formats);
      throw new TypeError("Formato incompatível");
    }
  });
  tela.efeito();
  await vi.waitFor(() => expect(tela.aviso).toHaveBeenCalledWith(expect.stringContaining("USB/Bluetooth")));
  expect(recebeu).toHaveBeenCalledWith(expect.arrayContaining(["ean_13", "qr_code"]));
  expect(tela.aviso).toHaveBeenCalledWith(expect.stringContaining("Digite o número ou use um leitor USB/Bluetooth"));
  expect(getUserMedia).not.toHaveBeenCalled();
  expect(campo.value).toBe("anterior");
  expect(campo.form.requestSubmit).not.toHaveBeenCalled();
});

it("no PDV usa só formatos comuns, dispara input, envia uma vez e libera a câmera", async () => {
  const recebeu = vi.fn();
  const { campo, stop, getUserMedia } = preparar(class {
    static async getSupportedFormats() { return ["aztec","ean_13","ean_8","upc_a","upc_e","code_128","code_39","itf","qr_code"]; }
    constructor(opcoes: unknown) { recebeu(opcoes); }
    async detect() { return [{ rawValue: " 12345670 " }]; }
  });
  const fechar = tela.efeito();
  await setImmediate();
  expect(recebeu).toHaveBeenCalledWith({ formats: ["ean_13","ean_8","upc_a","upc_e","code_128","code_39","itf","qr_code"] });
  expect(fetch).not.toHaveBeenCalled();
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
    static async getSupportedFormats() { return FORMATOS_DA_CAMERA; }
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
  await vi.waitFor(() => expect(tela.aviso).toHaveBeenCalledWith(expect.stringContaining("USB/Bluetooth")));
  expect(construir).not.toHaveBeenCalled();
  expect(getUserMedia).not.toHaveBeenCalled();
  expect(tela.aviso).toHaveBeenCalledWith(expect.stringContaining("USB/Bluetooth"));
});

it("distingue permissão negada de falta de suporte", async () => {
  const { getUserMedia } = preparar(class { static async getSupportedFormats() { return FORMATOS_DA_CAMERA; } });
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
  const { stop, getUserMedia } = preparar(class { static async getSupportedFormats() { return FORMATOS_DA_CAMERA; } });
  const pendente = Promise.withResolvers<{ getTracks: () => { stop: typeof stop }[] }>();
  getUserMedia.mockImplementationOnce(() => pendente.promise);
  const fechar = tela.efeito();
  await vi.waitFor(() => expect(getUserMedia).toHaveBeenCalledTimes(1));
  fechar?.();
  pendente.resolve({ getTracks: () => [{ stop }] });
  await setImmediate();
  expect(stop).toHaveBeenCalledTimes(1);
  expect(tela.video.play).not.toHaveBeenCalled();
});

it("após três erros seguidos de leitura avisa uma vez e preserva o campo", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const ler = vi.fn().mockRejectedValue(new Error("Falha do detector"));
  const { campo, stop } = preparar(class { static async getSupportedFormats() { return FORMATOS_DA_CAMERA; } detect = ler; });
  const fechar = tela.efeito();
  try {
    await vi.advanceTimersByTimeAsync(250);
    expect(ler).toHaveBeenCalledTimes(2);
    expect(tela.aviso).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1000);
    expect(ler).toHaveBeenCalledTimes(3);
    expect(tela.aviso).toHaveBeenCalledTimes(1);
    expect(tela.aviso).toHaveBeenCalledWith(expect.stringContaining("Digite o código ou use um leitor USB/Bluetooth"));
    expect(campo.value).toBe("anterior");
    expect(campo.form.requestSubmit).not.toHaveBeenCalled();
  } finally { fechar?.(); vi.useRealTimers(); }
  expect(stop).toHaveBeenCalledTimes(1);
});

it("um quadro vazio lido com sucesso interrompe a sequência de falhas e permite ler o próximo código", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const falha = new Error("Falha temporária");
  const ler = vi.fn().mockRejectedValueOnce(falha).mockRejectedValueOnce(falha).mockResolvedValueOnce([])
    .mockRejectedValueOnce(falha).mockRejectedValueOnce(falha).mockResolvedValue([{ rawValue: "SKU-7" }]);
  const { campo } = preparar(class { static async getSupportedFormats() { return FORMATOS_DA_CAMERA; } detect = ler; });
  const fechar = tela.efeito();
  try {
    await vi.advanceTimersByTimeAsync(1500);
    expect(ler).toHaveBeenCalledTimes(6);
    expect(tela.aviso).not.toHaveBeenCalled();
    expect(campo.value).toBe("SKU-7");
    expect(campo.form.requestSubmit).toHaveBeenCalledTimes(1);
  } finally { fechar?.(); vi.useRealTimers(); }
});

it("ignora a falha da leitura em curso depois de fechar o diálogo", async () => {
  const leitura = Promise.withResolvers<{ rawValue: string }[]>();
  const ler = vi.fn(() => leitura.promise);
  const { campo, stop } = preparar(class { static async getSupportedFormats() { return FORMATOS_DA_CAMERA; } detect = ler; });
  const fechar = tela.efeito();
  await setImmediate();
  expect(ler).toHaveBeenCalledOnce();
  fechar?.();
  leitura.reject(new Error("Leitura cancelada"));
  await setImmediate();
  expect(tela.aviso).not.toHaveBeenCalled();
  expect(campo.form.requestSubmit).not.toHaveBeenCalled();
  expect(stop).toHaveBeenCalledOnce();
});

it("marca a busca da câmera antes do único submit, sem alterar zero inicial", async () => {
  const { campo, origem } = preparar(class { static async getSupportedFormats() { return FORMATOS_DA_CAMERA; } async detect() { return [{ rawValue:"0001234567890" }]; } }, false, "scanner");
  campo.form.requestSubmit.mockImplementation(() => { expect(origem.value).toBe("1"); expect(campo.value).toBe("0001234567890"); });
  const fechar = tela.efeito();
  await setImmediate();
  expect(campo.form.requestSubmit).toHaveBeenCalledTimes(1);
  expect(origem.value).toBe("");
  fechar?.();
});

it("contexto inseguro não abre câmera nem baixa leitor", async () => {
  const { getUserMedia } = preparar(undefined);
  vi.stubGlobal("isSecureContext", false);
  tela.efeito();
  await vi.waitFor(() => expect(tela.aviso).toHaveBeenCalledWith(expect.stringContaining("USB/Bluetooth")));
  expect(getUserMedia).not.toHaveBeenCalled();
  expect(fetch).not.toHaveBeenCalled();
});

it("fechar durante o fallback impede abertura da câmera", async () => {
  const { getUserMedia } = preparar(undefined);
  const fechar = tela.efeito();
  fechar?.();
  await setImmediate();
  expect(getUserMedia).not.toHaveBeenCalled();
  expect(tela.aviso).not.toHaveBeenCalled();
});

it("oferece licença local acessível sem carregar automaticamente e fecha a câmera ao seguir o link", () => {
  const leitor = LerCodigo({ alvo: "campo" });
  const modal = Children.toArray(leitor.props.children).find(el => isValidElement(el) && el.type === Dialogo);
  if (!isValidElement<{ children: React.ReactNode }>(modal)) throw new Error("Diálogo de câmera ausente");
  const licenca = Children.toArray(modal.props.children).find(el => isValidElement(el) && el.type === "a");
  if (!isValidElement<{ href: string; target: string; rel: string; children: string; onClick(): void }>(licenca)) {
    throw new Error("Link de licenças ausente");
  }
  expect(licenca.props).toMatchObject({ href: cameraLocal.licencas.caminho, target: "_blank", rel: "noopener noreferrer" });
  expect(licenca.props.children).toContain("Licenças do leitor local");
  licenca.props.onClick();
  expect(tela.aberto).toHaveBeenCalledWith(false);
});
