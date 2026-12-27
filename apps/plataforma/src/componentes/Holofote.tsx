"use client";

import { useLayoutEffect, useRef } from "react";

import { ligarHolofote } from "../lib/visual/holofote";
import "./holofote.css";

/**
 * O holofote do Sinal (M15) sobre a guia acesa do FiltroSegmentado: o cone de luz e a linha no topo, que correm com mola
 * da guia anterior para a acesa. Enfeite: aria-hidden, sem cliques, fora da ordem do teclado, abaixo dos rótulos. No
 * servidor e antes de medir fica escondido (CSS, sem data-pronto); a guia acesa continua com o próprio fundo. Com
 * "reduzir movimento", vai direto, sem a mola.
 */
export function Holofote({ grupo, ativa }: { grupo: string; ativa: string | null }) {
  const ref = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    if (!ref.current) return;
    return ligarHolofote(ref.current, grupo, ativa, {
      quadro: (f) => window.requestAnimationFrame(f),
      cancelarQuadro: (q) => window.cancelAnimationFrame(q),
      observar: typeof ResizeObserver === "undefined" ? null : (medir) => new ResizeObserver(medir),
    });
  }, [grupo, ativa]);
  return (
    <span ref={ref} aria-hidden="true" className="ora-holofote">
      <span className="ora-holofote__cone" />
      <span className="ora-holofote__linha" />
    </span>
  );
}
