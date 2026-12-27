"use client";

import { useEffect, useState } from "react";

import { CHAVE_DA_ABERTURA, deveAbrir, raioDaLente, TEMPOS_DA_ABERTURA, type FaseDaAbertura } from "../lib/visual/abertura";
import "./abertura-sinal.css";

/**
 * A abertura do Sinal no /inicio (lib/visual/abertura.ts). No servidor e na primeira pintura não desenha nada: o
 * conteúdo já está na tela, com o teclado livre; a lente é uma camada por cima, sem cliques e escondida dos leitores de
 * tela, que some sozinha (e no tempo máximo, de qualquer jeito). Os temporizadores são limpos ao sair da tela.
 */
export function AberturaSinal() {
  const [fase, setFase] = useState<FaseDaAbertura | null>(null);
  const [raio, setRaio] = useState<string | undefined>(undefined);

  useEffect(() => {
    let reduzido = false;
    let jaAbriu = true;
    try {
      reduzido = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      jaAbriu = sessionStorage.getItem(CHAVE_DA_ABERTURA) === "1";
      sessionStorage.setItem(CHAVE_DA_ABERTURA, "1");
    } catch {
      return; // sem armazenamento ou sem matchMedia: sem abertura
    }
    if (!deveAbrir({ reduzido, jaAbriu })) return;
    const { marca, saida, lente, maximo } = TEMPOS_DA_ABERTURA;
    const relogios: number[] = [];
    const depois = (ms: number, f: () => void) => relogios.push(window.setTimeout(f, ms));
    // A primeira mudança de estado já num temporizador (não no corpo do efeito): a marca aparece no próximo quadro.
    depois(0, () => { setRaio(raioDaLente(window.innerWidth, window.innerHeight)); setFase("marca"); });
    depois(marca, () => setFase("saindo"));
    depois(marca + saida, () => setFase("lente"));
    depois(Math.min(maximo, marca + saida + lente + 100), () => setFase(null));
    return () => relogios.forEach((r) => window.clearTimeout(r));
  }, []);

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
