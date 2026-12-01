"use client";

import { useState } from "react";

import { brl } from "../../lib/formato";
import { lerValor } from "../../lib/vendas/regras";

const META_DA_LOJA = 10_000;

function comparacao(contado: number, referencia: number) {
  const diferenca = contado - referencia;
  if (diferenca === 0) return "Igual à referência.";
  return diferenca > 0 ? `Sobra de ${brl(diferenca)}.` : `Falta de ${brl(-diferenca)}.`;
}

export function ContagemDoFechamento({ esperado }: { esperado?: number }) {
  const [valor, definirValor] = useState("");
  const lido = lerValor(valor);
  const contado = lido !== null && lido >= 0 ? lido : null;

  return (
    <div className="space-y-2 sm:col-span-3">
      <label className="block text-xs font-medium">
        Dinheiro contado (R$)
        <input name="contado" inputMode="decimal" required value={valor}
          onChange={(evento) => definirValor(evento.target.value)}
          className="mt-1 min-h-11 w-full rounded-botao border border-borda bg-white px-3 text-sm" />
      </label>
      <p className="text-sm">Meta de fundo de troco da loja: <strong>{brl(META_DA_LOJA)}</strong></p>
      <p className="text-xs text-suave">A meta é da loja. A comparação usa só o valor digitado para esta gaveta.</p>
      {contado !== null && (
        <div className="space-y-1 text-sm" aria-live="polite">
          <p>Contado × esperado na gaveta: {esperado === undefined ? "Esperado indisponível." : comparacao(contado, esperado)}</p>
          <p>Contado × meta de fundo de troco da loja: {comparacao(contado, META_DA_LOJA)}</p>
        </div>
      )}
    </div>
  );
}
