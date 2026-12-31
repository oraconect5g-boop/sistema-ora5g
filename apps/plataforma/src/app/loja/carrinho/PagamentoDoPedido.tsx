"use client";

import { CheckCircle2, Copy, ExternalLink, LoaderCircle, QrCode as IconeDoQr } from "lucide-react";
import { startTransition, useActionState, useEffect, useState, useSyncExternalStore, type ReactNode } from "react";

import { QrCode } from "../../../componentes/QrCode";
import { Aviso, Botao } from "../../../componentes/ui";
import { agora, brl } from "../../../lib/formato";
import { formasDePagarPeloSite, type PedidoDoSite, type ProvedorDoSite } from "../../../lib/loja/carrinho";
import { acaoDoPagamento, type ErroDoPagamento, type EstadoDoPagamento } from "./acoes";

export const ERROS_DO_PAGAMENTO: Record<ErroDoPagamento, string> = {
  dados: "Não deu para conferir o pedido. Abra-o de novo em \"Meu pedido\".",
  limite: "Muitas tentativas seguidas deste aparelho. Espere um pouco e tente de novo.",
  indisponivel: "O pagamento pelo site não está disponível agora. Confira a situação antes de tentar outro pagamento.",
  nao_pagavel: "Este pedido não pode mais ser pago pelo site neste momento. Confira a situação do pedido.",
  nao_achado: "Não achamos o pedido com este WhatsApp. Abra-o de novo em \"Meu pedido\".",
  falha: "Não deu para falar com o pagamento agora. Confira a situação antes de tentar outro pagamento.",
};
// Enquanto o Pix é preparado (o worker cria o link na Asaas ou a cobrança na PicPay), a tela pergunta de novo a cada 4
// segundos, até 15 vezes (1 minuto); depois, fica o botão.
export const INTERVALO_DA_ESPERA = 4_000;
export const VEZES_DA_ESPERA = 15;

// O relógio local só limita os convites; não altera o estado do pedido ou confirma o pagamento.
export function prazoDoPedido(pedido: PedidoDoSite, instante: number, conferido = true) {
  const fim = Date.parse(pedido.expira_em);
  const valido = Number.isFinite(instante) && Number.isFinite(fim);
  const reserva = pedido.situacao === "reservado" && valido && fim > instante;
  const pg = pedido.pagamento;
  const fimPix = pg.pix_expira_em ? Date.parse(pg.pix_expira_em) : NaN;
  const verificado = pedido.convites_verificados === true;
  const pix = conferido && verificado && reserva && pg.situacao === "aguardando" &&
    (pg.provedor === "picpay" ? !!pg.pix && Number.isFinite(fimPix) && fimPix > instante : !!pg.link);
  const retirar = conferido && verificado && reserva && (pg.situacao === null || pg.situacao === "pago");
  return { reserva, pix, retirar, verificado, valido, passou: valido && fim <= instante };
}

// Reavalia ao voltar à aba, inclusive após suspensão do telefone, e limpa todas as assinaturas.
// Snapshot primitivo: não devolve um Date novo a cada chamada do React.
const relogio = () => Math.ceil(agora().getTime() / 1_000) * 1_000;
const semRelogio = () => NaN;
export function acompanharRelogio(atualizar: () => void) {
  const intervalo = window.setInterval(atualizar, 1_000);
  window.addEventListener("focus", atualizar);
  window.addEventListener("pageshow", atualizar);
  document.addEventListener("visibilitychange", atualizar);
  return () => {
    window.clearInterval(intervalo);
    window.removeEventListener("focus", atualizar);
    window.removeEventListener("pageshow", atualizar);
    document.removeEventListener("visibilitychange", atualizar);
  };
}

const semAssinatura = () => () => undefined;
const quando = (iso: string) => new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }).format(new Date(iso));

type Props = {
  pedido: PedidoDoSite;
  /** O WhatsApp do pedido (só números), de quem acabou de pedir ou de consultar; sem ele, só o texto. */
  whatsapp: string | null;
  erro: ErroDoPagamento | null;
  enviar: (dados: FormData) => void;
  enviando: boolean;
  instante: number;
};

/**
 * O pedido com o Pix (lote PAY-014a; ADR-025): guarda a visão do pedido que a ação do Pix devolve e a entrega a quem
 * desenha o pedido, com o bloco do Pix pronto. Assim a tela inteira acompanha o pagamento (pago, vale até, total).
 */
