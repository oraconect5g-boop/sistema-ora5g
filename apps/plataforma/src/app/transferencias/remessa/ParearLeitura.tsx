"use client";
import { useEffect, useRef, useState } from "react";

import { LerCodigo } from "../../../componentes/LerCodigo";
import { QrCode } from "../../../componentes/QrCode";
import { classeCampo } from "../../../componentes/estilo-de-campo";
import { abrirLeitura, cifrarLeitura, codigoDePareamento, impressaoDoRascunho, lerPareamento, novasChaves, PRAZO_LEITURA_MS, termoDaLeitura, type ChavesDaLeitura } from "../../../lib/transferencias/leitura-temporaria";
import { operarLeitura } from "./leitura-acoes";

type Par = { chaves:ChavesDaLeitura; rascunho:string; ate:number };
const FALHOU="Leitura indisponível. Confira a conta e a loja do turno nos dois aparelhos ou gere outro código.";

export function ParearLeitura({ origem, destino, rascunho, podeCriar }: {origem:string|null;destino:string;rascunho:string;podeCriar:boolean}) {
  const [par,setPar]=useState<Par|null>(null);
  const [pronta,setPronta]=useState(false);
  const [aviso,setAviso]=useState("");
  const [ocupado,setOcupado]=useState(false);
  const [modoCelular,setModoCelular]=useState(false);
  const campoPar=useRef<HTMLInputElement>(null);
  const campoLeitura=useRef<HTMLInputElement>(null);
  // A montagem é exclusiva do estado de URL do rascunho; mudar de rascunho descarta o par.
  const vivo=useRef(true);
  useEffect(()=>{vivo.current=true;return()=>{vivo.current=false;};},[]);
  useEffect(()=>{
    if(!par)return;
    let ativo=true;
    let timer:ReturnType<typeof setTimeout>;
    const dados={chave:par.chaves.receber,rascunho:par.rascunho};
    const verificar=async()=>{
      if(!ativo)return;
      if(Date.now()>=par.ate){
        setPar(null);setAviso("Código expirado. Gere outro para uma nova leitura.");return;
      }
      try{
        const r=await operarLeitura("estado",dados);
        if(!ativo)return;
        if(r.estado==="pronta"){
          setPronta(true);setAviso("Leitura disponível. Receba no campo de busca para conferir.");
          timer=setTimeout(()=>{if(ativo){setPar(null);setPronta(false);setAviso("Código expirado. Gere outro.");}},Math.max(0,par.ate-Date.now()));
          return;
        }
        if(r.estado!=="aguardando"){setPar(null);setAviso(FALHOU);return;}
        timer=setTimeout(()=>void verificar(),1500);
      }catch{if(ativo){setPar(null);setAviso(FALHOU);}}
    };
    timer=setTimeout(()=>void verificar(),1500);
    return()=>{ativo=false;clearTimeout(timer);void operarLeitura("revogar",dados).catch(()=>{});};
  },[par]);
  const gerar=async()=>{
    if(!podeCriar||!origem||ocupado)return;
    if(!globalThis.isSecureContext||!globalThis.crypto?.subtle){setAviso("O pareamento exige navegador seguro (HTTPS). Use a busca manual.");return;}
    setOcupado(true);setPronta(false);setAviso("");
    try{
      const chaves=novasChaves(), id=await impressaoDoRascunho(rascunho);
      const r=await operarLeitura("criar",{chave:chaves.enviar,receber:chaves.receber,rascunho:id,origem,destino});
      if(!vivo.current){
        if(r.estado==="aguardando")void operarLeitura("revogar",{chave:chaves.receber,rascunho:id}).catch(()=>{});
        return;
      }
      if(r.estado!=="aguardando")throw new Error("pareamento indisponível");
      setPar({chaves,rascunho:id,ate:Date.now()+PRAZO_LEITURA_MS});
      setAviso("Esperando uma leitura no celular por até dois minutos.");
    }catch{if(vivo.current)setAviso(FALHOU);}
    finally{if(vivo.current)setOcupado(false);}
  };
  const enviar=async()=>{
    if(ocupado)return;
    const c=lerPareamento(campoPar.current?.value??"");
    const texto=termoDaLeitura(campoLeitura.current?.value??"");
    if(!c||!texto){setAviso("Confira o código de pareamento e a leitura.");return;}
    setOcupado(true);
    try{
      const cifra=await cifrarLeitura(c,texto);
      const r=await operarLeitura("enviar",{chave:c.enviar,cifra});
      if(!vivo.current)return;
      if(r.estado!=="enviada")throw new Error("envio indisponível");
      if(campoPar.current)campoPar.current.value="";
      if(campoLeitura.current)campoLeitura.current.value="";
      setModoCelular(false);setAviso("Leitura enviada. Confira no computador; nada foi adicionado à remessa.");
    }catch{if(vivo.current)setAviso(FALHOU);}
    finally{if(vivo.current)setOcupado(false);}
  };
  const usar=async()=>{
    if(!par||!pronta||ocupado)return;
    setOcupado(true);
    try{
      // Revalida as duas sessões, TTL e fingerprint no próprio consumo, imediatamente antes de preencher.
      const r=await operarLeitura("ler",{chave:par.chaves.receber,rascunho:par.rascunho});
      if(r.estado!=="recebida")throw new Error("Leitura encerrada");
      const texto=await abrirLeitura(par.chaves,r.cifra);
      if(!vivo.current)return;
      if(Date.now()>=par.ate)throw new Error("Leitura expirada");
      const campo=document.getElementById("busca-remessa");
      if(!(campo instanceof HTMLInputElement) || campo.dataset.rascunho!==rascunho)throw new Error("Rascunho mudou");
      campo.value=texto;campo.dispatchEvent(new Event("input",{bubbles:true}));campo.focus();
      setAviso("Confira e toque em Buscar. Nenhum produto foi adicionado.");
    }catch{if(vivo.current)setAviso(FALHOU);}
    finally{if(vivo.current){setPar(null);setPronta(false);setOcupado(false);}}
  };
  return <section className="mt-3 space-y-2 rounded-cartao border border-borda p-3" aria-label="Leitura entre aparelhos">
    <p className="text-sm font-medium">Ler no celular e conferir neste computador</p>
    <p className="text-xs text-suave">Use a mesma conta e a mesma loja do turno nos dois aparelhos. Uma leitura por código; não envia fotos nem pede a remessa.</p>
    {!par&&!modoCelular&&<div className="flex flex-wrap gap-2">
      {podeCriar&&<button type="button" disabled={ocupado} className="min-h-11 rounded-botao border border-borda px-3 text-sm font-semibold text-acao" onClick={()=>void gerar()}>Gerar código de pareamento</button>}
      <button type="button" disabled={ocupado} className="min-h-11 rounded-botao border border-borda px-3 text-sm font-semibold text-acao" onClick={()=>setModoCelular(true)}>Enviar leitura ao computador</button>
    </div>}
    {par&&<div className="space-y-2">
      <QrCode texto={codigoDePareamento(par.chaves)} rotulo="QR de pareamento temporário; escaneie na própria remessa do celular" className="size-48 max-w-full"/>
      <label className="block text-sm">Código de pareamento (não compartilhe)
        <input className={classeCampo} value={codigoDePareamento(par.chaves)} readOnly autoComplete="off"/>
      </label>
      <button type="button" className="min-h-11 px-3 text-sm underline" disabled={ocupado} onClick={()=>{setPar(null);setPronta(false);setAviso("Pareamento encerrado.");}}>Encerrar pareamento</button>
    </div>}
    {modoCelular&&<div className="space-y-2">
      <label className="block text-sm">Código mostrado no computador
        <input ref={campoPar} id="codigo-pareamento-remessa" className={classeCampo} maxLength={160} autoComplete="off"/>
      </label>
      <div role="group" aria-label="Ler QR do pareamento"><LerCodigo alvo="codigo-pareamento-remessa" enviar={false}/></div>
      <label className="block text-sm">Código do produto
        <input ref={campoLeitura} id="codigo-para-computador" className={classeCampo} maxLength={60} autoComplete="off"/>
      </label>
      <div role="group" aria-label="Ler código do produto"><LerCodigo alvo="codigo-para-computador" enviar={false}/></div>
      <div className="flex gap-2">
        <button type="button" className="min-h-11 rounded-botao border border-borda px-3 text-sm font-semibold text-acao" disabled={ocupado} onClick={()=>void enviar()}>Enviar esta leitura</button>
        <button type="button" className="min-h-11 px-3 text-sm underline" disabled={ocupado} onClick={()=>setModoCelular(false)}>Cancelar</button>
      </div>
    </div>}
    {par&&pronta&&<button type="button" className="min-h-11 rounded-botao border border-borda px-3 text-sm font-semibold text-acao" disabled={ocupado} onClick={()=>void usar()}>Receber na busca deste rascunho</button>}
    {aviso&&<p role="status" className="text-sm">{aviso}</p>}
  </section>;
}
