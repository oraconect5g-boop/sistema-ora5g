import { AlarmClock, FileCheck2, FileText, Scale } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";

import { chaveEmGrupos, MODELOS_DE_NOTA, SITUACOES_DA_NOTA, tempoNaFila, type SituacaoDaNota } from "@ora5g/dominio/fiscal";

import { MoldeReal } from "../../componentes/MoldeReal";
import { Aviso, Botao, BotaoLink, Cartao, Selo, TituloPagina } from "../../componentes/ui";
import { permite } from "../../lib/acesso/molde";
import { FalhaDoServico, obterSessao } from "../../lib/acesso/sessao";
import { centavosDoBanco } from "../../lib/dinheiro";
import { brl } from "../../lib/formato";
import { ERROS_DAS_NOTAS, haQuanto } from "../../lib/notas/regras";
import { chaveDoCatalogo, type ValorDeParametro } from "../../lib/parametros";
import { cancelarPedidoDeNota, decidirNota, definirPrazo, marcarContingencia, marcarFalha, registrarEmissao, reprocessar } from "./acoes";

export const metadata: Metadata = { title: "Notas fiscais" };
export const dynamic = "force-dynamic";

const campo = "mt-1 min-h-11 w-full rounded-botao border border-borda bg-white px-3 text-sm outline-none focus:border-acao focus:ring-2 focus:ring-acao/20";
const OK = {
  aprovada: "Nota aprovada. Emita no portal e registre a chave de acesso aqui.",
  correcao: "Correção pedida a quem fez a venda.",
  emitida: "Emissão registrada com a chave de acesso.",
  cancelada: "Pedido de nota cancelado.",
  prazo: "Prazo da fila registrado (com a fonte na auditoria).",
  falha_marcada: "Pedido marcado como falha de emissão.",
  contingencia_marcada: "Pedido marcado como contingência.",
  reprocessada: "Nota reprocessada com sucesso.",
} as const;
const ehSituacao = (s: string): s is SituacaoDaNota => Object.hasOwn(SITUACOES_DA_NOTA, s);

