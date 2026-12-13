// Painel de gestão (REPORT-001: diretoria; REPORT-002: gerente de loja). Lê os painéis do banco no servidor
// (lote G1: vendas_painel, financeiro_painel, metas_painel) e entrega para o componente cliente exibir.
import { obterSessao } from "../../lib/acesso/sessao";
import type { LojaDoFiltro } from "../../lib/financeiro/escopo";
import { PERIODOS_FINANCEIROS, periodoFinanceiro } from "../../lib/financeiro/painel";
import { lerPaineisDoInicio, type PaineisComDados } from "../../lib/inicio/consulta";
import { escopoDoInicio, enderecoDoInicio, lojasDoFiltro, type Visao } from "../../lib/inicio/painel";
import { lerRegioesDoPainel } from "../../lib/lojas/regioes";
import { textoDoParametro, type ValorDeParametro } from "../../lib/parametros";
import { ConteudoGestao } from "./ConteudoGestao";

type Parametros = { periodo?: ValorDeParametro; loja?: ValorDeParametro };

export const metadata = { title: "Gestão" };
export const dynamic = "force-dynamic";

export default async function Gestao({ searchParams }: { searchParams: Promise<Parametros> }) {
  const parametros = await searchParams;
  const sessao = await obterSessao({ exigirLoja: true });
  const { supabase, usuario, situacao } = sessao;
  const turno: LojaDoFiltro = { id: situacao.unidade_id as string, nome: situacao.unidade_nome ?? "Loja do turno" };
  const { permissoes } = sessao.molde;
  const visao: Visao = permissoes.has("venda.ver_todas") ? "rede" : permissoes.has("venda.ver_unidade") ? "loja" : permissoes.has("venda.ver_propria") ? "vendedor" : "nenhuma";
  if (visao === "nenhuma") {
    return <main><ConteudoGestaoSemPermissao /></main>;
  }
  const periodo = periodoFinanceiro(textoDoParametro(parametros.periodo));
  const lojaDaGestao = visao === "rede" ? textoDoParametro(parametros.loja) ?? undefined : undefined;
  const lojaDoEndereco = visao === "rede" ? lojaDaGestao ?? null : situacao.unidade_id as string | null;

  const [regioes, paineis] = await Promise.all([
    lerRegioesDoPainel(supabase),
    lerPaineisDoInicio(supabase, {
      visao, periodo, loja: lojaDaGestao, turno,
      usuario: usuario.id,
      ranking: visao === "rede",
      custo: visao === "rede",
      metas: { gestao: true, propria: false },
      agora: new Date(),
    }),
  ]);

  if (paineis.visao === "nenhuma") {
    return <main><ConteudoGestaoSemPermissao /></main>;
  }

  const p = paineis as PaineisComDados;
  const regioesLojas = typeof regioes === "object" && regioes !== null ? regioes.regioes : [];
  const escopo = escopoDoInicio(lojaDaGestao, regioesLojas, turno, visao === "rede");
  const filtroDeLojas = lojasDoFiltro(regioesLojas, turno);
  const recorte = PERIODOS_FINANCEIROS[periodo].rotulo;

  return (
    <ConteudoGestao
      painel={paineis}
      visao={p.visao}
      periodo={p.periodo}
      escopo={p.escopo}
      janelas={p.janelas}
      filtroDeLojas={filtroDeLojas}
      cadastro={regioesLojas}
      vendas={p.vendas as any}
      anterior={p.anterior as any}
      financeiro={p.financeiro}
      nomes={p.nomes}
      margem={p.margem}
      metaDaGestao={p.metaDaGestao as any}
      lojaDoEndereco={lojaDoEndereco}
      aqui={`/gestao${lojaDaGestao ? `?loja=${lojaDaGestao}` : ""}`}
      recorte={recorte}
      turno={turno}
      usuario={usuario.id}
    />
  );
}

function ConteudoGestaoSemPermissao() {
  return (
    <>
      <h1 className="text-2xl font-bold">Painel de gestão</h1>
      <p className="text-suave">Você não tem permissão para acessar o painel de gestão.</p>
    </>
  );
}
