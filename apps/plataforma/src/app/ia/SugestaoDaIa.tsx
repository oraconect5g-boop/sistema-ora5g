"use client";

import { ClipboardCopy, HandHelping, LoaderCircle, PackageSearch, Sparkles, X } from "lucide-react";
import { useEffect, useId, useState, useTransition } from "react";

import { Aviso, Botao, Selo } from "../../componentes/ui";
import { brl } from "../../lib/formato";
import type { PedidoDaSugestao, SugestaoNaTela } from "../../lib/ia/regras";
import { pedirSugestao, verSugestao } from "./acoes";

// A sugestão da IA no atendimento (ORA-AI-002, ORA-AI-003 e ORA-WHATS-007; ADR-031), pronta para encaixar ao lado da
// resposta da conversa: a pessoa pede, a IA sugere a resposta, a qualificação do contato e os produtos com estoque da loja
// do turno, e a pessoa revisa, edita e envia. A IA nunca envia nem grava nada sozinha (ORA-AI-005): "Usar esta resposta"
// só põe o texto no campo de resposta (ou copia), e quem envia é a pessoa, pelo botão da própria conversa. "Passar para
// uma pessoa" descarta a sugestão e leva a quem atende.
//
// Onde entra: app/atendimento/[id]/page.tsx, no cartão Mensagens, acima do formulário da resposta, só para quem tem
// ia.sugerir: <SugestaoDaIa mensagem={última mensagem do cliente} campoDaResposta="id do textarea name=texto"
// ancoraDePassar="id do cartão Quem atende" />. Sem `mensagem`, o componente pede o texto (a tela /ia usa assim).

const ESPERA_MS = 2_000;
const SEM_CONEXAO = "Não deu para falar com o servidor: confira a conexão e peça de novo.";
/** Até 2 minutos esperando a IA; depois, a pessoa pede de novo (o pedido fica no histórico do banco). */
const VEZES = 60;

const INTENCOES: Readonly<Record<string, string>> = {
  comprar: "Quer comprar", trocar_aparelho: "Quer trocar de aparelho", assistencia: "Assistência técnica", duvida: "Dúvida", reclamacao: "Reclamação", outro: "Outro assunto",
};
const URGENCIAS: Readonly<Record<string, string>> = { alta: "Urgência alta", media: "Urgência média", baixa: "Urgência baixa" };
const TEMPERATURAS: Readonly<Record<string, { texto: string; tom: "perigo" | "aviso" | "info" }>> = {
  quente: { texto: "Contato quente", tom: "perigo" }, morno: { texto: "Contato morno", tom: "aviso" }, frio: { texto: "Contato frio", tom: "info" },
};

type Estado =
  | { fase: "parado" }
  | { fase: "pedindo" }
  | { fase: "esperando"; id: string; vezes: number }
  | { fase: "pronta"; sugestao: SugestaoNaTela; baseVersao: number | null }
  | { fase: "erro"; erro: string };

/** A chave do pedido (uma por toque): o banco devolve o mesmo pedido se o mesmo toque chegar duas vezes. */
function novaChave() {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return `ia:${Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("")}`;
}

/** O que a tela diz quando o pedido termina sem sugestão (o motivo vem do worker, em português e sem dado pessoal). */
function desfecho(p: PedidoDaSugestao): Estado {
  if (p.situacao === "concluido" && p.sugestao) return { fase: "pronta", sugestao: p.sugestao, baseVersao: p.baseVersao };
  if (p.situacao === "concluido") return { fase: "erro", erro: "A resposta da IA veio fora da forma: peça de novo." };
  return { fase: "erro", erro: p.motivo ?? "A IA não respondeu: peça de novo." };
}

