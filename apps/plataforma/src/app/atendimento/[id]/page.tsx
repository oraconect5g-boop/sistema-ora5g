import { randomUUID } from "node:crypto";

import { ArrowLeft, CircleCheck, Clock, History, Megaphone, MessagesSquare, Store, Tag, Target, UserRound } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";

import { MoldeReal } from "../../../componentes/MoldeReal";
import { Aviso, Botao, BotaoLink, Cartao, Selo, TituloPagina } from "../../../componentes/ui";
import { permite } from "../../../lib/acesso/molde";
import { ehUuid } from "../../../lib/acesso/regras";
import { FalhaDoServico, obterSessao } from "../../../lib/acesso/sessao";
import {
  CORES, ehCor, ERROS_DO_ATENDIMENTO, EVENTOS_DA_CONVERSA, FINALIDADES_DOS_MODELOS, haQuanto, SITUACOES_DA_MENSAGEM, TIPOS_DA_MENSAGEM,
} from "../../../lib/atendimento/regras";
import { ETAPAS, type Etapa } from "../../../lib/crm/regras";
import { agora } from "../../../lib/formato";
import { chaveDoCatalogo, type ValorDeParametro } from "../../../lib/parametros";
import { BuscaDeCliente } from "../../clientes/BuscaDeCliente";
import { SugestaoDaIa } from "../../ia/SugestaoDaIa";
import { atribuir, encerrar, enviarModelo, etiquetar, registrarOportunidade, responder, transferir, vincularCliente } from "../acoes";
import { CamposDoModelo, consentiu, type ModeloDaCaixa } from "../componentes";

export const metadata: Metadata = { title: "Conversa do WhatsApp" };
export const dynamic = "force-dynamic";

