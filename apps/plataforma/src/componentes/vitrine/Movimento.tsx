"use client";

import { useEffect, useRef } from "react";

// Liga o movimento da vitrine V6 depois da hidratação: o código vem num pedaço próprio (o Three.js em outro, só se houver
// WebGL), e sai inteiro quando a página sai da tela. Sem JavaScript, ou se o pedaço não chegar, o CSS mostra o texto
// parado (vitrine.css, "Sem o movimento").
export function Movimento() {
  const ancora = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const raiz = ancora.current?.closest<HTMLElement>(".ora-site");
    if (!raiz) return;
    let ligado = true;
    let parar: (() => void) | undefined;
    import("./movimento/iniciar")
      .then(({ iniciarVitrine }) => {
        if (ligado) parar = iniciarVitrine(raiz);
      })
      .catch(() => raiz.classList.add("ora-parado"));
    return () => {
      ligado = false;
      parar?.();
    };
  }, []);
  return <span ref={ancora} hidden />;
}
