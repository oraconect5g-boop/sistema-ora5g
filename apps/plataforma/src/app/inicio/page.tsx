import type { Metadata } from "next";
import Link from "next/link";

import { AberturaSinal } from "../../componentes/AberturaSinal";
import { Icone } from "../../componentes/Icone";
import { MoldeReal } from "../../componentes/MoldeReal";
import { Aviso, Cartao, TituloPagina } from "../../componentes/ui";
import { montarMenu, PAGINAS_REAIS } from "../../lib/acesso/menu";
import { horaDoFimDoTurno } from "../../lib/acesso/regras";
import { FalhaDoServico, obterSessao } from "../../lib/acesso/sessao";
import type { LojaDoFiltro } from "../../lib/financeiro/escopo";
import { periodoFinanceiro } from "../../lib/financeiro/painel";
import { lerPaineisDoInicio } from "../../lib/inicio/consulta";
import { ICONES_DAS_PENDENCIAS } from "../../lib/inicio/icones-das-pendencias";
import { visaoDoInicio } from "../../lib/inicio/painel";
import { lerAlertaDoEstoque } from "../../lib/inicio/alerta-do-estoque";
import { lerPendencias, type Pendencia } from "../../lib/inicio/pendencias";
import { lerRegioesDoPainel } from "../../lib/lojas/regioes";
import { textoDoParametro, type ValorDeParametro } from "../../lib/parametros";
import { EntradaOperacional } from "./EntradaOperacional";
import { lerEntrada } from "../../lib/equipe/entrada";
import { ConteudoInicio } from "./ConteudoInicio";

export const metadata: Metadata = { title: "Início" };
export const dynamic = "force-dynamic";

type Parametros = { periodo?: ValorDeParametro; loja?: ValorDeParametro; entrada?: ValorDeParametro };

