"use client";

import Link from "next/link";
import { useActionState } from "react";
import { BotaoDeEnvio } from "../../componentes/BotaoDeEnvio";
import { classeCampo } from "../../componentes/estilo-de-campo";
import { LerCodigo } from "../../componentes/LerCodigo";
import { nomeDaSituacao } from "../../lib/transferencias/regras";
import { buscarTransferencias } from "./acoes";

export function BuscaDeTransferencias() {
  const [resultado, buscar, pendente] = useActionState(buscarTransferencias, { itens: [], mensagem: "" });
  return <div className="my-4">
    <form action={buscar} role="search" aria-label="Transferências por produto ou código" className="flex flex-wrap items-end gap-2">
      <label className="text-sm font-medium" htmlFor="busca-transferencias">Produto, SKU, IMEI, ICCID ou número da transferência ou remessa
        <input id="busca-transferencias" name="busca" required maxLength={60} autoComplete="off" className={classeCampo} />
      </label>
      <BotaoDeEnvio enquanto="Buscando…" className="min-h-11 rounded-botao border px-3 text-sm font-semibold disabled:opacity-50">
        Buscar transferências
      </BotaoDeEnvio>
      <LerCodigo alvo="busca-transferencias" />
    </form>
    <div aria-live="polite" aria-busy={pendente}>
      {resultado.mensagem && <p className="mt-2 text-sm">{resultado.mensagem}</p>}
      {resultado.itens.length > 0 && <ul className="mt-2 space-y-1">
        {resultado.itens.map(t => <li key={t.numero}><Link className="inline-flex min-h-11 items-center font-semibold text-acao"
          href={`/transferencias?numero=${t.numero}`}>Nº {t.numero} · {t.produto} · {nomeDaSituacao(t.situacao)}{t.remessa && ` · Remessa nº ${t.remessa}`}</Link></li>)}
      </ul>}
    </div>
  </div>;
}
