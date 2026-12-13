// Painel de gestão (REPORT-001: diretoria; REPORT-002: gerente de loja).
// Servidor: lê os painéis do banco (lote G1). Cliente: exibe os gráficos e indicadores.
"use client";

import type { ComponentProps } from "react";
import { ArrowRight, BadgePercent, Receipt, ShoppingBag } from "lucide-react";
import Link from "next/link";

import { BarraSegmentada } from "../../componentes/graficos";
import { Aviso, BotaoLink, Cartao, FiltroSegmentado, Indicador, TituloPagina } from "../../componentes/ui";
import {
  EstadoDoPainel, Indicadores, indicadorDaMargem, indicadorDoRecebido, ItemDoResumo, LIGACAO, PainelDasLojas, PainelDeVendas,
} from "../../componentes/paineis-de-vendas";
import { indicadorDoConnect } from "../../componentes/paineis-do-connect";
import { PainelDaMetaDoMes } from "../../componentes/paineis-de-metas";
import { PERIODOS_FINANCEIROS, type PeriodoFinanceiro, type ResumoFinanceiro } from "../../lib/financeiro/painel";
import { enderecoDoInicio, textosDoPeriodo } from "../../lib/inicio/painel";
import { type MetasDasLojas } from "../../lib/metas/painel";
import { brl, brlCompacto, numero } from "../../lib/formato";

const ORDEM_MEIOS = ["pix_direto", "pix_picpay", "cartao_picpay", "dinheiro", "cartao_pagseguro", "link_pagamento"] as const;

function partesPorMeio(meios: ResumoFinanceiro["meios"]): { nome: string; valor: number; serie: number }[] {
  const principais: { nome: string; valor: number; serie: number }[] = ORDEM_MEIOS.map((meio, i) => ({ nome: meios.find((m) => m.meio === meio)?.nome ?? meio, valor: meios.find((m) => m.meio === meio)?.valor ?? 0, serie: i + 1 }));
  const outros = meios.filter((m) => !ORDEM_MEIOS.includes(m.meio as typeof ORDEM_MEIOS[number])).reduce((s, m) => s + m.valor, 0);
  if (outros > 0) principais.push({ nome: "Outros meios", valor: outros, serie: 6 });
  return principais;
}

type Props = {
  painel: { visao: string };
  visao: string;
  periodo: PeriodoFinanceiro;
  escopo: { unidade: string | null; nome: string };
  janelas: { atual: { inicio: Date; fim: Date }; anterior: { inicio: Date; fim: Date }; porHora: boolean };
  filtroDeLojas: { id: string; nome: string }[];
  cadastro: readonly { id: string; nome: string }[];
  vendas: any;
  anterior: any;
  financeiro: any;
  nomes: any;
  margem: any;
  metaDaGestao: { estado: string; dados: { lojas: { metas: Record<string, number> }[] } } | null;
  lojaDoEndereco: string | null;
  aqui: string;
  recorte: string;
  turno: { id: string; nome: string };
  usuario: string;
};

