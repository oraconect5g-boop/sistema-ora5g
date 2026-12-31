"use client";

import { Undo2 } from "lucide-react";
import { startTransition, useActionState, useEffect, useSyncExternalStore } from "react";

import { Aviso, Botao, Selo, type Tom } from "../../../componentes/ui";
import { brl } from "../../../lib/formato";
import {
  podeDesistir, proximoPasso, ROTULOS_DA_DESISTENCIA, TEXTOS_SEM_DESISTENCIA, textoDoPrazo, type SituacaoDaDesistencia,
} from "../../../lib/loja/arrependimento";
import type { PedidoDoSite } from "../../../lib/loja/carrinho";
import { acaoDaDesistencia, type ErroDaDesistencia, type EstadoDaDesistencia } from "./acoes";

export const ERROS_DA_DESISTENCIA: Record<ErroDaDesistencia, string> = {
  dados: "Não deu para conferir o pedido. Abra-o de novo em \"Meu pedido\".",
  confirmar: "Para desistir, marque que quer desistir da compra.",
  limite: "Muitas tentativas seguidas deste aparelho. Espere um pouco e tente de novo.",
  nao_achado: "Não achamos o pedido com este WhatsApp. Abra-o de novo em \"Meu pedido\".",
  indisponivel: "A desistência pelo site não está disponível agora. Fale com a loja.",
  falha: "Não deu para falar com a loja agora. Tente de novo em instantes.",
};
const TONS: Record<SituacaoDaDesistencia, Tom> = { pedida: "info", recebida: "info", reembolso_aprovado: "sucesso", reembolsada: "sucesso", recusada: "aviso" };
const semAssinatura = () => () => undefined;
const quando = (iso: string) => new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" }).format(new Date(iso));

/**
 * A desistência do pedido (ORA-ONLINE-005; ADR-032), na página do pedido. Pago pelo site: a tela pede a situação sozinha
 * ao abrir (e quando o Pix acaba de ser pago) e mostra o botão de desistir, a confirmação com o protocolo e a situação.
 * Pago na loja: a troca e a devolução seguem a política da loja (D-026).
 */
export function DesistenciaDoPedido({ pedido, whatsapp, retiradaVerificada = false }: { pedido: PedidoDoSite; whatsapp: string; retiradaVerificada?: boolean }) {
  const [estado, enviar, enviando] = useActionState<EstadoDaDesistencia, FormData>(acaoDaDesistencia, { situacao: "inicio" });
  const carregar = pagoPeloSite(pedido) && estado.situacao === "inicio";
  useEffect(() => {
    if (!carregar) return;
    const dados = new FormData();
    dados.set("codigo", pedido.codigo);
    dados.set("whatsapp", whatsapp);
    dados.set("acao", "ver");
    startTransition(() => enviar(dados));
  }, [carregar, pedido.codigo, whatsapp, enviar]);
  return <TelaDaDesistencia pedido={pedido} whatsapp={whatsapp} retiradaVerificada={retiradaVerificada} estado={estado} enviar={enviar} enviando={enviando} />;
}

const pagoPeloSite = (pedido: PedidoDoSite) => pedido.pagamento.situacao === "pago" || pedido.pagamento.situacao === "estornado";

