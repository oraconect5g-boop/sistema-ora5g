"use client";
import { useState } from "react";
import { Botao } from "../../../componentes/ui";
import { CAMPO } from "../../../lib/locacao/formularios";

export function ParcelasAssinadas(){
  const [total,definir]=useState(1);
  return <>
    {Array.from({length:total},(_,i)=><fieldset key={i} className="flex flex-wrap gap-3">
      <legend>Parcela {i+1}</legend>
      <label>Vencimento<input required type="date" name="vencimento" className={CAMPO}/></label>
      <label>Valor em reais<input required name="valor" inputMode="decimal" placeholder="0,00" className={CAMPO}/></label>
    </fieldset>)}
    <div className="flex flex-wrap gap-2">
      <Botao type="button" variante="secundario" onClick={()=>definir(n=>n+1)}>Adicionar parcela</Botao>
      {total>1&&<Botao type="button" variante="secundario" onClick={()=>definir(n=>n-1)}>Remover última parcela</Botao>}
    </div>
  </>;
}
