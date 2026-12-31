"use client";

import { CalendarClock, CheckCircle2, Info, MapPin, Store } from "lucide-react";
import Link from "next/link";
import { useActionState, type ReactNode } from "react";

import { Aviso, Botao } from "../../../componentes/ui";
import { brl } from "../../../lib/formato";
import { ERROS_DO_PEDIDO, nomeDoItem, type PedidoDoSite } from "../../../lib/loja/carrinho";
import { DesistenciaDoPedido } from "../pedido/DesistenciaDoPedido";
import { pedirNoSite, type EstadoDoPedido } from "./acoes";
import { ComOPix, type prazoDoPedido } from "./PagamentoDoPedido";

const campo = "mt-1 min-h-12 w-full rounded-botao border border-borda bg-white px-3.5 text-[15px] outline-none focus:border-acao focus:ring-2 focus:ring-acao/20";
const dataHora = (iso: string) => new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", weekday: "long", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }).format(new Date(iso));
const SITUACOES: Record<PedidoDoSite["situacao"], string> = { reservado: "Reservado", vencido: "Vencido", atendido: "Retirado na loja", cancelado: "Cancelado" };

/** O pedido: o código grande para mostrar no balcão, os itens, o total, a loja e até quando vale. */
export function PedidoDoSiteNaTela({ pedido: inicial, feito, whatsapp }: { pedido: PedidoDoSite; feito: boolean; whatsapp: string | null }) {
  // O Pix do pedido (PAY-014a) devolve a visão do pedido de novo: a tela inteira acompanha (pago, vale até, total).
  return <ComOPix key={inicial.codigo} pedido={inicial} whatsapp={whatsapp}>{(pedido, pix, prazo) => (
    <TelaDoPedido pedido={pedido} feito={feito} whatsapp={whatsapp} pix={pix} prazo={prazo} />
  )}</ComOPix>;
}

/** O desenho do pedido acompanha o retorno da consulta e os prazos verificados. */
export function TelaDoPedido({ pedido, feito, whatsapp, pix, prazo }: {
  pedido: PedidoDoSite; feito: boolean; whatsapp: string | null; pix: ReactNode; prazo: ReturnType<typeof prazoDoPedido>;
}) {
  // Um Pix pago não comprova que o visitante não pediu desistência. O convite do pago fica no bloco que a consulta.
  const conviteRetiradaNaLoja = prazo.retirar && pedido.pagamento.situacao !== "pago";
  return (
    <section className="space-y-4 rounded-cartao border border-sucesso/30 bg-white p-5" aria-live="polite">
      <p className={`flex items-center gap-2 font-semibold ${prazo.reserva && prazo.verificado ? "text-sucesso" : "text-suave"}`}>{prazo.reserva && prazo.verificado ? <CheckCircle2 aria-hidden className="size-5" /> : <Info aria-hidden className="size-5" />} {feito && prazo.reserva && prazo.verificado ? "Pedido reservado" : `Pedido: ${SITUACOES[pedido.situacao]}`}{pedido.situacao === "reservado" && (!prazo.reserva || !prazo.verificado) ? " (última situação consultada)" : ""}</p>
      <div className="rounded-cartao bg-acao-clara px-4 py-5 text-center">
        <p className="text-sm text-suave">{conviteRetiradaNaLoja ? "Mostre este código no balcão" : "Código do pedido"}</p>
        <p className="numeros mt-1 text-4xl font-extrabold tracking-[0.25em] text-acao">{pedido.codigo}</p>
      </div>
      <ul className="divide-y divide-borda text-sm">
        {pedido.itens.map((i, n) => (
          <li key={n} className="flex justify-between gap-3 py-2"><span>{nomeDoItem(i.produto, i.variacao)}</span><span className="numeros shrink-0 whitespace-nowrap font-semibold">{brl(i.preco_centavos)}</span></li>
        ))}
        <li className="flex justify-between gap-3 py-2 font-bold"><span>{pedido.pagamento.situacao === "pago" ? "Total, pago pelo site" : prazo.retirar ? "Total na loja" : "Total do pedido"}</span><span className="numeros">{brl(pedido.total_centavos)}</span></li>
      </ul>
      <dl className="space-y-2 text-sm">
        <div><dt className="flex items-center gap-1 text-suave"><Store aria-hidden className="size-4" /> {conviteRetiradaNaLoja ? "Retire em" : "Loja do pedido"}</dt>
          <dd className="font-medium">{pedido.loja.nome}</dd>
          {(pedido.loja.endereco || pedido.loja.cidade) && <dd className="flex items-start gap-1 text-xs text-suave"><MapPin aria-hidden className="mt-0.5 size-3.5 shrink-0" />{[pedido.loja.endereco, pedido.loja.cidade].filter(Boolean).join(" · ")}</dd>}
        </div>
        {pedido.situacao === "reservado" && (
          <div><dt className="flex items-center gap-1 text-suave"><CalendarClock aria-hidden className="size-4" /> Vale até</dt><dd className="font-medium first-letter:uppercase">{Number.isFinite(Date.parse(pedido.expira_em)) ? dataHora(pedido.expira_em) : "Prazo não disponível"}</dd></div>
        )}
      </dl>
      {pix}
      {/* ONLINE-005 (ADR-032): a desistência do pedido pago pelo site; o pago na loja segue a política da loja (D-026). */}
      {whatsapp !== null && <DesistenciaDoPedido key={pedido.codigo} pedido={pedido} whatsapp={whatsapp} retiradaVerificada={prazo.retirar} />}
      <p className="text-xs text-suave">Guarde o código: com ele e o seu WhatsApp, você acompanha o pedido em &quot;Meu pedido&quot;.{prazo.reserva && " Confira a situação antes de retirar se o prazo informado tiver passado."}</p>
      <Link href="/loja" className="inline-flex min-h-10 items-center text-sm font-semibold text-acao">Voltar à loja</Link>
    </section>
  );
}

