"use client";

import { Camera, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { identificadorDosCodigos } from "../lib/catalogo/termos";

// Leitura de código de barras e QR pela câmera do celular (lote L6a: ORA-POS-016), sem biblioteca externa: usa o
// BarcodeDetector do navegador (Chrome no Android). O que for lido vai para o campo indicado, como se tivesse sido
// digitado, e o formulário é enviado: a regra da busca e do checkout não muda. Leitor USB ou Bluetooth funciona
// como teclado e não precisa deste botão. Sem suporte (iPhone, por exemplo), avisa e a pessoa digita.
// T5d (ORA-INV-007): com "identificador", só vale IMEI ou ICCID (a regra da busca, lib/catalogo/termos.ts). A caixa do
// aparelho tem vários códigos (o EAN do produto, o número de série): a câmera passa pelos outros até achar o IMEI, e no campo
// entra só o número. É o que a conferência do que chegou numa transferência usa.
type Detector = { detect: (fonte: HTMLVideoElement) => Promise<{ rawValue: string }[]> };
type ConstrutorDeDetector = {
  new (opcoes: { formats: string[] }): Detector;
  getSupportedFormats?: () => Promise<string[]>;
};
const FORMATOS = ["ean_13", "ean_8", "upc_a", "upc_e", "code_128", "code_39", "itf", "qr_code"];
const construtor = () => (globalThis as unknown as { BarcodeDetector?: ConstrutorDeDetector }).BarcodeDetector;
const SEM_SUPORTE = "Este aparelho não lê código pela câmera no navegador. Digite o número ou use um leitor USB/Bluetooth.";

export function LerCodigo({ alvo, enviar = true, identificador = false }: { alvo: string; enviar?: boolean; identificador?: boolean }) {
  const [aberto, setAberto] = useState(false);
  const [aviso, setAviso] = useState<string | null>(null);
  const video = useRef<HTMLVideoElement>(null);

  useEffect(() => {
    const Construtor = construtor();
    if (!aberto || aviso || !Construtor) return;
    let ativo = true;
    let fluxo: MediaStream | null = null;
    (async () => {
      let detector: Detector;
      try {
        const suportados = Construtor.getSupportedFormats ? await Construtor.getSupportedFormats() : FORMATOS;
        if (!ativo) return;
        const formats = FORMATOS.filter((formato) => suportados.includes(formato));
        if (!formats.length) {
          setAviso(SEM_SUPORTE);
          return;
        }
        detector = new Construtor({ formats });
      } catch {
        if (ativo) setAviso(SEM_SUPORTE);
        return;
      }
      try {
        const recebido = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" }, audio: false });
        if (!ativo || !video.current) {
          recebido.getTracks().forEach((t) => t.stop());
          return;
        }
        fluxo = recebido;
        video.current.srcObject = fluxo;
        await video.current.play();
        let falhasSeguidas = 0;
        while (ativo && video.current) {
          let achados: Awaited<ReturnType<Detector["detect"]>> = [];
          try {
            achados = await detector.detect(video.current);
            falhasSeguidas = 0; // Um quadro válido, mesmo sem código, mostra que a leitura voltou.
          } catch {
            if (!ativo) return;
            falhasSeguidas++;
            if (falhasSeguidas >= 3) {
              setAviso("A câmera não conseguiu ler a imagem. Digite o código ou use um leitor USB/Bluetooth.");
              return;
            }
          }
          if (!ativo) return;
          const lido = identificador ? identificadorDosCodigos(achados.map((a) => a.rawValue)) : achados[0]?.rawValue?.trim();
          if (lido) {
            const campo = document.getElementById(alvo) as HTMLInputElement | HTMLTextAreaElement | null;
            if (campo) {
              campo.value = campo instanceof HTMLTextAreaElement && campo.value ? `${campo.value}\n${lido}` : lido;
              campo.dispatchEvent(new Event("input", { bubbles: true }));
              if (enviar) campo.form?.requestSubmit();
            }
            setAberto(false);
            return;
          }
          await new Promise((r) => setTimeout(r, 250));
        }
      } catch {
        if (ativo) setAviso("Não deu para abrir a câmera. Confira a permissão do navegador ou digite o número.");
      }
    })();
    return () => { ativo = false; fluxo?.getTracks().forEach((t) => t.stop()); };
  }, [aberto, aviso, alvo, enviar, identificador]);

  return (
    <>
      <button type="button" onClick={() => { setAviso(construtor() && typeof navigator.mediaDevices?.getUserMedia === "function" ? null : SEM_SUPORTE); setAberto(true); }} aria-label="Ler código pela câmera"
        className="inline-flex min-h-11 items-center gap-1 rounded-botao border border-borda bg-white px-3 text-sm font-semibold text-acao">
        <Camera aria-hidden className="size-4" /> Câmera
      </button>
      {aberto && (
        <div role="dialog" aria-modal="true" aria-label="Ler código pela câmera" className="fixed inset-0 z-50 flex flex-col items-center justify-center gap-3 bg-black/80 p-4">
          {aviso ? <p role="alert" className="max-w-sm rounded-xl bg-white p-4 text-sm">{aviso}</p>
            : <video ref={video} muted playsInline className="max-h-[60vh] w-full max-w-md rounded-xl bg-black" />}
          <p className="text-sm text-white">{aviso ? "" : identificador ? "Aponte para o código do IMEI (no chip, o do ICCID)." : "Aponte para o código de barras ou o QR."}</p>
          <button type="button" onClick={() => setAberto(false)} className="inline-flex min-h-11 items-center gap-1 rounded-botao bg-white px-4 text-sm font-semibold">
            <X aria-hidden className="size-4" /> Fechar
          </button>
        </div>
      )}
    </>
  );
}