const campo = "mt-1 min-h-11 w-full rounded-botao border border-borda bg-white px-3 text-sm outline-none focus:border-acao focus:ring-2 focus:ring-acao/20";
const OK = {
  respondida: "Resposta na fila: o WhatsApp oficial manda em instantes.", modelo: "Modelo na fila: o WhatsApp oficial manda em instantes.",
  assumida: "A conversa agora é sua.", devolvida: "A conversa voltou para a fila da loja.", atribuida: "A conversa passou para outra pessoa.",
  transferida: "A conversa foi para a outra loja.", etiqueta: "Etiquetas atualizadas.", cliente: "Conversa ligada ao cadastro do cliente.",
  oportunidade: "Oportunidade registrada no funil.",
} as const;
const hora = (iso: string | null) => (iso ? new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", dateStyle: "short", timeStyle: "short" }).format(new Date(iso)).replace(",", "") : "—");

type Conversa = {
  id: string; numero: number; situacao: "aberta" | "encerrada"; modo: string; pede_humano: boolean; aguardando_desde: string | null; sla_minutos: number;
  atrasada: boolean; janela_aberta_ate: string | null; aberta_em: string; encerrada_em: string | null; origem: string; campanha: Record<string, string> | null;
  loja: { id: string; nome: string } | null; atendente: { id: string; nome: string } | null; eu: string; gerencia: boolean; rede: boolean;
  contato: { nome: string | null; telefone: string | null; so_identificador: boolean };
  cliente: { id: string; numero: number; nome: string; telefone: string | null; ativo: boolean; servico: boolean; pos_venda: boolean; numero_confere: boolean } | null;
  oportunidades: { id: string; numero: number; etapa: Etapa; interesse: string; loja: string | null; criado_em: string }[];
  mensagens: { id: number; direcao: "entrada" | "saida"; tipo: string; texto: string | null; situacao: string; erro: string | null; autor: string | null; ocorrido_em: string; modelo: string | null }[];
  eventos: { tipo: string; detalhe: string | null; de: string | null; para: string | null; quem: string | null; quando: string }[];
  anteriores: { id: string; numero: number; aberta_em: string; encerrada_em: string | null; loja: string | null; mensagens: number; pode_abrir: boolean }[];
  etiquetas: { id: string; nome: string; cor: string; posta: boolean }[];
  respostas: { atalho: string; texto: string }[];
  modelos: ModeloDaCaixa[];
  atendentes: { id: string; nome: string }[];
  lojas: { id: string; nome: string }[];
};

function Mensagem({ m }: { m: Conversa["mensagens"][number] }) {
  const saida = m.direcao === "saida";
  const rotulo = m.tipo === "texto" ? null : m.tipo === "modelo" ? `Modelo ${m.modelo ?? ""}`.trim() : TIPOS_DA_MENSAGEM[m.tipo] ?? "Mensagem";
  return (
    <li className={`flex ${saida ? "justify-end" : "justify-start"}`}>
      <div className={`max-w-[85%] rounded-2xl px-3 py-2 text-sm shadow-sm ${saida ? "rounded-br-sm bg-acao-clara" : "rounded-bl-sm border border-borda bg-white"}`}>
        {rotulo && <p className="mb-0.5 text-xs font-semibold text-suave">{rotulo}</p>}
        {m.texto && <p className="whitespace-pre-line break-words">{m.texto}</p>}
        <p className="mt-1 text-right text-[11px] text-suave">
          {saida && m.autor ? `${m.autor} · ` : ""}{hora(m.ocorrido_em)}{saida ? ` · ${SITUACOES_DA_MENSAGEM[m.situacao] ?? m.situacao}` : ""}
        </p>
        {saida && m.erro && <p className={`mt-0.5 text-xs ${m.situacao === "desconhecida" ? "text-amber-800" : "text-red-700"}`}>{m.erro}</p>}
      </div>
    </li>
  );
}

// A conversa do WhatsApp oficial (lote WHATS-b; ORA-WHATS-001 a 006): as mensagens, a resposta (só com a janela de 24
// horas aberta) e as respostas rápidas, o modelo aprovado, quem atende (assumir, devolver, passar, transferir de loja),
// as etiquetas, o cliente da rede, as oportunidades do funil e a história, cada mudança com quem fez e quando.
export default async function ConversaDoWhatsApp({ params, searchParams }: {
  params: Promise<{ id: string }>; searchParams: Promise<{ ok?: ValorDeParametro; erro?: ValorDeParametro }>;
}) {
  const { id } = await params;
  const parametros = await searchParams;
  const ok = chaveDoCatalogo(OK, parametros.ok);
  const erro = chaveDoCatalogo(ERROS_DO_ATENDIMENTO, parametros.erro);
  const sessao = await obterSessao({ exigirLoja: true });
  const voltarParaACaixa = <BotaoLink href="/atendimento" tamanho="sm" variante="secundario"><ArrowLeft aria-hidden className="size-4" /> Conversas</BotaoLink>;
  if (!ehUuid(id)) return <MoldeReal sessao={sessao}><TituloPagina titulo="Conversa do WhatsApp" /><Aviso tom="aviso">{ERROS_DO_ATENDIMENTO.nao_encontrada}</Aviso><div className="mt-4">{voltarParaACaixa}</div></MoldeReal>;
  const lida = await sessao.supabase.rpc("atendimento_conversa", { p_conversa: id });
  if (lida.error && ["42501", "P0002", "PGRST202"].includes(lida.error.code)) {
    const motivo = lida.error.code === "PGRST202" ? ERROS_DO_ATENDIMENTO.desligada : ERROS_DO_ATENDIMENTO.nao_encontrada;
    return (
      <MoldeReal sessao={sessao}>
        <TituloPagina titulo="Conversa do WhatsApp" />
        <Aviso tom="aviso">{motivo}</Aviso>
        <div className="mt-4">{voltarParaACaixa}</div>
      </MoldeReal>
    );
  }
  if (lida.error) throw new FalhaDoServico("atendimento_conversa");
  const c = lida.data as unknown as Conversa;
  const instante = agora().getTime();
  const aberta = c.situacao === "aberta";
  const minha = c.atendente?.id === c.eu;
  const podeAgir = aberta && c.loja !== null && (minha || !c.atendente || c.gerencia);
  const janelaAberta = c.janela_aberta_ate !== null;
  // A sugestão da IA (ORA-WHATS-007; ADR-031) parte da última mensagem de texto do cliente; o pedido aceita até 4.000 caracteres.
  const doCliente = c.mensagens.findLast((m) => m.direcao === "entrada" && m.texto)?.texto?.slice(0, 4_000) ?? "";
  // Só os modelos que o cliente autorizou, para o número do cadastro (o banco confere de novo e recusa o resto).
  const modelos = c.cliente?.numero_confere ? c.modelos.filter((m) => c.cliente !== null && consentiu(c.cliente, m)) : [];
  const nome = c.cliente?.nome ?? c.contato.nome ?? "Contato sem nome";
  const campanha = c.campanha ? [c.campanha.headline, c.campanha.utm_campaign, c.campanha.source_type].filter(Boolean).join(" · ") : "";
  const oculto = (nomeDoCampo: string, valor: string) => <input type="hidden" name={nomeDoCampo} value={valor} />;

  return (
    <MoldeReal sessao={sessao}>
      <TituloPagina sobretitulo={`Conversa nº ${c.numero} · ${c.loja?.nome ?? "sem loja"}`} titulo={nome}
        subtitulo={`${c.contato.telefone ?? (c.contato.so_identificador ? "Número escondido pelo cliente" : "Sem telefone")} · ${c.atendente ? `com ${minha ? "você" : c.atendente.nome}` : "sem dono"}`}
        acao={voltarParaACaixa} />
      {ok && <Aviso tom="sucesso" className="mt-4">{OK[ok]}</Aviso>}
      {erro && <Aviso tom="perigo" className="mt-4">{ERROS_DO_ATENDIMENTO[erro]}</Aviso>}
      <p className="mt-3 flex flex-wrap gap-1">
        {!aberta && <Selo tom="neutro">Encerrada {hora(c.encerrada_em)}</Selo>}
        {aberta && c.pede_humano && <Selo tom="aviso" ponto>Pediu uma pessoa</Selo>}
        {aberta && c.atrasada && <Selo tom="perigo" ponto>Fora do SLA: aguardando {haQuanto(c.aguardando_desde, instante).replace("há ", "")}</Selo>}
        {aberta && (janelaAberta ? <Selo tom="sucesso">Janela aberta até {hora(c.janela_aberta_ate)}</Selo> : <Selo tom="neutro">Janela de 24 horas fechada</Selo>)}
        {c.origem === "anuncio" && <Selo tom="info">Veio de anúncio{campanha ? `: ${campanha}` : ""}</Selo>}
        {c.etiquetas.filter((e) => e.posta).map((e) => <Selo key={e.id} tom={ehCor(e.cor) ? CORES[e.cor] : "neutro"}>{e.nome}</Selo>)}
      </p>

      <div className="mt-4 grid gap-4 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="min-w-0 space-y-4">
          <Cartao titulo="Mensagens" icone={MessagesSquare} subtitulo={c.mensagens.length >= 200 ? "As últimas 200" : undefined}>
            <ol className="space-y-2 rounded-xl bg-fundo p-2 sm:p-3" aria-label="Mensagens da conversa">
              {c.mensagens.map((m) => <Mensagem key={m.id} m={m} />)}
              {c.mensagens.length === 0 && <li className="py-6 text-center text-sm text-suave">Nenhuma mensagem guardada.</li>}
            </ol>

            {podeAgir && janelaAberta && permite(sessao, "ia.sugerir") && (
              <div className="mt-3"><SugestaoDaIa mensagem={doCliente} campoDaResposta="resposta-da-conversa" ancoraDePassar="quem-atende" /></div>
            )}
            {podeAgir && janelaAberta && (
              <form action={responder} className="mt-3 space-y-2">
                {oculto("conversa", c.id)}
                {oculto("chave", `form:${randomUUID()}`)}
                {c.respostas.length > 0 && (
                  <label className="block text-sm font-medium">Resposta rápida (usada quando o texto fica vazio)
                    <select name="rapida" defaultValue="" className={campo}>
                      <option value="">nenhuma</option>
                      {c.respostas.map((r) => <option key={r.atalho} value={r.texto}>/{r.atalho}: {r.texto.slice(0, 60)}</option>)}
                    </select>
                  </label>
                )}
                <label className="block text-sm font-medium">Sua resposta
                  <textarea id="resposta-da-conversa" name="texto" rows={3} maxLength={4096} className={`${campo} py-2`} placeholder="Escreva para o cliente" />
                </label>
                <Botao type="submit">Enviar</Botao>
              </form>
            )}
            {aberta && !janelaAberta && (
              <Aviso tom="info" className="mt-3">
                O cliente não escreve há mais de 24 horas: a Meta só aceita um modelo aprovado. {c.cliente ? "" : "Ligue a conversa ao cadastro do cliente para mandar um modelo (o consentimento é o do cadastro)."}
              </Aviso>
            )}
            {aberta && c.loja === null && <Aviso tom="aviso" className="mt-3">A conversa chegou sem loja: a gerência da rede escolhe a loja antes de responder.</Aviso>}
            {podeAgir && c.cliente && c.modelos.length > 0 && modelos.length === 0 && (
              <p className="mt-3 text-sm text-suave">Sem o consentimento do cliente para os modelos aprovados (ou o WhatsApp da conversa não é o do cadastro): registre na ficha do cliente.</p>
            )}
            {podeAgir && c.cliente && modelos.length > 0 && (
              <details className="mt-3 rounded-xl border border-borda bg-white px-3 py-2" open={!janelaAberta}>
                <summary className="flex min-h-10 cursor-pointer items-center gap-2 text-sm font-semibold text-acao"><Megaphone aria-hidden className="size-4" /> Mandar um modelo aprovado</summary>
                <div className="mt-2 space-y-3">
                  {modelos.map((m) => (
                    <form key={m.id} action={enviarModelo} className="space-y-2 rounded-lg border border-borda p-2">
                      {oculto("conversa", c.id)}
                      <p className="text-sm font-semibold">{FINALIDADES_DOS_MODELOS[m.finalidade] ?? m.finalidade}: {m.nome}</p>
                      <CamposDoModelo modelo={m} />
                      <Botao type="submit" variante="secundario">Enviar o modelo</Botao>
                    </form>
                  ))}
                </div>
              </details>
            )}
          </Cartao>

          <Cartao titulo="História da conversa" icone={History}>
            <ol className="space-y-1.5 text-sm">
              {c.eventos.map((e, i) => (
                <li key={`${e.quando}-${i}`} className="flex flex-wrap justify-between gap-x-3">
                  <span><span className="font-medium">{EVENTOS_DA_CONVERSA[e.tipo] ?? e.tipo}</span>
                    {e.para ? ` → ${e.para}` : ""}{e.detalhe ? ` · ${e.detalhe}` : ""}</span>
                  <span className="text-xs text-suave">{e.quem ?? "sistema"} · {hora(e.quando)}</span>
                </li>
              ))}
            </ol>
          </Cartao>
        </div>

        <div className="min-w-0 space-y-4">
          <Cartao titulo="Cliente" icone={UserRound}>
            {c.cliente ? (
              <div className="space-y-2 text-sm">
                <p><Link href={`/clientes/${c.cliente.id}`} className="font-semibold text-acao">nº {c.cliente.numero} · {c.cliente.nome}</Link></p>
                <p className="flex flex-wrap gap-1">
                  <Selo tom={c.cliente.servico ? "sucesso" : "neutro"}>{c.cliente.servico ? "Avisos autorizados" : "Avisos sem consentimento"}</Selo>
                  <Selo tom={c.cliente.pos_venda ? "sucesso" : "neutro"}>{c.cliente.pos_venda ? "Pós-venda autorizado" : "Pós-venda sem consentimento"}</Selo>
                </p>
                {!c.cliente.numero_confere && <p className="text-xs text-amber-800">O WhatsApp desta conversa não é o do cadastro: os modelos não saem para ele.</p>}
                <Link href={`/atendimento?cliente=${c.cliente.id}`} className="text-xs font-semibold text-acao">Todas as conversas deste cliente</Link>
              </div>
            ) : podeAgir ? (
              <form action={vincularCliente} className="space-y-2">
                {oculto("conversa", c.id)}
                <p className="text-sm text-suave">Ligue ao cadastro (CPF ou telefone completos) para ver a história e mandar modelos.</p>
                <BuscaDeCliente modo="escolher" />
                <Botao type="submit" variante="secundario">Ligar ao cliente</Botao>
              </form>
            ) : <p className="text-sm text-suave">Sem cadastro ligado.</p>}
          </Cartao>

          {aberta && (
            <Cartao titulo="Quem atende" icone={Store} id="quem-atende" className="scroll-mt-24">
              <div className="space-y-3 text-sm">
                {!c.atendente && c.loja && (
                  <form action={atribuir}>{oculto("conversa", c.id)}{oculto("atendente", "eu")}<Botao type="submit">Assumir a conversa</Botao></form>
                )}
                {c.atendente && (minha || c.gerencia) && (
                  <form action={atribuir}>{oculto("conversa", c.id)}{oculto("atendente", "fila")}<Botao type="submit" variante="secundario">Devolver à fila da loja</Botao></form>
                )}
                {c.gerencia && c.loja && c.atendentes.length > 0 && (
                  <form action={atribuir} className="space-y-2">
                    {oculto("conversa", c.id)}
                    <label className="block font-medium">Passar para<select name="atendente" required defaultValue="" className={campo}>
                      <option value="" disabled>escolha</option>
                      {c.atendentes.filter((a) => a.id !== c.atendente?.id).map((a) => <option key={a.id} value={a.id}>{a.nome}</option>)}
                    </select></label>
                    <label className="block font-medium">Motivo<input name="motivo" maxLength={200} placeholder="Cliente de outro vendedor" className={campo} /></label>
                    <Botao type="submit" variante="secundario">Passar</Botao>
                  </form>
                )}
                {c.gerencia && c.lojas.length > 1 && (
                  <form action={transferir} className="space-y-2">
                    {oculto("conversa", c.id)}
                    <label className="block font-medium">Transferir para a loja<select name="unidade" required defaultValue="" className={campo}>
                      <option value="" disabled>escolha</option>
                      {c.lojas.filter((l) => l.id !== c.loja?.id).map((l) => <option key={l.id} value={l.id}>{l.nome}</option>)}
                    </select></label>
                    <label className="block font-medium">Motivo<input name="motivo" required minLength={3} maxLength={200} placeholder="Cliente mora perto da outra loja" className={campo} /></label>
                    <Botao type="submit" variante="secundario">Transferir</Botao>
                  </form>
                )}
                {(minha || c.gerencia) && (
                  <form action={encerrar}>{oculto("conversa", c.id)}<Botao type="submit" variante="secundario"><CircleCheck aria-hidden className="size-4" /> Encerrar a conversa</Botao></form>
                )}
              </div>
            </Cartao>
          )}

          {c.etiquetas.length > 0 && (
            <Cartao titulo="Etiquetas" icone={Tag}>
              <div className="flex flex-wrap gap-2">
                {c.etiquetas.map((e) => (
                  <form key={e.id} action={etiquetar}>
                    {oculto("conversa", c.id)}{oculto("etiqueta", e.id)}{oculto("ligar", e.posta ? "nao" : "sim")}
                    <Botao type="submit" tamanho="sm" variante={e.posta ? "primario" : "secundario"} disabled={!podeAgir} aria-pressed={e.posta} className="rounded-full">
                      {e.posta ? "✓ " : ""}{e.nome}
                    </Botao>
                  </form>
                ))}
              </div>
            </Cartao>
          )}

          <Cartao titulo="Funil" icone={Target}>
            <ul className="space-y-1.5 text-sm">
              {c.oportunidades.map((o) => (
                <li key={o.id} className="flex flex-wrap items-center justify-between gap-2">
                  <Link href={`/crm/${o.id}`} className="font-semibold text-acao">nº {o.numero} · {o.interesse}</Link>
                  <Selo tom={ETAPAS[o.etapa]?.tom ?? "neutro"}>{ETAPAS[o.etapa]?.nome ?? o.etapa}</Selo>
                </li>
              ))}
              {c.oportunidades.length === 0 && <li className="text-suave">Nenhuma oportunidade deste cliente.</li>}
            </ul>
            {c.cliente && aberta && (
              <form action={registrarOportunidade} className="mt-3 space-y-2">
                {oculto("conversa", c.id)}{oculto("chave", `form:${randomUUID()}`)}
                <label className="block text-sm font-medium">Nova oportunidade (origem WhatsApp{campanha ? ", com a campanha do anúncio" : ""})
                  <input name="interesse" required minLength={3} maxLength={200} placeholder="Galaxy A15 e chip" className={campo} />
                </label>
                <Botao type="submit" variante="secundario">Registrar no funil</Botao>
              </form>
            )}
          </Cartao>

          {c.anteriores.length > 0 && (
            <Cartao titulo="Conversas anteriores" icone={Clock}>
              <ul className="space-y-1.5 text-sm">
                {c.anteriores.map((a) => (
                  <li key={a.id} className="flex flex-wrap justify-between gap-2">
                    {a.pode_abrir ? <Link href={`/atendimento/${a.id}`} className="font-semibold text-acao">nº {a.numero}</Link> : <span className="font-semibold">nº {a.numero}</span>}
                    <span className="text-xs text-suave">{a.loja ?? "sem loja"} · {hora(a.aberta_em)} · {a.mensagens} mensagens</span>
                  </li>
                ))}
              </ul>
            </Cartao>
          )}
        </div>
      </div>
    </MoldeReal>
  );
}