// Início real: o que espera a pessoa nesta loja (revisão de 10/11/2026), os painéis de vendas do
// período (lote G1) e os atalhos do mesmo menu das outras telas. Cada contagem só é feita para quem
// tem a permissão; o RLS confere de novo. Os painéis seguem a visão de quem pede: a rede para quem
// tem venda.ver_todas, a loja do turno para quem tem venda.ver_unidade e só as próprias vendas para
// quem tem venda.ver_propria. Os números são somados no banco (vendas_painel e financeiro_painel);
// nada aqui vem da demonstração.
// T5a (15/12/2026): quem gere (a visão da rede ou da loja) tem o painel da gestão no lugar da grade "O que espera
// você". As pendências seguem no sino do topo (a mesma leitura, lib/inicio/pendencias.ts) e o estoque abaixo do
// mínimo vai para o painel da gestão, na mesma leitura do estoque dos aparelhos. O vendedor e o técnico continuam com
// a grade.
export default async function Inicio({ searchParams }: { searchParams: Promise<Parametros> }) {
  const parametros = await searchParams;
  const sessao = await obterSessao({ exigirLoja: true });
  const { supabase, usuario, situacao } = sessao;
  const unidade = situacao.unidade_id as string;
  const turno: LojaDoFiltro = { id: unidade, nome: situacao.unidade_nome ?? "Loja do turno" };
  // As permissões (as do menu e as três só do Início: ranking, próprias vendas e custo) e o nome já vieram com a
  // sessão (public.molde_da_sessao): a tela não pergunta de novo ao banco.
  const { permissoes, nome } = sessao.molde;
  const inicio = { ranking: permissoes.has("ranking.ver"), propria: permissoes.has("venda.ver_propria"), custo: permissoes.has("custo.ver") };
  const gestao = permissoes.has("venda.ver_unidade");
  const visao = visaoDoInicio({ verTodas: permissoes.has("venda.ver_todas"), verUnidade: gestao, verPropria: inicio.propria });
  const daGestao = visao === "rede" || visao === "loja";
  // O que espera a pessoa (lib/inicio/pendencias.ts: a mesma leitura do sino do topo, G6) e os painéis, em paralelo.
  // A falha das pendências vira um aviso no lugar dos cartões (ROB-a, 21/11): antes derrubava a tela inteira, e a página de
  // erro não tinha o menu, então quem entrava num momento de banco lento ficava preso nela. Zero inventado continua
  // proibido: sem a leitura, nenhum cartão aparece, só o aviso. Os painéis voltam cada um com o próprio estado.
  // ORG-009: as regiões só servem a quem vê a rede (a soma por região na rede inteira).
  // REPORT-001b: o estoque abaixo do mínimo, só aqui (o sino não lê o painel do estoque).
  const vendedor = sessao.molde.vinculos.some(v => v.papel === "vendedor" && v.escopo === "unidade" && v.unidade_id === unidade);
  const [pendenciasLidas, paineis, regioes, alertaDoEstoque, entrada] = await Promise.all([
    daGestao ? Promise.resolve<Pendencia[]>([]) : lerPendencias(supabase, { usuario: usuario.id, unidade, permissoes }).catch((erro: unknown) => {
      if (!(erro instanceof FalhaDoServico)) throw erro;
      console.error("inicio: falha ao ler as pendências", { etapa: erro.etapa });
      return null;
    }),
    lerPaineisDoInicio(supabase, { visao, periodo: periodoFinanceiro(textoDoParametro(parametros.periodo)), loja: textoDoParametro(parametros.loja), turno, usuario: usuario.id, ranking: inicio.ranking, custo: inicio.custo,
      metas: { gestao: permissoes.has("metas.gerir") || permissoes.has("metas.ver_unidade"), propria: permissoes.has("metas.ver_propria") },
      conciliar: permissoes.has("pagamento.conciliar"), estoque: permissoes.has("estoque.consultar") }),
    visao === "rede" ? lerRegioesDoPainel(supabase) : Promise.resolve(null),
    daGestao ? Promise.resolve(null) : lerAlertaDoEstoque(supabase, { rede: false, unidade, permissoes }),
    vendedor ? supabase.rpc("entrada_operacional_atual", { p_unidade_esperada: unidade }).then(r => r.error ? null : lerEntrada(r.data)) : Promise.resolve(null),
  ]);
  const pendencias = pendenciasLidas === null ? []
    : alertaDoEstoque?.estado === "ok" && alertaDoEstoque.pendencia ? [...pendenciasLidas, alertaDoEstoque.pendencia] : pendenciasLidas;
  const fim = horaDoFimDoTurno(situacao.turno_termina_em);
  const atalhos = montarMenu(permissoes).visiveis.filter((p) => p !== "inicio");

  return (
    <MoldeReal sessao={sessao} largura="max-w-6xl">
      <AberturaSinal />
      <TituloPagina sobretitulo={situacao.unidade_nome} titulo={`Olá, ${nome ?? "bem-vindo"}`} subtitulo={fim ? `Sessão válida até ${fim}. Para trabalhar em outra loja, toque no nome da loja no topo.` : undefined} />
      {vendedor && <EntradaOperacional unidade={unidade} entrada={entrada} recusada={textoDoParametro(parametros.entrada) === "recusada"} />}
      {pendencias.length > 0 && (
        <section aria-label="O que espera você" className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
          {pendencias.map((p) => {
            const IconeDaPendencia = ICONES_DAS_PENDENCIAS[p.icone];
            return (
              // Os cartões e os atalhos carregam a tela no toque, sem pré-carga (VEL-h): só a barra de baixo pré-carrega.
              <Link key={p.rotulo} href={p.href} prefetch={false} className={`rounded-cartao border bg-superficie p-4 shadow-cartao hover:border-borda-forte ${p.quantidade > 0 ? "border-aviso/40" : "border-borda"}`}>
                <span className="flex items-start justify-between gap-2">
                  <span className="text-[13px] font-medium text-suave">{p.rotulo}</span>
                  <IconeDaPendencia aria-hidden className="size-4 shrink-0 text-acao" />
                </span>
                <span className="numeros mt-1 block text-[26px] font-bold leading-tight">{p.quantidade}</span>
                <span className="block text-xs text-suave">{p.detalhe}</span>
              </Link>
            );
          })}
        </section>
      )}
      {pendenciasLidas === null && (
        <Aviso tom="aviso">Não deu para ler agora o que espera você nesta loja (aprovações, notas, caixas, transferências). Os painéis abaixo continuam; <Link href="/inicio" className="font-semibold underline">tente de novo</Link> daqui a pouco.</Aviso>
      )}
      {alertaDoEstoque?.estado === "falha" && <Aviso tom="aviso">Não deu para ler o estoque abaixo do mínimo agora; o painel do estoque mostra quando o banco responder.</Aviso>}
      <ConteudoInicio paineis={paineis} usuario={usuario.id} turno={turno} conferenteDeCaixa={permissoes.has("caixa.conferir")} regioes={regioes} />
      <Cartao titulo="Atalhos">
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">
          {atalhos.map((p) => (
            <Link key={p} href={PAGINAS_REAIS[p].caminho} prefetch={false} className="flex min-h-12 items-center gap-3 rounded-xl border border-borda px-3 text-sm font-medium hover:bg-slate-50">
              <Icone nome={PAGINAS_REAIS[p].icone} className="size-5 text-acao" /> {PAGINAS_REAIS[p].titulo}
            </Link>
          ))}
        </div>
      </Cartao>
      <Aviso tom="info">Telas reais, com os dados gravados no sistema. A demonstração continua separada, em /demo, só com dados fictícios.</Aviso>
    </MoldeReal>
  );
}