export function ComOPix({ pedido, whatsapp, children }: {
  pedido: PedidoDoSite; whatsapp: string | null; children: (pedido: PedidoDoSite, pix: ReactNode, prazo: ReturnType<typeof prazoDoPedido>) => ReactNode;
}) {
  const [estado, enviar, enviando] = useActionState<EstadoDoPagamento, FormData>(acaoDoPagamento, { pedido, whatsapp: whatsapp ?? "", erro: null });
  const instante = useSyncExternalStore(estado.pedido.situacao === "reservado" ? acompanharRelogio : semAssinatura, relogio, semRelogio);
  return children(estado.pedido,
    <PagamentoDoPedido pedido={estado.pedido} whatsapp={whatsapp === null ? null : estado.whatsapp} erro={estado.erro} enviar={enviar} enviando={enviando} instante={instante} />,
    prazoDoPedido(estado.pedido, instante, estado.erro === null && !enviando));
}

/**
 * O Pix do pedido do site (lote PAY-014a; ADR-025): pedir, esperar o link, pagar na página da Asaas e ver a confirmação.
 * PicPay (03/12/2026): só com ela ligada, a outra forma de pagar; o QR Code e o copia e cola aparecem aqui mesmo.
 */
export function PagamentoDoPedido({ pedido, whatsapp, erro, enviar, enviando, instante }: Props) {
  const pg = pedido.pagamento;
  const prazo = prazoDoPedido(pedido, instante, erro === null && !enviando);
  // Antes de o React assumir a página (a hidratação), os botões ficam desligados: o envio sem o React recarregaria a
  // página, e o pedido aberto (que veio de outra ação, a do "Meu pedido" ou a de reservar) se perderia. O Pix precisa do
  // React de qualquer jeito (a espera pelo link e a conferência).
  const hidratado = useSyncExternalStore(semAssinatura, () => true, () => false);
  const [vezes, setVezes] = useState(0);
  const esperando = hidratado && prazo.reserva && pg.situacao === "criando" && whatsapp !== null;
  useEffect(() => {
    if (!esperando || enviando || vezes >= VEZES_DA_ESPERA) return;
    const espera = setTimeout(() => {
      if (!prazoDoPedido(pedido, agora().getTime()).reserva) return;
      setVezes((v) => v + 1);
      const dados = new FormData();
      dados.set("codigo", pedido.codigo);
      dados.set("whatsapp", whatsapp as string);
      dados.set("acao", "ver");
      startTransition(() => enviar(dados));
    }, INTERVALO_DA_ESPERA);
    return () => clearTimeout(espera);
  }, [esperando, enviando, vezes, pedido, whatsapp, enviar]);

  return <TelaDoPagamento pedido={pedido} whatsapp={whatsapp} erro={erro} enviar={enviar} enviando={enviando} instante={instante} hidratado={hidratado} vezes={vezes} />;
}

