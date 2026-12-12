"use client";

import { Star } from "lucide-react";
import { useActionState } from "react";

import { BotaoDeEnvio } from "../../componentes/BotaoDeEnvio";
import { marcarFotoPrincipal } from "./acoes";

type Estado = { ok: boolean; erro?: string };

const ESTADOS: Record<string, string | undefined> = {
  ok: "Foto principal atualizada.",
  permissao: "Sem permissão.",
  falha: "Erro ao atualizar.",
  dados: "Dados inválidos.",
};

export function MarcarComoPrincipal({ fotoId, principal }: { fotoId: string; principal: boolean }) {
  const [estado, acao] = useActionState<Estado, FormData>(marcarFotoPrincipal, { ok: true });
  const msg = !estado.ok ? (ESTADOS[estado.erro ?? ""] ?? estado.erro) : null;

  return (
    <form action={acao}>
      <input type="hidden" name="foto" value={fotoId} />
      <BotaoDeEnvio
        enquanto="salvando…"
        disabled={principal}
        className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-semibold transition"
      >
        <Star aria-hidden className={principal ? "size-3 fill-current" : "size-3"} />
        {principal ? "principal" : "tornar principal"}
      </BotaoDeEnvio>
      {msg && <span className="ml-2 text-xs text-suave">{msg}</span>}
    </form>
  );
}
