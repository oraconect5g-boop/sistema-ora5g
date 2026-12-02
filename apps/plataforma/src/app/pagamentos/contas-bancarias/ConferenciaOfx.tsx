"use client";

import { useRef, useState } from "react";

import { conferirOfx, MAXIMO_OFX, motivoOfx, type AberturaOfx, type ConferenciaOfx as Resultado } from "../../../lib/extratos/conferir-ofx";
import { brl } from "../../../lib/formato";

export function ConferenciaOfx({ referencia }: { referencia: AberturaOfx }) {
  const arquivo = useRef<HTMLInputElement>(null);
  const banco = useRef<HTMLInputElement>(null);
  const origem = useRef<HTMLInputElement>(null);
  const periodo = useRef<HTMLInputElement>(null);
  const tentativa = useRef(0);
  const [resultado, mostrar] = useState<Resultado | null>(null);
  const [lendo, setLendo] = useState(false);
  const limpar = () => { tentativa.current += 1; mostrar(null); setLendo(false); };
  async function conferir() {
    const id = ++tentativa.current;
    const escolhido = arquivo.current?.files?.[0];
    const confirmacao = {
      origemIndependente: origem.current?.checked ?? false,
      fechamentoCompleto: periodo.current?.checked ?? false,
      banco: banco.current?.value.trim() ?? "",
    };
    mostrar(null);
    if (!escolhido || escolhido.size > MAXIMO_OFX) { mostrar({ estado: "indisponivel", motivo: "arquivo" }); return; }
    setLendo(true);
    try {
      const lido = conferirOfx(await escolhido.text(), referencia, confirmacao);
      if (tentativa.current === id) mostrar(lido);
    } catch {
      if (tentativa.current === id) mostrar({ estado: "indisponivel", motivo: "arquivo" });
    } finally { if (tentativa.current === id) setLendo(false); }
  }
  return (
    <details className="mt-3 min-w-0 text-sm">
      <summary className="min-h-11 cursor-pointer touch-manipulation py-3 font-semibold text-acao">Conferir saldo de um OFX</summary>
      <p className="mt-2">O arquivo fica neste navegador. A conferência não importa o arquivo, não altera o saldo cadastrado e não concilia pagamentos.</p>
      <fieldset className="mt-2 grid min-w-0 grid-cols-1 gap-2" onChange={limpar}>
        <legend>Conferência de fechamento diário em BRL</legend>
        <label className="grid min-w-0 gap-1">
          Arquivo OFX (até 2 MB)
          <input ref={arquivo} type="file" accept=".ofx"
            className="block min-h-11 w-full min-w-0 max-w-full touch-manipulation rounded-botao border border-borda file:mr-2 file:min-h-11 file:max-w-full file:bg-fundo file:px-3" />
        </label>
        <label className="grid min-w-0 gap-1">
          Código do banco na referência independente
          <input ref={banco} inputMode="numeric" maxLength={9}
            className="min-h-11 w-full min-w-0 touch-manipulation rounded-botao border border-borda px-3 text-base" />
        </label>
        <label className="flex min-h-11 cursor-pointer touch-manipulation items-start gap-2 py-2">
          <input ref={origem} type="checkbox" className="mt-0.5 size-5 shrink-0" />
          <span>Confirmei o saldo inicial cadastrado em um fechamento bancário independente deste OFX.</span>
        </label>
        <label className="flex min-h-11 cursor-pointer touch-manipulation items-start gap-2 py-2">
          <input ref={periodo} type="checkbox" className="mt-0.5 size-5 shrink-0" />
          <span>Confirmei no banco que o OFX cobre todos os movimentos entre os dois fechamentos diários, sem lacunas ou cortes intradiários.</span>
        </label>
      </fieldset>
      <button type="button" disabled={lendo} onClick={conferir} className="mt-2 min-h-11 touch-manipulation rounded-botao border border-borda px-3 py-2 font-semibold text-acao">{lendo ? "Lendo o arquivo…" : "Conferir sem importar"}</button>
      <div role="status" className="mt-2">
        {resultado?.estado === "indisponivel" && <p>Comparação indisponível. {motivoOfx[resultado.motivo]}</p>}
        {resultado && resultado.estado !== "indisponivel" && (
          <>
            <p>{resultado.estado === "confere" ? "Saldo confere para o período informado." : "O saldo declarado é diferente do calculado."}</p>
            <dl>
              <dt>Abertura cadastrada em {referencia.data}</dt><dd>{brl(resultado.abertura)}</dd>
              <dt>Movimentos após a abertura, até {resultado.fim}</dt><dd>{brl(resultado.movimentos)}</dd>
              <dt>Saldo calculado</dt><dd>{brl(resultado.calculado)}</dd>
              <dt>Saldo contábil final declarado</dt><dd>{brl(resultado.informado)}</dd>
              <dt>Diferença (declarado menos calculado)</dt><dd>{brl(resultado.diferenca)}</dd>
            </dl>
          </>
        )}
      </div>
    </details>
  );
}
