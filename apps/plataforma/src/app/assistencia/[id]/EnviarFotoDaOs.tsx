"use client";

import { Camera } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";

import { Botao } from "../../../componentes/ui";
import { dimensionar } from "../../../lib/catalogo/fotos";
import { ERROS_DA_OS, type ErroDaOs, LIMITE_DA_FOTO, type TipoDaFoto, type LadoDaFoto, type FaseDaFoto } from "../../../lib/assistencia/regras";

// Foto do aparelho na abertura da OS (lote L12a): reduzida no próprio celular (lado maior 1600 px, sem cortar), gravada
// por POST no servidor, com validação antes do Storage e vínculo atômico.
async function preparar(arquivo: File): Promise<{ blob: Blob; url: string; tipo: TipoDaFoto } | null> {
  if (arquivo.size>20*1024*1024||!["image/jpeg", "image/png", "image/webp"].includes(arquivo.type)) return null;
  const imagem = await createImageBitmap(arquivo);
  const { largura, altura } = dimensionar(imagem.width, imagem.height);
  const tela = document.createElement("canvas");
  tela.width = largura;
  tela.height = altura;
  const ctx=tela.getContext("2d");
  if(!ctx){imagem.close();return null;}
  ctx.drawImage(imagem,0,0,largura,altura);imagem.close();
  const gerar = (tipo: string) => new Promise<Blob | null>((resolver) => tela.toBlob(resolver, tipo, 0.85));
  let blob = await gerar("image/webp");
  if (!blob || blob.type !== "image/webp") blob = await gerar("image/jpeg");
  if (!blob || (blob.type !== "image/webp" && blob.type !== "image/jpeg") || blob.size > LIMITE_DA_FOTO) return null;
  return { blob, url: URL.createObjectURL(blob), tipo: blob.type };
}

type ContextoFoto = {unidade:string;os:string;evento:number;fase:FaseDaFoto};

// Mesmo componente RSC atualizado não deve conservar Blob, lado ou chave da custódia anterior.
export function EnviarFotoDaOs(contexto: ContextoFoto) {
  return <FotoDaCustodia key={JSON.stringify([contexto.os,contexto.unidade,contexto.evento,contexto.fase])} {...contexto}/>;
}

function FotoDaCustodia({ unidade, os, evento, fase }: ContextoFoto) {
  const router = useRouter();
  const entrada = useRef<HTMLInputElement>(null);
  const [previa, setPrevia] = useState<{ blob: Blob; url: string; tipo: TipoDaFoto } | null>(null);
  const [chave,setChave]=useState<string|null>(null);
  const [lado,setLado]=useState<LadoDaFoto|"">("");
  const [erro, setErro] = useState<ErroDaOs | null>(null);
  const [enviando, setEnviando] = useState(false);
  const urlAtiva=useRef<string|null>(null);
  const selecao=useRef(0);
  useEffect(() => () => {
    selecao.current++;
    if(urlAtiva.current)URL.revokeObjectURL(urlAtiva.current);
    urlAtiva.current=null;
  },[]);
  const limpar = () => {
    selecao.current++;
    if (urlAtiva.current) URL.revokeObjectURL(urlAtiva.current);
    urlAtiva.current=null;
    setPrevia(null);
    setChave(null);
    setLado("");
    if (entrada.current) entrada.current.value = "";
  };

  async function escolher(arquivo: File | undefined) {
    setErro(null);
    if (!arquivo) return;
    const tentativa=++selecao.current;
    const resultado = await preparar(arquivo).catch(() => null);
    // A preparação assíncrona pode terminar após a desmontagem ou nova escolha.
    if(tentativa!==selecao.current){
      if(resultado)URL.revokeObjectURL(resultado.url);
      return;
    }
    if (!resultado) {
      setErro("foto");
      if (entrada.current) entrada.current.value = "";
      return;
    }
    if(urlAtiva.current)URL.revokeObjectURL(urlAtiva.current);
    urlAtiva.current=resultado.url;
    setChave(crypto.randomUUID());setLado("");
    setPrevia(resultado);
  }

  async function enviar() {
    if (!previa||!chave||!lado) return;
    setEnviando(true);
    setErro(null);
    try {
      const dados=new FormData();
      dados.set("arquivo",new File([previa.blob],"foto",{type:previa.tipo}));
      dados.set("chave",chave);dados.set("lado",lado);dados.set("unidade",unidade);dados.set("evento",String(evento));
      const resposta=await fetch(`/assistencia/${os}/foto`,{method:"POST",body:dados});
      const registro=await resposta.json().catch(()=>null);
      if(!resposta.ok||registro?.ok!==true){
        setErro(registro?.erro&&Object.hasOwn(ERROS_DA_OS,registro.erro)?registro.erro:"foto_nao_confirmada");
        return;
      }
      limpar();
      router.refresh();
    } catch {
      setErro("falha");
    } finally {
      setEnviando(false);
    }
  }

  return (
    <div className="space-y-2">
      <input ref={entrada} type="file" accept="image/jpeg,image/png,image/webp" capture="environment" className="sr-only"
        aria-label="Foto do aparelho" onChange={(e) => void escolher(e.target.files?.[0])} />
      {!previa && <Botao type="button" tamanho="sm" variante="secundario" onClick={() => entrada.current?.click()}><Camera aria-hidden className="size-4" /> Tirar foto do aparelho</Botao>}
      {previa && (
        <div className="space-y-2 rounded-xl border border-borda p-2">
          {/* eslint-disable-next-line @next/next/no-img-element -- prévia local antes do envio */}
          <img src={previa.url} alt="Prévia da foto do aparelho" className="max-h-56 w-full rounded-lg object-contain" />
          <label className="block text-sm font-medium">Lado da foto • {fase==="entrada"?"Entrada":"Retorno"}
            <select value={lado} required disabled={enviando} onChange={e=>setLado(e.target.value as LadoDaFoto|"")} className="mt-1 w-full min-h-11 rounded-lg border border-borda bg-white px-2 text-sm">
              <option value="">Selecione</option><option value="frente">Frente</option><option value="verso">Verso</option><option value="outro">Outro</option>
            </select>
          </label>
          <div className="flex gap-2">
            <Botao type="button" tamanho="sm" onClick={() => void enviar()} disabled={enviando||!lado}>{enviando ? "Enviando…" : "Guardar esta foto"}</Botao>
            <Botao type="button" tamanho="sm" variante="fantasma" onClick={limpar} disabled={enviando}>Descartar</Botao>
          </div>
        </div>
      )}
      <p className="text-xs text-suave">Fotografe somente o aparelho, sem documentos, IMEI visível ou dados do cliente.</p>
      {erro && <p role="alert" className="text-xs text-perigo">{ERROS_DA_OS[erro]}</p>}
    </div>
  );
}
