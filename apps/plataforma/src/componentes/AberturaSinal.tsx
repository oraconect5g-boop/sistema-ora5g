"use client";

import { useEffect, useState } from "react";

import { programarAbertura, type FaseDaAbertura } from "../lib/visual/abertura";
import "./abertura-sinal.css";

/**
 * A abertura do Sinal no /inicio (lib/visual/abertura.ts). No servidor e na primeira pintura não desenha nada: o
 * conteúdo já está na tela, com o teclado livre; a lente é uma camada por cima, sem cliques e escondida dos leitores de
 * tela, que some sozinha (e no tempo máximo, de qualquer jeito). Os temporizadores são limpos ao sair da tela.
 */
export function AberturaSinal() {
  const [fase, setFase] = useState<FaseDaAbertura | null>(null);
  const [raio, setRaio] = useState<string | undefined>(undefined);

  // A primeira mudança de estado já num temporizador (não no corpo do efeito): a marca aparece no próximo quadro. A aba
  // só fica marcada quando a camada aparece (programarAbertura): no StrictMode, a montagem desfeita não a consome.
  useEffect(() => programarAbertura({
    reduzido: () => window.matchMedia("(prefers-reduced-motion: reduce)").matches,
    armazenamento: () => window.sessionStorage,
    depois: (ms, f) => window.setTimeout(f, ms),
    cancelar: (r) => window.clearTimeout(r),
    tela: () => ({ largura: window.innerWidth, altura: window.innerHeight }),
  }, (novaFase, novoRaio) => {
    if (novoRaio) setRaio(novoRaio);
    setFase(novaFase);
  }), []);

  if (!fase) return null;
  return (
    <div className="ora-abertura" data-fase={fase} aria-hidden="true" style={raio ? ({ "--lente-r": raio } as React.CSSProperties) : undefined}>
      <div className="ora-abertura__escuro" />
      <div className="ora-abertura__aro" />
      <div className="ora-abertura__marca">
        <span className="ora-abertura__nome">Ora 5G</span>
        <span className="ora-abertura__fio" />
      </div>
    </div>
  );
}