export function ConteudoGestao({
  painel, visao, periodo, escopo, janelas, filtroDeLojas, cadastro, vendas, anterior,
  financeiro, nomes, margem, metaDaGestao, lojaDoEndereco, aqui, recorte, turno, usuario,
}: Props) {
  if (painel.visao === "nenhuma") {
    return (
      <Cartao titulo="Painel de gestão">
        <Aviso tom="neutro" titulo="Sem permissão">Você não tem permissão para acompanhar vendas.</Aviso>
      </Cartao>
    );
  }

  const daRede = visao === "rede";
  const redeInteira = daRede && escopo.unidade === null;
  const nomeDaEscopo = escopo.nome;

  // Meta do dia: soma das metas das lojas visíveis
  const metaDaLoja = metaDaGestao && metaDaGestao.estado === "ok"
    ? metaDaGestao.dados.lojas.reduce((s: number, l: { metas: Record<string, number> }) => s + (l.metas.vendido_liquido ?? 0), 0)
    : 0;

  const vendidoHoje = vendas.estado === "ok" && vendas.dados.periodos.length > 0
    ? vendas.dados.periodos[0].vendido
    : 0;

  const mix = vendas.estado === "ok" ? vendas.dados.categorias.filter((c: any) => c.categoria && c.itens > 0) : [];

  // Indicadores-chave como ItemDoResumo (strings para o componente Indicadores)
  const indicadores: ItemDoResumo[] = (() => {
    const itens: ItemDoResumo[] = [];
    if (vendas.estado === "ok") {
      const v = vendas.dados.totais;
      const ant = anterior.estado === "ok" ? anterior.dados.totais : null;
      itens.push({
        rotulo: "Vendas", valor: numero(v.vendas), icone: ShoppingBag,
        variacao: ant ? { fracao: ant.vendas > 0 ? (v.vendas - ant.vendas) / ant.vendas : 0, referencia: "vs. período anterior" } : undefined,
        detalhe: "",
      });
      const ticket = v.vendas > 0 ? v.vendido / v.vendas : 0;
      const ticketAnt = ant && ant.vendas > 0 ? ant.vendido / ant.vendas : 0;
      itens.push({ rotulo: "Ticket médio", valor: brl(ticket), icone: Receipt, detalhe: "", variacao: ticketAnt ? { fracao: (ticket - ticketAnt) / ticketAnt, referencia: "vs. período anterior" } : undefined });
      itens.push({
        rotulo: "Descontos", valor: brl(v.descontos), icone: BadgePercent, detalhe: "",
        variacao: ant ? { fracao: ant.descontos > 0 ? (v.descontos - ant.descontos) / ant.descontos : 0, referencia: "vs. período anterior", bomQuandoSobe: false } : undefined,
      });
    }
    if (margem && (margem as any) !== "sem_permissao" && (margem as any).estado === "ok") {
      itens.push(indicadorDaMargem(margem));
    }
    if (financeiro) {
      itens.push(indicadorDoRecebido(financeiro as any));
    }
    if ((painel as any).producao && (painel as any).estado === "ok") {
      itens.push(indicadorDoConnect((painel as any).producao));
    }
    return itens;
  })();

  return (
    <>
      <TituloPagina
        sobretitulo={daRede ? `Rede inteira · ${recorte}` : nomeDaEscopo}
        titulo={daRede ? "Visão geral da rede" : `Gestão da loja`}
        subtitulo={daRede ? `Consolidado da rede · ${recorte}` : `Todos os vendedores de ${nomeDaEscopo} · ${recorte}`}
        acao={
          <>
            <BotaoLink href="/relatorios"><ArrowRight aria-hidden className="size-4" /> Relatórios</BotaoLink>
            {daRede && <BotaoLink href="/lojas"><ShoppingBag aria-hidden className="size-4" /> Lojas</BotaoLink>}
            {!daRede && <BotaoLink href="/metas">Metas</BotaoLink>}
          </>
        }
      />

      <Indicadores itens={indicadores} />

      {/* Meta do mês (G4c) */}
      {metaDaGestao && metaDaGestao.estado === "ok" && (
        <PainelDaMetaDoMes
          metas={metaDaGestao as any}
          rede={redeInteira}
          lojas={cadastro.length > 0 ? cadastro : [turno]}
          aqui={aqui}
          enderecoDasMetas={escopo.unidade && escopo.unidade !== turno.id ? `/metas?loja=${escopo.unidade}` : "/metas"}
        />
      )}

      <div className="mt-4 grid gap-4 xl:grid-cols-3">
        {/* Coluna esquerda: gráfico de vendas */}
        <Cartao titulo="Vendas no período" subtitulo={`${nomeDaEscopo} · ${recorte}`} className="xl:col-span-2">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="text-[13px] font-medium text-suave">Faturamento</p>
              <p className="numeros text-[28px] font-bold leading-tight">
                {vendas.estado === "ok" ? brlCompacto(vendas.dados.totais.vendido) : "—"}
              </p>
            </div>
            <FiltroSegmentado
              rotulo="Período"
              opcoes={["hoje", "7", "30"].map((op) => ({
                href: enderecoDoInicio(op as PeriodoFinanceiro, lojaDoEndereco),
                rotulo: PERIODOS_FINANCEIROS[op as PeriodoFinanceiro].rotulo,
                ativo: periodo === op,
              }))}
            />
          </div>
          {vendas.estado === "ok" ? (
            <PainelDeVendas
              vendas={vendas}
              anterior={anterior}
              janelas={janelas}
              textos={textosDoPeriodo(periodo)}
              aqui={aqui}
              doVendedor={false}
              acao={<Link href={enderecoDoInicio(periodo, lojaDoEndereco)} className={LIGACAO}>Relatórios</Link>}
            />
          ) : (
            <EstadoDoPainel estado={vendas.estado === "indisponivel" ? "indisponivel" : "falha"} fonte="vendas" tentarDeNovo={aqui} />
          )}
        </Cartao>

        {/* Coluna direita: meta do dia + recebimentos + caixa */}
        <div className="min-w-0 space-y-4">
          {/* Meta do dia */}
          <Cartao titulo="Meta do dia" subtitulo={metaDaLoja > 0 ? `${brlCompacto(vendidoHoje)} de ${brlCompacto(metaDaLoja)}` : "Sem meta cadastrada"}>
            <div className="flex items-center gap-4">
              <BarraSegmentada
                partes={[
                  { nome: "Realizado", valor: vendidoHoje, serie: 1 },
                  { nome: metaDaLoja - vendidoHoje > 0 ? "Falta" : "Atingido", valor: Math.max(0, metaDaLoja - vendidoHoje), serie: metaDaLoja - vendidoHoje > 0 ? 2 : 3 },
                ] as any}
                formatar={brlCompacto}
                rotulo="Meta"
              />
              <div>
                <p className="text-sm">
                  {metaDaLoja > 0 ? (
                    vendidoHoje >= metaDaLoja
                      ? <strong className="text-green-600">Meta batida</strong>
                      : <>Faltam <strong className="numeros">{brlCompacto(metaDaLoja - vendidoHoje)}</strong></>
                  ) : "Sem meta definida"}
                </p>
                {mix.length > 0 && (
                  <div className="mt-2 space-y-1">
                    {mix.slice(0, 4).map((c: any) => (
                      <div key={c.categoriaId ?? c.categoria} className="text-xs text-suave">
                        <span className="font-medium">{c.categoria?.replace(/ \(.*\)$/, "")}</span>{" "}
                        <span className="numeros">{brlCompacto(c.vendido)}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </Cartao>

          {/* Recebimentos por meio */}
          {financeiro && financeiro.estado === "ok" && (
            <Cartao titulo="Recebimentos" subtitulo={`${recorte.toLowerCase()} · financeiras à parte`}>
              <BarraSegmentada partes={partesPorMeio(financeiro.dados.meios) as any} formatar={brlCompacto} rotulo="Recebido" />
            </Cartao>
          )}

          {/* Caixa (só para gerente, não para diretoria) */}
          {!daRede && financeiro && financeiro.estado === "ok" && (
            <Cartao titulo="Caixa" subtitulo="Saldo da gaveta · por período">
              <p className={`numeros text-xl font-bold ${financeiro.dados.saldoDaGaveta >= 0 ? "" : "text-aviso"}`}>
                {brl(financeiro.dados.saldoDaGaveta)}
              </p>
              <p className="mt-1 text-xs text-suave">
                {financeiro.dados.caixas.abertosAgora > 0
                  ? `${financeiro.dados.caixas.abertosAgora} caixa(s) aberto(s) agora`
                  : "Nenhum caixa aberto"}
                {financeiro.dados.caixas.comDiferenca > 0 && <> · <span className="text-aviso">{financeiro.dados.caixas.comDiferenca} com diferença</span></>}
              </p>
            </Cartao>
          )}
        </div>
      </div>

      <div className="mt-4 grid gap-4 xl:grid-cols-3">
        {/* Performance das lojas (rede) ou equipe (gerente) */}
        {redeInteira ? (
          <Cartao titulo="Desempenho das lojas" subtitulo="Vendas por loja · período" className="xl:col-span-2" acao={<Link href="/lojas" className={LIGACAO}>Lojas <ArrowRight aria-hidden className="size-4" /></Link>}>
            {vendas.estado === "ok" ? (
              <PainelDasLojas
                vendas={vendas}
                cadastro={cadastro}
                turno={turno}
                aqui={aqui}
                doVendedor={false}
                enderecoDaLoja={(loja: any) => enderecoDoInicio(periodo, loja)}
                regioes={null}
              />
            ) : (
              <EstadoDoPainel estado={vendas.estado === "indisponivel" ? "indisponivel" : "falha"} fonte="vendas" tentarDeNovo={aqui} />
            )}
          </Cartao>
        ) : (
          <Cartao titulo="Equipe" subtitulo={`Vendido por vendedor de origem · ${nomeDaEscopo}`} className="xl:col-span-2" acao={<Link href="/metas" className={LIGACAO}>Metas</Link>}>
            {vendas.estado === "ok" ? (
              <PainelDasLojas
                vendas={vendas}
                cadastro={cadastro}
                turno={turno}
                aqui={aqui}
                doVendedor={false}
                enderecoDaLoja={(loja: any) => enderecoDoInicio(periodo, loja)}
                regioes={null}
              />
            ) : (
              <EstadoDoPainel estado={vendas.estado === "indisponivel" ? "indisponivel" : "falha"} fonte="vendas" tentarDeNovo={aqui} />
            )}
          </Cartao>
        )}

        {/* Aprovações pendentes */}
        <Cartao titulo="Aprovações" subtitulo="Descontos, notas e cancelamentos" acao={<Link href="/aprovacoes" className={LIGACAO}>Abrir fila</Link>}>
          <Aviso tom="neutro">Veja a fila de aprovações pendentes no link acima.</Aviso>
        </Cartao>
      </div>
    </>
  );
}