/**
 * O formulário do pedido: nome, WhatsApp e o aceite do uso dos dados só para este pedido. Com o carrinho vazio, a página
 * manda `vazio` no lugar do formulário. ONLINE-k: o pedido feito esvazia o carrinho (o cookie), e a página volta vazia; a
 * página põe este componente com a mesma chave nos dois casos, e ele segue montado, mostrando o pedido reservado.
 */
export function FormularioDoPedido({ pagamentoPeloSite = false, vazio, revisao = "" }: { pagamentoPeloSite?: boolean; vazio?: ReactNode; revisao?: string }) {
  const [estado, pedir, pedindo] = useActionState<EstadoDoPedido, FormData>(pedirNoSite, { situacao: "vazio" });
  if (estado.situacao === "pronto") return <PedidoDoSiteNaTela pedido={estado.pedido} feito whatsapp={estado.whatsapp} />;
  if (vazio) return vazio;
  const antes = estado.situacao === "erro" ? estado.digitado : undefined;
  return (
    <form action={pedir} className="space-y-4 rounded-cartao border border-borda bg-white p-5">
      {/* J09 (27/12): a versão do carrinho que esta tela mostra; o servidor só reserva se for a mesma do cookie. */}
      <input type="hidden" name="revisao" value={revisao} />
      {estado.situacao === "erro" && <Aviso tom="perigo">{ERROS_DO_PEDIDO[estado.erro]}</Aviso>}
      <label className="block text-sm font-medium">Seu nome
        <input name="nome" required minLength={2} maxLength={80} autoComplete="name" defaultValue={antes?.nome} className={campo} />
      </label>
      <label className="block text-sm font-medium">WhatsApp com DDD
        <input name="whatsapp" required inputMode="tel" autoComplete="tel" placeholder="(41) 99999-0000" maxLength={20} defaultValue={antes?.whatsapp} className={campo} />
      </label>
      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" name="aceite" value="sim" required defaultChecked={antes?.aceite} className="mt-1 size-4 accent-acao" />
        <span>Concordo que a Ora 5G use meu nome e meu WhatsApp só para este pedido: para a loja confirmar e combinar a retirada.</span>
      </label>
      <Botao type="submit" className="w-full" disabled={pedindo}>{pedindo ? "Reservando..." : "Reservar o pedido por 24 horas"}</Botao>
      <p className="text-xs text-suave">{`Tudo ou nada: se um item acabar, nada fica reservado. ${pagamentoPeloSite
        ? "Depois de reservar, você paga com Pix aqui mesmo ou na loja, na retirada."
        : "Você paga na loja, na retirada. O pagamento pelo site ainda não está disponível."}`}</p>
    </form>
  );
}
