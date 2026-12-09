import { ArrowLeft, PlugZap, Radio, Store, Tag } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";

import { MoldeReal } from "../../../../componentes/MoldeReal";
import { Aviso, Botao, Cartao, EstadoVazio, Selo, TituloPagina, type Tom } from "../../../../componentes/ui";
import { FalhaDoServico, obterSessao } from "../../../../lib/acesso/sessao";
import { brl, numero } from "../../../../lib/formato";
import {
  ERROS_DAS_CONTAS, lerDoAmbiente, lerPainelDasContas, OK_DAS_CONTAS, PainelInesperado, situacaoDosCanais, type AnuncioNoPainel, type PainelDasContas,
} from "../../../../lib/marketplaces/pela-api";
import { chaveDoCatalogo, type ValorDeParametro } from "../../../../lib/parametros";
import { encerrarAnuncio, salvarAnuncio } from "./acoes";

export const metadata: Metadata = { title: "Contas dos marketplaces" };
export const dynamic = "force-dynamic";

const campo = "mt-1 min-h-11 w-full rounded-botao border border-borda bg-white px-3 text-sm outline-none focus:border-acao focus:ring-2 focus:ring-acao/20";
const quando = (iso: string) => new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", dateStyle: "short", timeStyle: "short" }).format(new Date(iso)).replace(",", "");
const NOMES = { mercado_livre: "Mercado Livre", shopee: "Shopee", tiktok_shop: "TikTok Shop" } as const;
const SITUACOES: Record<AnuncioNoPainel["situacao"], [string, Tom]> = {
  a_sincronizar: ["a enviar ao canal", "info"], sincronizado: ["no canal", "sucesso"], a_encerrar: ["zerando no canal", "aviso"],
  encerrado: ["encerrado", "neutro"], erro: ["o canal recusou", "perigo"], conferir: ["conferir no painel do canal", "aviso"],
};
const motivo = (m: string | null) => (m ? m.replace(/_/g, " ") : null);

/** O botão Conectar: POST para a rota da conexão, que manda a pessoa ao canal. */
function Conectar({ caminho, texto }: { caminho: string; texto: string }) {
  return (
    <form action={`/api/marketplaces/${caminho}/conectar`} method="post">
      <Botao type="submit" tamanho="sm" variante="secundario"><PlugZap className="size-4" aria-hidden />{texto}</Botao>
    </form>
  );
}

