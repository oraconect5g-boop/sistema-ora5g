"use client";

import { Camera } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import cameraLocal from "../../camera-local.json";
import { Dialogo } from "./Dialogo";
import { identificadorDosCodigos } from "../lib/catalogo/termos";
import { criarDetectorDaCamera, type DetectorDaCamera } from "../lib/catalogo/detector-camera";

// Leitura de código de barras e QR: usa o nativo quando suporta os formatos; senão o leitor WASM local, sob demanda.
// Nada é enviado a servidor externo. Entrada manual/USB/Bluetooth continua disponível.
// T5d (ORA-INV-007): com "identificador", só vale IMEI ou ICCID (a regra da busca, lib/catalogo/termos.ts). A caixa do
// aparelho tem vários códigos (o EAN do produto, o número de série): a câmera passa pelos outros até achar o IMEI, e no campo
// entra só o número. É o que a conferência do que chegou numa transferência usa.
const SEM_SUPORTE = "Este aparelho não lê código pela câmera no navegador. Digite o número ou use um leitor USB/Bluetooth.";

export function LerCodigo({ alvo, enviar = true, identificador = false, marcador }: { alvo: string; enviar?: boolean; identificador?: boolean; marcador?: string }) {
  const [aberto, setAberto] = useState(false);
  const [aviso, setAviso] = useState<string | null>(null);
  const video = useRef<HTMLVideoElement>(null);

  useEffect(() => {
    if (!aberto || aviso) return;
    let ativo = true;
    let fluxo: MediaStream | null = null;
    (async () => {
      if (!globalThis.isSecureContext || typeof navigator.mediaDevices?.getUserMedia !== "function") {
        await Promise.resolve();
        if (ativo) setAviso(SEM_SUPORTE);
        return;
      }
      let detector: DetectorDaCamera;
      try {
        detector = await criarDetectorDaCamera();
        if (!ativo) return;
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
          let achados: Awaited<ReturnType<DetectorDaCamera["detect"]>> = [];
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
              const origem = marcador ? document.getElementById(marcador) as HTMLInputElement | null : null;
              if (origem) origem.value = "1";
              try { if (enviar) campo.form?.requestSubmit(); }
              finally { if (origem) origem.value = ""; } // O marcador vale apenas para este envio, nunca para a próxima digitação.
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
  }, [aberto, aviso, alvo, enviar, identificador, marcador]);

  return (
    <>
      <button type="button" onClick={() => { setAviso(globalThis.isSecureContext && typeof navigator.mediaDevices?.getUserMedia === "function" ? null : SEM_SUPORTE); setAberto(true); }} aria-label="Ler código pela câmera"
        className="inline-flex min-h-11 items-center gap-1 rounded-botao border border-borda bg-white px-3 text-sm font-semibold text-acao">
        <Camera aria-hidden className="size-4" /> Câmera
      </button>
      <Dialogo aberto={aberto} aoFechar={() => setAberto(false)} titulo="Ler código pela câmera"
        descricao={aviso ? undefined : identificador ? "Aponte para o código do IMEI (no chip, o do ICCID)." : "Aponte para o código de barras ou o QR."}>
        {aviso ? <p role="alert" className="text-sm">{aviso}</p>
          : <video ref={video} muted playsInline className="max-h-[60vh] w-full rounded-xl bg-black" />}
        <a href={cameraLocal.licencas.caminho} target="_blank" rel="noopener noreferrer" onClick={() => setAberto(false)}
          className="inline-flex min-h-11 items-center text-sm text-acao underline">
          Licenças do leitor local (abre nova aba)
        </a>
      </Dialogo>
    </>
  );
}
