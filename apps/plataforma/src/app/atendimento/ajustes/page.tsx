import { ArrowLeft, BadgeCheck, MessageSquareQuote, Phone, ShieldCheck, Tag, Timer, TrendingUp } from "lucide-react";
import type { Metadata } from "next";

import { MoldeReal } from "../../../componentes/MoldeReal";
import { Aviso, Botao, BotaoLink, Cartao, Indicador, Progresso, Selo, TituloPagina } from "../../../componentes/ui";
import { FalhaDoServico, obterSessao } from "../../../lib/acesso/sessao";
import { CORES, ehCor, ERROS_DO_ATENDIMENTO, FINALIDADES_DOS_MODELOS } from "../../../lib/atendimento/regras";
import { chaveDoCatalogo, type ValorDeParametro } from "../../../lib/parametros";
import { ajustar, definirFinalidade, salvarEtiqueta, salvarResposta } from "../acoes";

export const metadata: Metadata = { title: "Ajustes do WhatsApp" };
export const dynamic = "force-dynamic";

const campo = "mt-1 min-h-11 w-full rounded-botao border border-borda bg-white px-3 text-sm outline-none focus:border-acao focus:ring-2 focus:ring-acao/20";
const OK = {
  ligado: "Número ligado à rede: as conversas começam a chegar.", desligado: "Número desligado: nada mais sai nem entra até ligar de novo.",
  ajustado: "Ajustes salvos.", modelo: "Finalidade do modelo salva.", etiqueta: "Etiqueta salva.", resposta: "Resposta rápida salva.",
} as const;
const hora = (iso: string | null) => (iso ? new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", dateStyle: "short", timeStyle: "short" }).format(new Date(iso)).replace(",", "") : "—");

type Ajustes = {
  rede: boolean; loja: { id: string; nome: string };
  ajustes: { sla_minutos: number; modelos_por_cliente_dia: number; modelos_por_atendente_hora: number; palavras_humano: string[]; unidade_padrao_id: string | null; retencao_dias: number | null };
  numero: { phone_number_id: string; numero_exibicao: string | null; ligado_em: string | null; modelos_sincronizados_em: string | null } | null;
  numeros_livres: { phone_number_id: string; numero_exibicao: string | null; registrado_em: string }[];
  modelos: { id: string; nome: string; idioma: string; categoria: string; situacao: string; finalidade: keyof typeof FINALIDADES_DOS_MODELOS | null; parametros: number;
    cabecalho: string; extras_com_variavel: boolean; corpo: string | null; sincronizado_em: string }[];
  etiquetas: { id: string; nome: string; cor: string; ativa: boolean; em_uso: number }[];
  respostas: { id: string; atalho: string; texto: string; ativa: boolean; rede: boolean }[];
  lojas: { id: string; nome: string }[];
  pos_venda: { enviados: number; responderam: number };
  avisos: { na_fila: number; recusados_7_dias: number };
};

// Os ajustes do WhatsApp oficial (lote WHATS-b): a gerência da loja vê e cuida das etiquetas e das respostas rápidas da
// loja; o Dono liga o número à rede (e desliga), escolhe a finalidade de cada modelo aprovado e muda o SLA, os limites,
// as palavras do repasse, a loja das conversas sem loja e a retenção. O pós-venda é medido (ORA-WHATS-008, sem o automático).
export default async function AjustesDoWhatsApp({ searchParams }: { searchParams: Promise<{ ok?: ValorDeParametro; erro?: ValorDeParametro }> }) {
  const parametros = await searchParams;
  const ok = chaveDoCatalogo(OK, parametros.ok);
  const erro = chaveDoCatalogo(ERROS_DO_ATENDIMENTO, parametros.erro);
  const sessao = await obterSessao({ exigirLoja: true });
  const voltar = <BotaoLink href="/atendimento" tamanho="sm" variante="secundario"><ArrowLeft aria-hidden className="size-4" /> Conversas</BotaoLink>;
  const lida = await sessao.supabase.rpc("atendimento_ajustes");
  if (lida.error?.code === "42501") return <MoldeReal sessao={sessao}><TituloPagina titulo="Ajustes do WhatsApp" /><Aviso tom="aviso">Os ajustes do WhatsApp são da gerência.</Aviso><div className="mt-4">{voltar}</div></MoldeReal>;
  if (lida.error?.code === "PGRST202") return <MoldeReal sessao={sessao}><TituloPagina titulo="Ajustes do WhatsApp" /><Aviso tom="aviso">{ERROS_DO_ATENDIMENTO.desligada}</Aviso><div className="mt-4">{voltar}</div></MoldeReal>;
  if (lida.error) throw new FalhaDoServico("atendimento_ajustes");
  const a = lida.data as unknown as Ajustes;
  const taxa = a.pos_venda.enviados ? Math.round((a.pos_venda.responderam / a.pos_venda.enviados) * 100) : 0;

  return (
    <MoldeReal sessao={sessao}>
      <TituloPagina sobretitulo={a.rede ? "A rede inteira" : a.loja.nome} titulo="Ajustes do WhatsApp" acao={voltar}
        subtitulo="Só modelos de utilidade aprovados na Meta saem, com o consentimento do cliente e um de cada vez: nada de disparo em massa." />
      {ok && <Aviso tom="sucesso" className="mt-4">{OK[ok]}</Aviso>}
      {erro && <Aviso tom="perigo" className="mt-4">{ERROS_DO_ATENDIMENTO[erro]}</Aviso>}

      <div className="mt-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Indicador rotulo="Número" valor={a.numero ? "ligado" : "desligado"} icone={Phone} tom={a.numero ? "bom" : "atencao"}
          detalhe={a.numero ? `${a.numero.numero_exibicao ?? a.numero.phone_number_id}, desde ${hora(a.numero.ligado_em)}` : "aguardando o Dono ligar"} />
        <Indicador rotulo="SLA da primeira resposta" valor={`${a.ajustes.sla_minutos} min`} icone={Timer} />
        <Indicador rotulo="Pós-venda respondido (30 dias)" valor={`${taxa}%`} icone={TrendingUp} detalhe={`${a.pos_venda.responderam} de ${a.pos_venda.enviados} modelos`} />
        <Indicador rotulo="Avisos na fila" valor={a.avisos.na_fila} icone={ShieldCheck} tom={a.avisos.recusados_7_dias ? "ruim" : "neutro"}
          detalhe={`${a.avisos.recusados_7_dias} recusados em 7 dias`} />
      </div>
      {a.pos_venda.enviados > 0 && <div className="mt-2"><Progresso valor={taxa} rotulo="Pós-venda respondido" tom="info" /></div>}

      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        {a.rede && (
          <Cartao titulo="O número da Meta" icone={Phone} subtitulo="O worker registra o número da chave; o Dono liga à rede. Desligar para tudo na hora.">
            {a.numero ? (
              <form action={ajustar} className="space-y-2 text-sm">
                <input type="hidden" name="acao" value="desligar" />
                <p>Ligado: <span className="font-semibold">{a.numero.numero_exibicao ?? a.numero.phone_number_id}</span> · modelos lidos em {hora(a.numero.modelos_sincronizados_em)}</p>
                <Botao type="submit" variante="secundario">Desligar o número</Botao>
              </form>
            ) : a.numeros_livres.length > 0 ? (
              <form action={ajustar} className="space-y-2 text-sm">
                <input type="hidden" name="acao" value="ligar" />
                <label className="block font-medium">Número registrado pelo worker<select name="numero" required className={campo}>
                  {a.numeros_livres.map((n) => <option key={n.phone_number_id} value={n.phone_number_id}>{n.numero_exibicao ?? n.phone_number_id} (desde {hora(n.registrado_em)})</option>)}
                </select></label>
                <Botao type="submit">Ligar à rede</Botao>
              </form>
            ) : <p className="text-sm text-suave">Nenhum número registrado: aguardando as chaves da Meta no servidor e a primeira rodada do worker.</p>}
          </Cartao>
        )}

        {a.rede && (
          <Cartao titulo="Regras da rede" icone={Timer}>
            <form action={ajustar} className="grid gap-3 text-sm sm:grid-cols-2">
              <input type="hidden" name="acao" value="regras" />
              <label className="block font-medium">SLA (minutos)<input name="sla_minutos" type="number" min={1} max={1440} defaultValue={a.ajustes.sla_minutos} className={campo} /></label>
              <label className="block font-medium">Modelos por cliente em 24 h<input name="modelos_por_cliente_dia" type="number" min={1} max={5} defaultValue={a.ajustes.modelos_por_cliente_dia} className={campo} /></label>
              <label className="block font-medium">Modelos por pessoa por hora<input name="modelos_por_atendente_hora" type="number" min={1} max={60} defaultValue={a.ajustes.modelos_por_atendente_hora} className={campo} /></label>
              <label className="block font-medium">Apagar as mensagens das encerradas<select name="retencao_dias" defaultValue={a.ajustes.retencao_dias === null ? "nunca" : String(a.ajustes.retencao_dias)} className={campo}>
                <option value="nunca">nunca (guardar tudo)</option>
                {[90, 180, 365, 730, 1825].map((d) => <option key={d} value={d}>depois de {d} dias</option>)}
                {a.ajustes.retencao_dias !== null && ![90, 180, 365, 730, 1825].includes(a.ajustes.retencao_dias) && <option value={a.ajustes.retencao_dias}>depois de {a.ajustes.retencao_dias} dias</option>}
              </select></label>
              <label className="block font-medium sm:col-span-2">Palavras que pedem uma pessoa (separe por vírgula)
                <input name="palavras_humano" defaultValue={a.ajustes.palavras_humano.join(", ")} className={campo} /></label>
              <label className="block font-medium sm:col-span-2">Loja das conversas que chegam sem loja<select name="unidade_padrao" defaultValue={a.ajustes.unidade_padrao_id ?? "nenhuma"} className={campo}>
                <option value="nenhuma">nenhuma (a gerência da rede escolhe)</option>
                {a.lojas.map((l) => <option key={l.id} value={l.id}>{l.nome}</option>)}
              </select></label>
              <div className="sm:col-span-2"><Botao type="submit">Salvar as regras</Botao></div>
            </form>
          </Cartao>
        )}

        <Cartao titulo="Modelos aprovados na Meta" icone={BadgeCheck} className="lg:col-span-2"
          subtitulo="A lista vem da Meta pelo worker. Só os de utilidade aprovados ganham finalidade; marketing e autenticação ficam de fora.">
          <ul className="divide-y divide-borda text-sm">
            {a.modelos.map((m) => (
              <li key={m.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <span className="min-w-0">
                  <span className="font-semibold">{m.nome}</span> <span className="text-xs text-suave">{m.idioma} · {m.parametros} campos · cabeçalho {m.cabecalho}</span>
                  <span className="mt-1 flex flex-wrap gap-1">
                    <Selo tom={m.categoria === "UTILITY" ? "info" : "neutro"}>{m.categoria === "UTILITY" ? "utilidade" : m.categoria.toLowerCase()}</Selo>
                    <Selo tom={m.situacao === "APPROVED" ? "sucesso" : "aviso"}>{m.situacao === "APPROVED" ? "aprovado" : m.situacao.toLowerCase()}</Selo>
                    {m.extras_com_variavel && <Selo tom="neutro">campo fora do corpo</Selo>}
                  </span>
                </span>
                {a.rede && m.categoria === "UTILITY" && m.situacao === "APPROVED" && !m.extras_com_variavel ? (
                  <form action={definirFinalidade} className="flex items-end gap-2">
                    <input type="hidden" name="modelo" value={m.id} />
                    <label className="text-xs font-medium">Finalidade<select name="finalidade" defaultValue={m.finalidade ?? ""} className={campo}>
                      <option value="">nenhuma</option>
                      {Object.entries(FINALIDADES_DOS_MODELOS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                    </select></label>
                    <Botao type="submit" tamanho="sm" variante="secundario">Salvar</Botao>
                  </form>
                ) : m.finalidade ? <Selo tom="marca">{FINALIDADES_DOS_MODELOS[m.finalidade]}</Selo> : null}
              </li>
            ))}
            {a.modelos.length === 0 && <li className="py-2 text-suave">Nenhum modelo lido da Meta ainda.</li>}
          </ul>
        </Cartao>

        <Cartao titulo="Etiquetas" icone={Tag} subtitulo="Da rede; a gerência cria e desativa.">
          <ul className="space-y-2 text-sm">
            {a.etiquetas.map((e) => (
              <li key={e.id}>
                <form action={salvarEtiqueta} className="flex flex-wrap items-end gap-2">
                  <input type="hidden" name="etiqueta" value={e.id} />
                  <input name="nome" defaultValue={e.nome} required minLength={2} maxLength={30} aria-label="Nome da etiqueta" className={`${campo} max-w-40`} />
                  <select name="cor" defaultValue={e.cor} aria-label="Cor" className={`${campo} max-w-28`}>{Object.keys(CORES).map((c) => <option key={c} value={c}>{c}</option>)}</select>
                  <select name="ativa" defaultValue={e.ativa ? "sim" : "nao"} aria-label="Situação" className={`${campo} max-w-28`}><option value="sim">ativa</option><option value="nao">desativada</option></select>
                  <Botao type="submit" tamanho="sm" variante="secundario">Salvar</Botao>
                  <Selo tom={ehCor(e.cor) ? CORES[e.cor] : "neutro"}>{e.em_uso} em uso</Selo>
                </form>
              </li>
            ))}
            <li>
              <form action={salvarEtiqueta} className="flex flex-wrap items-end gap-2">
                <input type="hidden" name="etiqueta" value="" />
                <input name="nome" required minLength={2} maxLength={30} placeholder="Nova etiqueta" aria-label="Nome da nova etiqueta" className={`${campo} max-w-40`} />
                <select name="cor" defaultValue="azul" aria-label="Cor da nova etiqueta" className={`${campo} max-w-28`}>{Object.keys(CORES).map((c) => <option key={c} value={c}>{c}</option>)}</select>
                <Botao type="submit" tamanho="sm">Criar</Botao>
              </form>
            </li>
          </ul>
        </Cartao>

        <Cartao titulo="Respostas rápidas" icone={MessageSquareQuote} subtitulo={a.rede ? "As da rede valem em todas as lojas; as da loja, só nela." : "As da loja; as da rede são do Dono."}>
          <ul className="space-y-3 text-sm">
            {a.respostas.map((r) => (
              <li key={r.id}>
                <form action={salvarResposta} className="space-y-1">
                  <input type="hidden" name="resposta" value={r.id} />
                  <input type="hidden" name="rede" value={r.rede ? "sim" : "nao"} />
                  <div className="flex flex-wrap items-center gap-2">
                    <input name="atalho" defaultValue={r.atalho} required pattern="[a-z0-9_\-]{2,20}" aria-label="Atalho" className={`${campo} max-w-36`} />
                    <Selo tom={r.rede ? "marca" : "neutro"}>{r.rede ? "rede" : "loja"}</Selo>
                    <select name="ativa" defaultValue={r.ativa ? "sim" : "nao"} aria-label="Situação" className={`${campo} max-w-32`}><option value="sim">ativa</option><option value="nao">desativada</option></select>
                  </div>
                  <textarea name="texto" defaultValue={r.texto} required minLength={2} maxLength={1000} rows={2} aria-label="Texto da resposta" className={`${campo} py-2`} />
                  <Botao type="submit" tamanho="sm" variante="secundario">Salvar</Botao>
                </form>
              </li>
            ))}
            <li>
              <form action={salvarResposta} className="space-y-1">
                <input type="hidden" name="resposta" value="" />
                <div className="flex flex-wrap items-center gap-2">
                  <input name="atalho" required pattern="[a-z0-9_\-]{2,20}" placeholder="horario" aria-label="Atalho da nova resposta" className={`${campo} max-w-36`} />
                  {a.rede && <label className="flex items-center gap-1 text-xs"><input type="checkbox" name="rede" value="sim" /> para a rede inteira</label>}
                </div>
                <textarea name="texto" required minLength={2} maxLength={1000} rows={2} placeholder="Abrimos de segunda a sábado, das 9h às 19h." aria-label="Texto da nova resposta" className={`${campo} py-2`} />
                <Botao type="submit" tamanho="sm">Criar</Botao>
              </form>
            </li>
          </ul>
        </Cartao>
      </div>
    </MoldeReal>
  );
}