/** O desenho usa somente o estado recebido e depende de hidratação para expor as ações de pagamento. */
export function TelaDoPagamento({ pedido, whatsapp, erro, enviar, enviando, instante, hidratado, vezes }: Props & { hidratado: boolean; vezes: number }) {
  const pg = pedido.pagamento;
  const prazo = prazoDoPedido(pedido, instante, erro === null && !enviando);
  const campos = (acao: "pagar" | "pagar_picpay" | "ver") => (
    <>
      <input type="hidden" name="codigo" value={pedido.codigo} />
      <input type="hidden" name="whatsapp" value={whatsapp ?? ""} />
      <input type="hidden" name="acao" value={acao} />
    </>
  );
  const verDeNovo = (rotulo: string) => whatsapp !== null && (
    <form action={enviar}>{campos("ver")}<Botao type="submit" variante="secundario" className="w-full" disabled={enviando || !hidratado}>{enviando ? "Conferindo..." : rotulo}</Botao></form>
  );

  const valor = brl(pg.valor_centavos ?? pedido.total_centavos);
  const formas = whatsapp === null || !prazo.reserva ? [] : formasDePagarPeloSite(pedido, instante);
  // Com uma forma só, o botão de sempre; com as duas, cada uma diz onde o Pix aparece.
  const rotuloDaForma = (forma: ProvedorDoSite) => formas.length === 1 ? `Pagar agora com Pix (${brl(pedido.total_centavos)})`
    : forma === "picpay" ? `Pix pela PicPay, aqui mesmo (${brl(pedido.total_centavos)})` : `Pix pela Asaas, em outra página (${brl(pedido.total_centavos)})`;
  let corpo: React.ReactNode = null;
  // T4 (J09): só o pedido reservado convida a retirar ou a pagar; retirado, cancelado ou vencido mostra o histórico.
  // O pagamento e a retirada já realizada são fatos. O convite novo depende também da consulta de desistência.
  const posPago = pedido.situacao === "atendido" ? " Pedido já retirado na loja." : "";
  if (pg.situacao === "pago") {
    corpo = (
      <div className="rounded-cartao bg-sucesso/10 p-4 text-sm">
        <p className="flex items-center gap-2 font-semibold text-sucesso"><CheckCircle2 aria-hidden className="size-5" /> Pago pelo site</p>
        <p className="mt-1">{`${valor} pagos com Pix${pg.pago_em ? ` em ${quando(pg.pago_em)}` : ""}.${posPago}`}</p>
        {prazo.retirar && <p className="mt-2">Confira a situação do pedido e da desistência antes de combinar a retirada.</p>}
        {!prazo.retirar && pedido.situacao !== "atendido" && <p className="mt-2">Pagamento confirmado. Confira a situação do pedido com a loja; não pague novamente.</p>}
        {!prazo.retirar && pedido.situacao === "reservado" && verDeNovo("Conferir situação")}
      </div>
    );
  } else if (pg.situacao === "estornado") {
    corpo = <p className="text-sm">O pagamento pelo site foi devolvido (estornado).</p>;
  } else if (pg.situacao === "falhou" || pg.situacao === "cancelado" || (pedido.situacao === "reservado" && !prazo.verificado)) {
    corpo = <div className="space-y-2"><p className="text-sm">O pedido precisa de conferência com a loja. Se você já efetuou o pagamento, não pague novamente. Confira a situação antes de pagar ou retirar.</p>{verDeNovo("Conferir situação")}</div>;
  } else if (!hidratado && pedido.situacao === "reservado") {
    // Sem hidratação não há link, QR ou dados copiáveis nem formulário de nova cobrança.
    corpo = <p className="text-sm">As opções de pagamento serão exibidas quando a conferência estiver disponível.</p>;
  } else if (erro && prazo.reserva) {
    corpo = <div className="space-y-2"><p className="text-sm">Confira a situação antes de pagar ou retirar.</p>{verDeNovo("Conferir situação")}</div>;
  } else if (!prazo.reserva || (pg.situacao === "aguardando" && !prazo.pix && !enviando)) {
    // Sem prazo verificável ou QR/link válido, não ofereça uma segunda cobrança nem suponha estorno.
    corpo = (pedido.situacao === "reservado" || pg.situacao === "aguardando" || pg.situacao === "criando") && (
      <div className="space-y-2">
        <p className="text-sm">{pedido.situacao === "reservado"
          ? !prazo.valido ? "Não foi possível conferir o prazo deste pedido."
            : prazo.passou ? "O prazo informado do pedido passou."
              : "O Pix deste pedido não está disponível neste momento."
          : "O pedido não está reservado."} {pg.situacao === "criando" || pg.situacao === "aguardando" ? "Confira se o pagamento foi confirmado; não pague novamente." : "Confira a situação antes de pagar ou retirar."}</p>
        {verDeNovo("Conferir situação")}
      </div>
    );
  } else if (enviando && pg.situacao !== "criando") {
    corpo = <p className="text-sm">Conferindo situação...</p>;
  } else if (pg.situacao === "aguardando" && prazo.pix && pg.link) {
    corpo = (
      <div className="space-y-2">
        <a href={pg.link} target="_blank" rel="noopener noreferrer"
          onClick={(evento) => { if (!prazoDoPedido(pedido, agora().getTime()).pix) evento.preventDefault(); }}
          className="inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-botao bg-acao px-4 font-semibold text-white">
          <IconeDoQr aria-hidden className="size-5" />{`Pagar ${valor} com Pix`}<ExternalLink aria-hidden className="size-4" />
        </a>
        <p className="text-xs text-suave">Abre a página de pagamento da Asaas, com o QR Code e o Pix copia e cola. Pagou? Volte aqui e use o botão de conferir.</p>
        {verDeNovo("Já paguei: conferir")}
      </div>
    );
  } else if (pg.situacao === "aguardando" && pg.provedor === "picpay" && prazo.pix && pg.pix) {
    // O cliente que está no próprio celular não lê o QR da tela: o copia e cola e o botão de copiar vêm junto.
    corpo = (
      <div className="space-y-2">
        <p className="text-sm font-semibold">{`Pague ${valor} com Pix`}</p>
        <div className="flex justify-center"><QrCode texto={pg.pix} rotulo={`QR Code do Pix do pedido ${pedido.codigo}`} className="size-48 bg-white" /></div>
        <p className="text-xs text-suave">{`No app do banco, leia o QR Code ou cole o código abaixo${pg.pix_expira_em ? `. Vale até ${quando(pg.pix_expira_em)}` : ""}. Cobrança feita pela PicPay. Pagou? Use o botão de conferir.`}</p>
        <textarea readOnly value={pg.pix} aria-label={`Pix copia e cola do pedido ${pedido.codigo}`}
          className="numeros h-20 w-full rounded-botao border border-borda bg-white p-2 text-xs text-black" />
        <CopiarOCodigo texto={pg.pix} hidratado={hidratado} podeCopiar={() => prazoDoPedido(pedido, agora().getTime()).pix} />
        {verDeNovo("Já paguei: conferir")}
      </div>
    );
  } else if (pg.situacao === "criando") {
    corpo = (
      <div className="space-y-2">
        <p className="flex items-center gap-2 text-sm font-medium"><LoaderCircle aria-hidden className="size-4 motion-safe:animate-spin" /> Preparando o Pix...</p>
        {vezes >= VEZES_DA_ESPERA && verDeNovo("Ver de novo")}
      </div>
    );
  } else if (pg.situacao !== null) {
    corpo = <p className="text-sm">Confira a situação do pagamento.</p>;
  } else if (formas.length > 0) {
    corpo = (
      <div className="space-y-2">
        {formas.map((forma, i) => (
          <form key={forma} action={enviar}>
            {campos(forma === "picpay" ? "pagar_picpay" : "pagar")}
            <Botao type="submit" variante={i === 0 ? "primario" : "secundario"} className="w-full" disabled={enviando || !hidratado}>{enviando ? "Preparando..." : rotuloDaForma(forma)}</Botao>
          </form>
        ))}
        <p className="text-xs text-suave">{formas.length === 1 && formas[0] === "picpay" ? "O QR Code do Pix aparece aqui mesmo (cobrança feita pela PicPay). Ou pague na loja, na retirada." : "Ou pague na loja, na retirada."}</p>
      </div>
    );
  } else if (pedido.situacao === "reservado") {
    corpo = <p className="text-xs text-suave">O pagamento é feito na loja, na retirada.</p>;
  }
  return (
    <div className="space-y-2" aria-live="polite">
      {erro && <Aviso tom={erro === "nao_pagavel" || erro === "indisponivel" ? "aviso" : "perigo"}>{ERROS_DO_PAGAMENTO[erro]}</Aviso>}
      {corpo}
    </div>
  );
}

/** Copia o Pix copia e cola (no celular, selecionar o texto todo é difícil). Antes da hidratação, desligado. */
function CopiarOCodigo({ texto, hidratado, podeCopiar }: { texto: string; hidratado: boolean; podeCopiar: () => boolean }) {
  const [copiado, setCopiado] = useState<boolean | null>(null);
  const copiar = () => {
    if (!podeCopiar()) return;
    if (!navigator.clipboard) { setCopiado(false); return; }
    navigator.clipboard.writeText(texto).then(() => setCopiado(true), () => setCopiado(false));
  };
  return (
    <div className="space-y-1">
      <Botao type="button" variante="secundario" className="w-full" disabled={!hidratado} onClick={copiar}>
        <Copy aria-hidden className="size-4" />{copiado ? "Código copiado" : "Copiar o código do Pix"}
      </Botao>
      {copiado === false && <p className="text-xs text-suave">Não deu para copiar sozinho: toque no código acima, selecione tudo e copie.</p>}
    </div>
  );
}
