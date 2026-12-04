"use client";

import { useEffect, useRef } from "react";

import { medirVisita } from "../medicao-acoes";

// A visita ao produto na medição dos anúncios (INTEG-MG): só vai para a página de quem disse sim, e só sai depois de a
// página abrir no aparelho (a pré-carga de um link não conta como visita). Não mostra nada.
export function MedicaoDaVisita({ produto }: { produto: string }) {
  // Uma visita por produto aberto (no desenvolvimento, o modo estrito do React roda o efeito duas vezes).
  const medido = useRef<string | null>(null);
  useEffect(() => {
    if (medido.current === produto) return;
    medido.current = produto;
    void medirVisita(produto).catch(() => {});
  }, [produto]);
  return null;
}