// Fila de notas da loja do turno (ADR-006) para quem aprova (dono e gerente). Sem emissor contratado
// (A4), a emissão é feita no portal de sempre e registrada aqui pela chave de acesso.
export default async function Notas({ searchParams }: { searchParams: Promise<{ erro?: ValorDeParametro; ok?: ValorDeParametro }> }) {
  const parametros = await searchParams;
  const erro = chaveDoCatalogo(ERROS_DAS_NOTAS, parametros.erro);
  const ok = chaveDoCatalogo(OK, parametros.ok);
  const sessao = await obterSessao({ exigirLoja: true });
  const { supabase, situacao, usuario } = sessao;
  const unidade = situacao.unidade_id as string;
  const aprova = permite(sessao, "nota.aprovar");
  const gereLojas = permite(sessao, "unidades.gerir");
  const [politica, abertos, emitidos] = await Promise.all([
    supabase.from("fiscal_politicas").select("alerta_minutos, fonte").maybeSingle(),
    supabase.from("notas_pedidos").select("id, numero, venda_id, tipo, situacao, venda_concluida_em, destinatario_nome, destinatario_mascarado, observacao, organizacao_id, complemento_atomico, falha_em, falha_motivo, contingencia_em, contingencia_motivo")
      .eq("unidade_id", unidade).in("situacao", ["aguardando_aprovacao", "correcao_solicitada", "aprovada", "falha", "contingencia"]).order("venda_concluida_em").limit(50),
    supabase.from("notas_pedidos").select("id, numero, venda_id, chave_acesso, modelo, serie, numero_documento, emitida_em")
      .eq("unidade_id", unidade).eq("situacao", "emitida").order("emitida_em", { ascending: false }).limit(20),
  ]);
  if (politica.error || abertos.error || emitidos.error) throw new FalhaDoServico("notas");
  if (!aprova) {
    return (
      <MoldeReal sessao={sessao}>
        <TituloPagina titulo="Notas fiscais" />
        <Aviso tom="aviso">A fila de notas é do dono e do gerente da loja.</Aviso>
      </MoldeReal>
    );
  }
  const agora = new Date();
  const organizacoesB2 = [...new Set(abertos.data
    .filter((p) => p.complemento_atomico)
    .map((p) => p.organizacao_id))];
  const [vendas, vinculosDono] = await Promise.all([
    abertos.data.length
      ? supabase.from("vendas").select("id, numero, total_centavos").in("id", abertos.data.map((p) => p.venda_id))
      : { data: [], error: null },
    organizacoesB2.length
      ? supabase.from("vinculos").select("organizacao_id").eq("usuario_id", usuario.id).eq("papel", "dono")
        .in("organizacao_id", organizacoesB2).lte("inicio", agora.toISOString()).or(`fim.is.null,fim.gt.${agora.toISOString()}`)
      : { data: [], error: null },
  ]);
  if (vendas.error) throw new FalhaDoServico("notas_vendas");
  if (vinculosDono.error) throw new FalhaDoServico("notas_vinculos");
  const orgsDoDono = new Set(vinculosDono.data.map((v) => v.organizacao_id));
  const alerta = politica.data?.alerta_minutos ?? null;
  const fila = abertos.data.map((p) => ({ ...p, ...tempoNaFila(p.venda_concluida_em, agora, alerta), venda: vendas.data.find((v) => v.id === p.venda_id) }));
  const atrasadas = fila.filter((p) => p.atrasada).length;

  return (
    <MoldeReal sessao={sessao}>
      <TituloPagina sobretitulo={situacao.unidade_nome} titulo="Notas fiscais"
        acao={<BotaoLink href="/notas/conciliacao" variante="secundario"><Scale aria-hidden className="size-4" /> Conciliação</BotaoLink>} />
      {erro && <Aviso tom="perigo">{ERROS_DAS_NOTAS[erro]}</Aviso>}
      {ok && <Aviso tom="sucesso">{OK[ok]}</Aviso>}
      <Aviso tom="info">O sistema ainda não emite nota (emissor fiscal a contratar com o contador). Emita no portal de sempre e registre a chave de acesso aqui: a aprovação nunca segura a emissão.</Aviso>
      {alerta === null
        ? <p className="text-sm text-suave"><AlarmClock aria-hidden className="mr-1 inline size-4" />Sem prazo de alerta registrado: a fila mostra só há quanto tempo cada venda foi feita (o prazo legal vem do contador).</p>
        : <p className="text-sm"><AlarmClock aria-hidden className="mr-1 inline size-4" />Alerta depois de {alerta} min da venda · fonte: {politica.data?.fonte}</p>}
      {atrasadas > 0 && <Aviso tom="perigo" titulo={`${atrasadas} nota(s) passaram do prazo de alerta`}>Emita primeiro as mais antigas.</Aviso>}

      <Cartao titulo="Fila" subtitulo={`${fila.length} pedido(s), da venda mais antiga para a mais nova`} icone={FileText}>
        {fila.length === 0 ? <p className="text-sm text-suave">Nenhuma nota pendente nesta loja.</p> : (
          <ul className="divide-y divide-borda">
            {fila.map((p) => (
              <li key={p.id} className="space-y-2 py-3 text-sm">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <Link href={`/vendas/${p.venda_id}`} className="font-semibold text-acao">{p.tipo === "devolucao" ? "Nota de devolução · venda" : "Venda"} nº {p.venda?.numero ?? "—"}{p.tipo === "devolucao" ? "" : ` · ${brl(centavosDoBanco(p.venda?.total_centavos ?? 0))}`}</Link>
                  <span className="flex items-center gap-2">
                    <Selo tom={p.atrasada ? "perigo" : "neutro"}>{haQuanto(p.minutos)}</Selo>
                    <Selo tom={p.situacao === "aprovada" ? "sucesso" : p.situacao === "correcao_solicitada" ? "aviso" : "info"} ponto>{ehSituacao(p.situacao) ? SITUACOES_DA_NOTA[p.situacao] : p.situacao}</Selo>
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-suave">
                  {(p.destinatario_nome || p.destinatario_mascarado) && (
                    <p>Na nota: {[p.destinatario_nome, p.destinatario_mascarado].filter(Boolean).join(" · ")}</p>
                  )}
                  {/* Conferir a venda também sem destinatário. A abertura deliberada, não a pré-carga, fica na auditoria. */}
                  <Link href={`/notas/${p.id}/emitir`} prefetch={false} className="font-semibold text-acao">Dados para emitir</Link>
                </div>
                {p.observacao && <p className="text-xs text-suave">Observação: {p.observacao}</p>}
                {p.situacao === "aguardando_aprovacao" && (
                  <form action={decidirNota} className="flex flex-wrap items-end gap-2">
                    <input type="hidden" name="pedido" value={p.id} />
                    {!p.complemento_atomico || orgsDoDono.has(p.organizacao_id)
                      ? <Botao type="submit" name="decisao" value="aprovar" tamanho="sm">Aprovar</Botao>
                      : <p className="text-xs text-suave">Aprovação reservada ao Dono.</p>}
                    <label className="text-xs font-medium">O que corrigir<input name="observacao" className={campo} /></label>
                    <Botao type="submit" name="decisao" value="corrigir" tamanho="sm" variante="secundario">Pedir correção</Botao>
                  </form>
                )}
                {(!p.complemento_atomico || orgsDoDono.has(p.organizacao_id)) && (
                  <>
                    <form action={registrarEmissao} className="grid gap-2 sm:grid-cols-3">
                      <input type="hidden" name="pedido" value={p.id} />
                      <label className="text-xs font-medium sm:col-span-2">Chave de acesso (44 dígitos)<input name="chave_acesso" required inputMode="numeric" autoComplete="off" className={campo} /></label>
                      <div className="self-end"><Botao type="submit" tamanho="sm" variante="secundario"><FileCheck2 aria-hidden className="size-4" /> Registrar emissão</Botao></div>
                    </form>
                    {/* FISC-006: marcar falha ou contingência para notas aprovadas */}
                    {p.situacao === "aprovada" && (
                      <div className="flex flex-wrap gap-2 border-t border-borda pt-2 mt-2">
                        <details className="text-xs">
                          <summary className="cursor-pointer font-medium text-perigo">Marcar falha de emissão</summary>
                          <form action={marcarFalha} className="mt-1 flex flex-wrap items-end gap-2">
                            <input type="hidden" name="pedido" value={p.id} />
                            <label className="text-xs font-medium">Motivo (5–300 letras)<input name="motivo" required minLength={5} maxLength={300} className={campo} /></label>
                            <Botao type="submit" tamanho="sm" variante="perigo">Marcar falha</Botao>
                          </form>
                        </details>
                        <details className="text-xs">
                          <summary className="cursor-pointer font-medium text-aviso">Marcar contingência</summary>
                          <form action={marcarContingencia} className="mt-1 flex flex-wrap items-end gap-2">
                            <input type="hidden" name="pedido" value={p.id} />
                            <label className="text-xs font-medium">Motivo (5–300 letras)<input name="motivo" required minLength={5} maxLength={300} className={campo} /></label>
                            <Botao type="submit" tamanho="sm" variante="secundario">Contingência</Botao>
                          </form>
                        </details>
                      </div>
                    )}
                    {/* FISC-006: reprocessar nota em falha ou contingência */}
                    {(p.situacao === "falha" || p.situacao === "contingencia") && (
                      <form action={reprocessar} className="grid gap-2 sm:grid-cols-3 border-t border-borda pt-2 mt-2">
                        <input type="hidden" name="pedido" value={p.id} />
                        <div className="text-xs">
                          {p.falha_motivo && <p className="text-perigo"><strong>Falha:</strong> {p.falha_motivo}</p>}
                          {p.contingencia_motivo && <p className="text-aviso"><strong>Contingência:</strong> {p.contingencia_motivo}</p>}
                        </div>
                        <label className="text-xs font-medium sm:col-span-2">Chave de acesso (44 dígitos)<input name="chave_acesso" required inputMode="numeric" autoComplete="off" className={campo} /></label>
                        <label className="text-xs font-medium sm:col-span-2">Observação (opcional)<input name="observacao" className={campo} /></label>
                        <div className="self-end"><Botao type="submit" tamanho="sm" variante="secundario"><FileCheck2 aria-hidden className="size-4" /> Reprocessar</Botao></div>
                      </form>
                    )}
                  </>
                )}
                <details className="text-xs"><summary className="cursor-pointer text-suave">Cancelar pedido</summary>
                  <form action={cancelarPedidoDeNota} className="mt-1 flex flex-wrap items-end gap-2">
                    <input type="hidden" name="pedido" value={p.id} />
                    <label className="font-medium">Motivo<input name="motivo" required minLength={3} className={campo} /></label>
                    <Botao type="submit" tamanho="sm" variante="fantasma">Cancelar</Botao>
                  </form>
                </details>
              </li>
            ))}
          </ul>
        )}
      </Cartao>

      <Cartao titulo="Emitidas" subtitulo="As 20 mais recentes desta loja" icone={FileCheck2}>
        {emitidos.data.length === 0 ? <p className="text-sm text-suave">Nenhuma emissão registrada.</p> : (
          <ul className="divide-y divide-borda text-sm">
            {emitidos.data.map((n) => (
              <li key={n.id} className="py-2">
                <Link href={`/vendas/${n.venda_id}`} className="font-semibold text-acao">{MODELOS_DE_NOTA[n.modelo ?? ""] ?? `Modelo ${n.modelo}`} nº {n.numero_documento} · série {n.serie}</Link>
                <p className="numeros break-all text-xs text-suave">{chaveEmGrupos(n.chave_acesso ?? "")}</p>
              </li>
            ))}
          </ul>
        )}
      </Cartao>

      {gereLojas && (
        <Cartao titulo="Prazo de alerta da fila" subtitulo="Use o prazo que o contador orientar; a fonte fica na auditoria" icone={AlarmClock}>
          <form action={definirPrazo} className="grid gap-2 sm:grid-cols-3">
            <label className="text-sm font-medium">Minutos desde a venda (vazio = sem alerta)<input name="alerta_minutos" inputMode="numeric" defaultValue={alerta ?? ""} className={campo} /></label>
            <label className="text-sm font-medium sm:col-span-2">Fonte (ex.: e-mail do contador de 10/11)<input name="fonte" required minLength={10} className={campo} /></label>
            <div><Botao type="submit" variante="secundario">Registrar prazo</Botao></div>
          </form>
        </Cartao>
      )}
    </MoldeReal>
  );
}