// As contas dos marketplaces pela API (lote MKTPL-b: ORA-MKTPL-001, 002, 005 e 007; ADR-028). Cada canal diz se está
// ligado ou o que falta (só os nomes das variáveis); o dono conecta a conta de vendedor (OAuth: o servidor troca o código
// pelos tokens, guardados só cifrados) e liga cada anúncio do canal a um produto de uma loja: as unidades ficam reservadas
// antes de o servidor mandar a quantidade ao canal. Os pedidos lidos pela API entram no relatório dos Marketplaces.
export default async function ContasDosMarketplaces({ searchParams }: { searchParams: Promise<Record<"ok" | "erro", ValorDeParametro>> }) {
  const parametros = await searchParams;
  const sessao = await obterSessao({ exigirLoja: true });
  if (!sessao.molde.permissoes.has("resultado.ver")) {
    return (
      <MoldeReal sessao={sessao}>
        <TituloPagina titulo="Contas dos marketplaces" />
        <Aviso tom="aviso">{ERROS_DAS_CONTAS.permissao}</Aviso>
      </MoldeReal>
    );
  }
  const [lido, lojas] = await Promise.all([
    sessao.supabase.rpc("marketplace_contas_painel"),
    sessao.supabase.from("unidades").select("id, nome, tipo").in("tipo", ["loja_fisica", "online"]).order("nome"),
  ]);
  if (lido.error) throw new FalhaDoServico("marketplace_contas_painel");
  if (lojas.error) throw new FalhaDoServico("unidades");
  let painel: PainelDasContas;
  try {
    painel = lerPainelDasContas(lido.data);
  } catch (e) {
    if (e instanceof PainelInesperado) throw new FalhaDoServico("marketplace_contas_painel");
    throw e;
  }
  const canais = situacaoDosCanais(lerDoAmbiente);
  const erro = chaveDoCatalogo(ERROS_DAS_CONTAS, parametros.erro);
  const ok = chaveDoCatalogo(OK_DAS_CONTAS, parametros.ok);
  const conectadas = painel.contas.filter((c) => c.situacao === "conectada");
  const ativos = painel.anuncios.filter((a) => a.situacao !== "encerrado");

  return (
    <MoldeReal sessao={sessao} largura="max-w-6xl">
      <Link href="/relatorios/marketplaces" className="inline-flex min-h-11 items-center gap-1 text-sm font-semibold text-acao"><ArrowLeft className="size-4" aria-hidden />Marketplaces</Link>
      <TituloPagina titulo="Contas dos marketplaces" subtitulo="A conexão pela API: as contas de vendedor, os anúncios ligados aos produtos (as unidades ficam reservadas antes de ir ao canal) e o que o servidor já leu de cada canal." />
      {ok && <Aviso tom="sucesso" className="mt-4">{OK_DAS_CONTAS[ok]}</Aviso>}
      {erro && <Aviso tom="perigo" className="mt-4">{ERROS_DAS_CONTAS[erro]}</Aviso>}

      <Cartao className="mt-4" titulo="Canais" subtitulo="Cada canal liga sozinho quando as variáveis dele estão no servidor e o contrato da API foi conferido na documentação oficial." icone={Radio}>
        <ul className="divide-y divide-borda text-sm">
          {canais.map((c) => (
            <li key={c.canal} className="flex flex-wrap items-center justify-between gap-2 py-3">
              <span className="min-w-0">
                <span className="font-semibold">{c.nome}</span>
                <span className="block text-xs text-suave">
                  {c.faltam.length > 0 ? `Aguardando chave: falta ${c.faltam.join(", ")}.` : c.contrato ? `Aguardando ${c.contrato}.` : "Ligado: o servidor lê os pedidos e manda os anúncios."}
                  {" "}<a href={c.documentacao} className="font-semibold text-acao" target="_blank" rel="noreferrer">Documentação oficial</a>
                </span>
              </span>
              {c.faltam.length === 0 && !c.contrato ? <Conectar caminho={c.caminho} texto="Conectar conta" />
                : <Selo tom="aviso">{c.faltam.length > 0 ? "aguardando chave" : "aguardando contrato"}</Selo>}
            </li>
          ))}
        </ul>
      </Cartao>

      <Cartao className="mt-4" titulo="Contas conectadas" icone={Store}>
        {painel.contas.length === 0 ? <EstadoVazio titulo="Nenhuma conta conectada" icone={Store}>Conecte a conta de vendedor pelo botão do canal, acima.</EstadoVazio> : (
          <ul className="divide-y divide-borda text-sm">
            {painel.contas.map((c) => (
              <li key={c.id} className="flex flex-wrap items-center justify-between gap-2 py-3">
                <span className="min-w-0">
                  <span className="font-semibold">{`${NOMES[c.canal]} · ${c.nome ?? `conta ${c.contaExterna}`}`}</span>
                  <span className="block text-xs text-suave">
                    {`Conta ${c.contaExterna} · conectada em ${quando(c.conectadaEm)}`}{c.consultadoAte ? ` · pedidos lidos até ${quando(c.consultadoAte)}` : ""}
                    {c.motivo ? ` · último problema: ${motivo(c.motivo)}` : ""}
                  </span>
                </span>
                {c.situacao === "conectada" ? <Selo tom="sucesso">conectada</Selo> : (
                  <span className="flex items-center gap-2"><Selo tom="perigo">conectar de novo</Selo>
                    {canais.some((x) => x.canal === c.canal && x.faltam.length === 0 && !x.contrato) && <Conectar caminho={canais.find((x) => x.canal === c.canal)?.caminho ?? ""} texto="Conectar de novo" />}
                  </span>
                )}
              </li>
            ))}
          </ul>
        )}
        {painel.avisos.some((a) => a.pendentes + a.falhas > 0) && (
          <p className="mt-2 text-xs text-suave">{painel.avisos.map((a) => `${NOMES[a.canal]}: ${numero(a.pendentes)} aviso(s) na fila${a.falhas > 0 ? `, ${numero(a.falhas)} com falha` : ""}`).join(" · ")}</p>
        )}
      </Cartao>

      <Cartao className="mt-4" titulo="Anúncios ligados" subtitulo="A quantidade no canal nunca passa das unidades reservadas no anúncio. Encerrar zera no canal antes de devolver as unidades à loja." icone={Tag}>
        {ativos.length === 0 ? <EstadoVazio titulo="Nenhum anúncio ligado" icone={Tag}>Ligue um anúncio do canal a um produto, abaixo.</EstadoVazio> : (
          <ul className="divide-y divide-borda text-sm">
            {ativos.map((a) => (
              <li key={a.id} className="flex flex-wrap items-center justify-between gap-2 py-3">
                <span className="min-w-0">
                  <span className="font-semibold">{`${a.produto} (${a.sku})`}</span>
                  <span className="block text-xs text-suave">
                    {`${NOMES[a.canal]} ${a.idExterno}${a.variacaoExterna ? ` · variação ${a.variacaoExterna}` : ""} · ${a.loja} · ${brl(a.precoCentavos)}`}
                  </span>
                  <span className="block text-xs text-suave">
                    {`${numero(a.noAnuncio)} reservada(s) no anúncio · ${numero(a.emPedidos)} em pedido(s) · no canal: ${a.quantidadePublicada === null ? "ainda não enviado" : numero(a.quantidadePublicada)}`}
                    {a.motivo ? ` · ${motivo(a.motivo)}` : ""}
                  </span>
                </span>
                <span className="flex items-center gap-2">
                  <Selo tom={SITUACOES[a.situacao][1]}>{SITUACOES[a.situacao][0]}</Selo>
                  {a.situacao !== "a_encerrar" && (
                    <form action={encerrarAnuncio}>
                      <input type="hidden" name="anuncio" value={a.id} />
                      <Botao type="submit" tamanho="sm" variante="secundario" enquanto="Encerrando…">Encerrar</Botao>
                    </form>
                  )}
                </span>
              </li>
            ))}
          </ul>
        )}
      </Cartao>

      {conectadas.length > 0 && (
        <Cartao className="mt-4" titulo="Ligar um anúncio" subtitulo="O anúncio é criado no painel do canal; aqui ele é ligado ao produto e à loja pelo código dele no canal (no Mercado Livre, MLB…)." icone={Tag}>
          <form action={salvarAnuncio} className="grid gap-3 sm:grid-cols-2">
            <label className="text-xs font-medium">Conta
              <select name="conta" required className={campo} defaultValue={conectadas[0]?.id}>
                {conectadas.map((c) => <option key={c.id} value={c.id}>{`${NOMES[c.canal]} · ${c.nome ?? c.contaExterna}`}</option>)}
              </select>
            </label>
            <label className="text-xs font-medium">Loja que vende
              <select name="unidade" required className={campo} defaultValue="">
                <option value="" disabled>Escolha a loja</option>
                {(lojas.data ?? []).map((l) => <option key={l.id} value={l.id}>{l.nome}</option>)}
              </select>
            </label>
            <label className="text-xs font-medium">SKU do produto<input name="sku" required maxLength={80} className={campo} /></label>
            <label className="text-xs font-medium">Código do anúncio no canal<input name="id_externo" required maxLength={80} pattern="[A-Za-z0-9_-]+" className={campo} /></label>
            <label className="text-xs font-medium">Variação no canal (se houver)<input name="variacao_externa" maxLength={80} pattern="[A-Za-z0-9_-]+" className={campo} /></label>
            <label className="text-xs font-medium">Preço no canal (R$)<input name="preco" required inputMode="decimal" className={campo} /></label>
            <label className="text-xs font-medium">Quantidade no anúncio<input name="quantidade" required type="number" min={0} max={500} className={campo} /></label>
            <div className="flex items-end"><Botao type="submit" enquanto="Reservando…">Salvar e reservar</Botao></div>
          </form>
        </Cartao>
      )}

      {painel.eventos.length > 0 && (
        <Cartao className="mt-4" titulo="Últimos eventos dos pedidos" subtitulo="Cada evento de cada pedido acontece uma vez só (o canal pode avisar mais de uma vez)." icone={Radio}>
          <ul className="divide-y divide-borda text-xs">
            {painel.eventos.map((e) => (
              <li key={`${e.canal}-${e.pedido}-${e.evento}`} className="flex flex-wrap justify-between gap-2 py-2">
                <span>{`${NOMES[e.canal]} · pedido ${e.pedido} · ${e.evento.replace(/_/g, " ")}`}</span><span className="text-suave">{quando(e.aplicadoEm)}</span>
              </li>
            ))}
          </ul>
        </Cartao>
      )}
    </MoldeReal>
  );
}
