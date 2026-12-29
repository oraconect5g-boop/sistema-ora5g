"use client";
import { useState } from "react";
import { ATENDIMENTO } from "../../../../componentes/vitrine/partes";
import { brl } from "../../../../lib/formato";
import { entradaEmCentavos } from "../../../../lib/loja/analise-locacao";

export function ConsultaDaLocacao({ preco, entrada, planoAtivo }: { preco: number; entrada: number; planoAtivo: boolean }) {
  const [texto, setTexto] = useState((entrada / 100).toFixed(2).replace(".", ","));
  const valor = entradaEmCentavos(texto, preco);
  return <section className="space-y-4 rounded-cartao border border-borda bg-white p-4">
    <p>Preço de referência do balcão: <strong>{brl(preco)}</strong>.</p>
    <label className="block text-sm font-medium" htmlFor="entrada-sugerida">Entrada sugerida (aproximadamente 30%, editável)</label>
    <input id="entrada-sugerida" type="text" inputMode="decimal" autoComplete="off" value={texto} onChange={e => setTexto(e.target.value)} aria-invalid={valor === null} aria-describedby="entrada-aviso" className="w-full rounded-xl border border-borda px-3 py-2" />
    <p id="entrada-aviso" className="text-sm">{valor === null ? "Informe um valor entre zero e o preço de referência." : `Entrada informada: ${brl(valor)}. Não é caução, parcela, pagamento ou condição aprovada.`}</p>
    <p>{planoAtivo ? "Há um plano cadastrado para esta versão; condições e disponibilidade serão conferidas pelo atendimento." : "Não há plano ativo cadastrado para esta versão. Consulte as condições com o atendimento."}</p>
    <p className="text-sm">Não há aprovação, solicitação registrada ou reserva de estoque nesta tela. Nenhum documento é solicitado aqui. Ao abrir o atendimento, informe o aparelho, a versão, a loja escolhida e a entrada pretendida.</p>
    {valor !== null && <a href={ATENDIMENTO} className="inline-flex min-h-11 items-center rounded-xl border border-borda px-4 font-semibold text-acao">Abrir atendimento comercial no WhatsApp</a>}
  </section>;
}