export function SugestaoDaIa({ mensagem, campoDaResposta, ancoraDePassar }: {
  /** A mensagem do cliente (na conversa); sem ela, o componente mostra o campo para colar o texto. */
  mensagem?: string;
  /** O id do campo de resposta da conversa: "Usar esta resposta" põe o texto nele (sem ele, copia). */
  campoDaResposta?: string;
  /** O id do cartão de quem atende: "Passar para uma pessoa" leva até ele. */
  ancoraDePassar?: string;
}) {
  const id = useId();
  const [digitada, setDigitada] = useState("");
  const [estado, setEstado] = useState<Estado>({ fase: "parado" });
  const [resposta, setResposta] = useState("");
  const [aviso, setAviso] = useState<string | null>(null);
  const [pendente, iniciar] = useTransition();
  const texto = (mensagem ?? digitada).trim();

  // Acompanha o pedido a cada 2 segundos, até a IA responder (ou desistir em 2 minutos). Trocar de estado cancela.
  const esperando = estado.fase === "esperando" ? estado : null;
  useEffect(() => {
    if (!esperando) return;
    let ativo = true;
    const relogio = setTimeout(async () => {
      const r = await verSugestao(esperando.id).catch(() => ({ ok: false as const, erro: SEM_CONEXAO }));
      if (!ativo) return;
      if (!r.ok) {
        setEstado({ fase: "erro", erro: r.erro });
      } else if (r.pedido.situacao === "pendente" || r.pedido.situacao === "processando") {
        setEstado(esperando.vezes >= VEZES
          ? { fase: "erro", erro: "A IA demorou demais para responder: peça de novo." }
          : { fase: "esperando", id: esperando.id, vezes: esperando.vezes + 1 });
      } else {
        const proximo = desfecho(r.pedido);
        if (proximo.fase === "pronta") setResposta(proximo.sugestao.resposta);
        setEstado(proximo);
      }
    }, ESPERA_MS);
    return () => {
      ativo = false;
      clearTimeout(relogio);
    };
  }, [esperando]);

  const pedir = () => iniciar(async () => {
    setAviso(null);
    setEstado({ fase: "pedindo" });
    const r = await pedirSugestao(texto, novaChave()).catch(() => ({ ok: false as const, erro: SEM_CONEXAO }));
    setEstado(r.ok ? { fase: "esperando", id: r.id, vezes: 0 } : { fase: "erro", erro: r.erro });
  });

  const usar = async () => {
    const campo = campoDaResposta ? document.getElementById(campoDaResposta) : null;
    if (campo instanceof HTMLTextAreaElement || campo instanceof HTMLInputElement) {
      campo.value = resposta;
      campo.dispatchEvent(new Event("input", { bubbles: true }));
      campo.focus();
      setAviso("A resposta foi para o campo da conversa: revise e toque em Enviar. A IA não envia nada.");
      return;
    }
    try {
      await navigator.clipboard.writeText(resposta);
      setAviso("Resposta copiada: cole na conversa, revise e envie. A IA não envia nada.");
    } catch {
      setAviso("Não deu para copiar daqui: selecione o texto da resposta e copie.");
    }
  };

  const passar = () => {
    setEstado({ fase: "parado" });
    setResposta("");
    const alvo = ancoraDePassar ? document.getElementById(ancoraDePassar) : null;
    if (alvo) {
      alvo.scrollIntoView({ block: "start" });
      setAviso("Sugestão descartada. A conversa fica com uma pessoa da loja: assuma ou passe adiante em Quem atende.");
    } else {
      setAviso("Sugestão descartada: responda você mesmo ou passe a conversa para outra pessoa da loja.");
    }
  };

  const descartar = () => {
    setEstado({ fase: "parado" });
    setResposta("");
    setAviso(null);
  };

  const ocupado = pendente || estado.fase === "pedindo" || estado.fase === "esperando";
  return (
    <section aria-labelledby={`${id}-titulo`} className="rounded-xl border border-borda bg-white p-3 sm:p-4">
      <h3 id={`${id}-titulo`} className="flex items-center gap-2 text-sm font-bold">
        <Sparkles aria-hidden className="size-4 text-acao" /> Sugestão da IA
      </h3>
      <p className="mt-1 text-xs text-suave">A IA só sugere: você revisa, edita e envia. Dados pessoais do cliente não vão à IA.</p>

      {mensagem === undefined && (
        <label className="mt-3 block text-sm font-medium">Mensagem do cliente
          <textarea
            value={digitada} onChange={(e) => setDigitada(e.target.value)} rows={3} maxLength={4_000}
            placeholder="Cole aqui a mensagem do cliente"
            className="mt-1 w-full rounded-botao border border-borda bg-white px-3 py-2 text-sm outline-none focus:border-acao focus:ring-2 focus:ring-acao/20"
          />
        </label>
      )}

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <Botao onClick={pedir} disabled={ocupado || texto === ""} variante={estado.fase === "pronta" ? "secundario" : "primario"} tamanho="sm">
          {ocupado ? <LoaderCircle aria-hidden className="size-4 animate-spin" /> : <Sparkles aria-hidden className="size-4" />}
          {estado.fase === "pronta" ? "Pedir outra sugestão" : "Pedir sugestão"}
        </Botao>
        {mensagem !== undefined && texto === "" && <span className="text-xs text-suave">Sem mensagem do cliente para sugerir.</span>}
      </div>

      <div role="status" aria-live="polite" className="mt-2 text-sm">
        {(estado.fase === "pedindo" || estado.fase === "esperando") && <p className="text-suave">A IA está escrevendo a sugestão…</p>}
        {aviso && <p className="text-sucesso">{aviso}</p>}
      </div>
      {estado.fase === "erro" && <Aviso tom="aviso" className="mt-2">{estado.erro}</Aviso>}

      {estado.fase === "pronta" && (
        <div className="mt-3 space-y-3">
          {estado.sugestao.passarParaPessoa && (
            <Aviso tom="aviso" titulo="A IA recomenda passar para uma pessoa">
              {estado.sugestao.motivoParaPessoa || "O pedido do cliente pede alguém da loja."}
            </Aviso>
          )}
          {estado.sugestao.alertas.length > 0 && (
            <Aviso tom="perigo" titulo="Confira antes de usar">
              <ul className="list-disc pl-4">{estado.sugestao.alertas.map((a) => <li key={a}>{a}</li>)}</ul>
            </Aviso>
          )}

          <label className="block text-sm font-medium">Resposta sugerida (edite à vontade)
            <textarea
              value={resposta} onChange={(e) => setResposta(e.target.value)} rows={4} maxLength={4_096}
              className="mt-1 w-full rounded-botao border border-borda bg-white px-3 py-2 text-sm outline-none focus:border-acao focus:ring-2 focus:ring-acao/20"
            />
          </label>

          <Qualificacao sugestao={estado.sugestao} />

          {estado.sugestao.produtos.length > 0 ? (
            <div>
              <p className="flex items-center gap-1.5 text-sm font-semibold"><PackageSearch aria-hidden className="size-4" /> Produtos com estoque nesta loja</p>
              <ul className="mt-1 divide-y divide-borda/70 rounded-xl border border-borda/70">
                {estado.sugestao.produtos.map((p) => (
                  <li key={p.id} className="px-3 py-2 text-sm">
                    <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                      <span className="min-w-0 font-medium">{p.nome}</span>
                      <span className="numeros shrink-0 font-semibold">{brl(p.precoCentavos)}</span>
                    </div>
                    <p className="text-xs text-suave">{`${p.disponivel} disponível(is)${p.motivo ? ` · ${p.motivo}` : ""}`}</p>
                  </li>
                ))}
              </ul>
            </div>
          ) : (
            <p className="text-xs text-suave">Nenhum produto da loja casou com a mensagem: a IA não sugeriu produto.</p>
          )}

          <p className="text-xs text-suave">
            {estado.baseVersao === null ? "Sem base de conhecimento gravada." : `Usou a base de conhecimento, versão ${estado.baseVersao}.`}
          </p>

          <div className="flex flex-wrap gap-2">
            <Botao onClick={() => void usar()} disabled={resposta.trim() === ""} tamanho="sm">
              <ClipboardCopy aria-hidden className="size-4" /> Usar esta resposta
            </Botao>
            <Botao onClick={passar} variante="secundario" tamanho="sm">
              <HandHelping aria-hidden className="size-4" /> Passar para uma pessoa
            </Botao>
            <Botao onClick={descartar} variante="fantasma" tamanho="sm">
              <X aria-hidden className="size-4" /> Descartar
            </Botao>
          </div>
        </div>
      )}
    </section>
  );
}

function Qualificacao({ sugestao: { qualificacao: q } }: { sugestao: SugestaoNaTela }) {
  const temperatura = TEMPERATURAS[q.temperatura];
  return (
    <div className="space-y-1.5">
      <p className="text-sm font-semibold">Qualificação do contato</p>
      <p className="flex flex-wrap gap-1.5">
        {INTENCOES[q.intencao] && <Selo tom="marca">{INTENCOES[q.intencao]}</Selo>}
        {temperatura && <Selo tom={temperatura.tom} ponto>{temperatura.texto}</Selo>}
        {URGENCIAS[q.urgencia] && <Selo>{URGENCIAS[q.urgencia]}</Selo>}
      </p>
      {q.interesse && <p className="text-sm"><span className="text-suave">Interesse: </span>{q.interesse}</p>}
      {q.proximoPasso && <p className="text-sm"><span className="text-suave">Próximo passo: </span>{q.proximoPasso}</p>}
    </div>
  );
}
