"use client";

import { useEffect } from "react";

import { CHAVE_DO_SINO } from "../lib/inicio/sino";
import { CHAVE_DA_ABERTURA } from "../lib/visual/abertura";

/**
 * A tela de entrada apaga as lembranças da aba (#96): quem chega aqui saiu, teve a sessão revogada ou vencida, e a
 * próxima pessoa nesta aba não vê o resumo do acesso anterior. Não desenha nada.
 */
export function EsquecerLembrancas() {
  useEffect(() => {
    // 27/12: e a marca da abertura do Sinal, para o próximo login ver a abertura de novo.
    try { sessionStorage.removeItem(CHAVE_DO_SINO); sessionStorage.removeItem(CHAVE_DA_ABERTURA); } catch { /* aba sem armazenamento: não há o que apagar */ }
  }, []);
  return null;
}