/** O desenho de cada situação (separado do estado para o teste renderizar cada uma no servidor). */
export function TelaDaDesistencia({ pedido, whatsapp, estado, enviar, enviando, retiradaVerificada = false }: {
  pedido: PedidoDoSite; whatsapp: string; estado: EstadoDaDesistencia; enviar: (dados: FormData) => void; enviando: boolean; retiradaVerificada?: boolean;
}) {
  // Antes de o React assumir a página, o botão fica desligado: o envio sem o React recarregaria a página e o pedido aberto
  // (que veio de outra ação, a do "Meu pedido" ou a de reservar) se perderia.
  const hidratado = useSyncExternalStore(semAssinatura, () => true, () => false);
  if (!pagoPeloSite(pedido)) {
    // D-026: o pedido reservado no site e pago no balcão segue a política de troca da loja.
    return pedido.situacao === "atendido"
      ? <p className="rounded-cartao bg-slate-50 p-3 text-xs text-suave">{`Pedido pago na loja: a troca e a devolução seguem a política da loja. Fale com a loja ${pedido.loja.nome}.`}</p>
      : null;
  }
  const recebida = estado.situacao === "inicio" ? null : estado.arrependimento;
  // O estado de outro pedido não autoriza orientar retirada nem exibir seu protocolo.
  const a = recebida?.codigo === pedido.codigo ? recebida : null;
  const erro = recebida && !a ? "dados" : estado.situacao === "erro" ? estado.erro : null;
  const orientacaoSemConsulta = retiradaVerificada && pedido.situacao === "reservado" && pedido.pagamento.situacao === "pago"
    ? "Se quiser retirar, confirme a situação do pedido com a loja antes de ir." : null;
  if (erro === "indisponivel" && !a) {
    return pedido.pagamento.situacao === "pago"
      ? <div aria-live="polite"><Aviso tom="aviso">{ERROS_DA_DESISTENCIA.indisponivel}</Aviso>{orientacaoSemConsulta && <p className="mt-2 text-sm">{orientacaoSemConsulta}</p>}</div>
      : <div aria-live="polite"><Aviso tom="info">O pagamento foi estornado. Não foi possível consultar o histórico de devolução. Fale com a loja se precisar do protocolo.</Aviso></div>;
  }
  if (!a) {
    return erro ? (
      <div className="space-y-2" aria-live="polite">
        <Aviso tom="aviso">{ERROS_DA_DESISTENCIA[erro]}</Aviso>
        {orientacaoSemConsulta && <p className="text-sm">{orientacaoSemConsulta}</p>}
        <form action={enviar}>
          <Campos codigo={pedido.codigo} whatsapp={whatsapp} acao="ver" />
          <Botao type="submit" variante="secundario" className="w-full" disabled={enviando || !hidratado}>{enviando ? "Conferindo..." : "Ver a desistência"}</Botao>
        </form>
      </div>
    ) : null;
  }
  const d = a.devolucao;
  const pedidaAgora = estado.situacao === "pronto" && estado.pedida && d !== null;
  // Só após a consulta de desistência sem pedido vivo, e com a reserva ainda verificada, orientar retirada.
  // Uma falha ou a confirmação em envio não é prova de que não há pedido de desistência.
  const conviteRetirada = retiradaVerificada && pedido.situacao === "reservado" && pedido.pagamento.situacao === "pago"
    && estado.situacao === "pronto" && !estado.pedida && !enviando && a.pago_pelo_site && a.motivo === null && !a.retirado_em
    && (!d || (d.situacao === "recusada" && !d.retirado));
  const motivo = a.motivo !== null && a.motivo !== "fora_do_prazo" ? a.motivo : null;
  // Estornado por outro caminho, sem desistência: o bloco do Pix já diz que o pagamento foi devolvido.
  if (!d && motivo === "ja_estornado" && !erro) return null;
  return (
    <section className="space-y-3 rounded-cartao border border-borda p-4" aria-live="polite" aria-labelledby="desistencia-do-pedido">
      <h2 id="desistencia-do-pedido" className="flex items-center gap-2 text-sm font-semibold"><Undo2 aria-hidden className="size-4" /> Desistir da compra</h2>
      {erro && <Aviso tom={erro === "confirmar" ? "aviso" : "perigo"}>{ERROS_DA_DESISTENCIA[erro]}</Aviso>}
      {erro && !d && orientacaoSemConsulta && <p className="text-sm">{orientacaoSemConsulta}</p>}
      {conviteRetirada && <p className="text-sm">Se quiser seguir com a compra, mostre o código na loja para retirar o pedido.</p>}
      {d && (
        <div className="space-y-1 rounded-cartao bg-slate-50 p-3 text-sm">
          <p className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-semibold">{`Desistência nº ${d.numero}`}</span><Selo tom={TONS[d.situacao]} ponto>{ROTULOS_DA_DESISTENCIA[d.situacao]}</Selo>
          </p>
          {pedidaAgora && <p className="font-medium">{a.repetida ? `Você já tinha pedido a desistência deste pedido: é a mesma, nº ${d.numero}.`
            : `Recebemos o seu pedido de desistência. Guarde o número ${d.numero}: é o protocolo.`}</p>}
          <p className="text-xs text-suave">{`Pedida em ${quando(d.pedida_em)} · ${brl(d.valor_centavos)} pagos pelo site`}</p>
          <p>{proximoPasso(d, a.loja?.nome ?? null)}</p>
        </div>
      )}
      {podeDesistir(a) ? (
        <form action={enviar} className="space-y-2">
          <Campos codigo={pedido.codigo} whatsapp={whatsapp} acao="desistir" />
          <p className="text-sm">{textoDoPrazo(a)}</p>
          <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" name="confirmo" value="sim" required className="mt-1 size-4 accent-acao" />
            <span>{a.motivo === "fora_do_prazo" ? "Quero registrar o pedido de desistência mesmo fora do prazo."
              : `Quero desistir desta compra e receber de volta ${brl(a.valor_centavos ?? pedido.total_centavos)} pelo mesmo meio do pagamento.`}</span>
          </label>
          <Botao type="submit" variante="secundario" className="w-full" disabled={enviando || !hidratado} enquanto="Registrando...">
            {a.motivo === "fora_do_prazo" ? "Registrar o pedido de desistência" : "Desistir da compra"}
          </Botao>
          <p className="text-xs text-suave">A confirmação aparece aqui na hora, com o número do protocolo. Com o código e o seu WhatsApp, você acompanha em &quot;Meu pedido&quot;.</p>
        </form>
      ) : !d && motivo && <p className="text-sm">{TEXTOS_SEM_DESISTENCIA[motivo]}</p>}
    </section>
  );
}

function Campos({ codigo, whatsapp, acao }: { codigo: string; whatsapp: string; acao: "ver" | "desistir" }) {
  return (
    <>
      <input type="hidden" name="codigo" value={codigo} />
      <input type="hidden" name="whatsapp" value={whatsapp} />
      <input type="hidden" name="acao" value={acao} />
    </>
  );
}
