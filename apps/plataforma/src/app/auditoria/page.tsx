import { ScrollText, ShieldAlert } from "lucide-react";
import type { Metadata } from "next";

import { BaixarPlanilha } from "../../componentes/BaixarPlanilha";
import { MoldeReal } from "../../componentes/MoldeReal";
import { Aviso, Cartao, EstadoVazio, FiltroSegmentado, Selo, TituloPagina } from "../../componentes/ui";
import { permite } from "../../lib/acesso/molde";
import { nomesDaEquipe } from "../../lib/acesso/nomes";
import { FalhaDoServico, obterSessao } from "../../lib/acesso/sessao";
import { ACESSOS_DA_AUDITORIA, ACAO_ENTRADA_OPERACIONAL, NOTA_DAS_ENTRADAS, ACAO_SELECAO_DA_LOJA, acessosDaAuditoria, acaoDeAlerta, nomeDaAcao, nomeDaOrigem, nomeDoAlvo, NOTA_DOS_ACESSOS, ORDEM_DOS_PERIODOS_DA_AUDITORIA, PERIODOS_DA_AUDITORIA } from "../../lib/auditoria/regras";
import { inicioDoPeriodo } from "../../lib/vendas/lista";
import { chaveDoCatalogo, textoDoParametro, type ValorDeParametro } from "../../lib/parametros";

export const metadata: Metadata = { title: "Auditoria" };
export const dynamic = "force-dynamic";

const LIMITE = 200;
const quando = (iso: string) => new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" }).format(new Date(iso));

// Auditoria real (revisão de 10/11/2026): o que aconteceu na loja do turno e na rede, quem fez e
// quando. Só leitura, pelo RLS (auditoria.ver). O registro é só de inserção no banco.
export default async function Auditoria({ searchParams }: { searchParams: Promise<{ periodo?: ValorDeParametro; alertas?: ValorDeParametro; acessos?: ValorDeParametro }> }) {
  const parametros = await searchParams;
  const periodo = chaveDoCatalogo(PERIODOS_DA_AUDITORIA, parametros.periodo) ?? "hoje";
  const acessos = acessosDaAuditoria(textoDoParametro(parametros.acessos));
  const soAlertas = !acessos && textoDoParametro(parametros.alertas) === "1";
  const sessao = await obterSessao({ exigirLoja: true });
  const { supabase, situacao } = sessao;
  const unidade = situacao.unidade_id as string;

  const pode = permite(sessao, "auditoria.ver");
  if (!pode) {
    return (
      <MoldeReal sessao={sessao}>
        <TituloPagina titulo="Auditoria" />
        <Aviso tom="aviso" titulo="Sem permissão">A auditoria é do dono, do gerente e do administrador. O banco também recusa, mesmo que alguém digite o endereço.</Aviso>
      </MoldeReal>
    );
  }
  // Eventos desta loja e os da rede (sem loja), do período; o RLS confere cada linha.
  const consulta = supabase.from("auditoria").select("id, ocorrido_em, usuario_id, unidade_id, acao, alvo_tipo, alvo_id, motivo, origem")
    .gte("ocorrido_em", inicioDoPeriodo(periodo));
  if (acessos) {
    consulta.eq("unidade_id", unidade).eq("acao", acessos === "entradas" ? ACAO_ENTRADA_OPERACIONAL : ACAO_SELECAO_DA_LOJA);
    // antes=NULL indica ausência de unidade anterior registrada; não garante unicidade na sessão.
    if (acessos === "primeiras") consulta.is("antes", null);
  } else consulta.or(`unidade_id.eq.${unidade},unidade_id.is.null`);
  const eventos = await consulta.order("id", { ascending: false }).limit(LIMITE);
  if (eventos.error) throw new FalhaDoServico("auditoria");
  const visiveis = soAlertas ? eventos.data.filter((e) => acaoDeAlerta(e.acao)) : eventos.data;
  const pessoaIds = [...new Set(visiveis.flatMap((e) => (e.usuario_id ? [e.usuario_id] : [])))];
  // Achado 18 (06/12): o gerente lê o nome da equipe da loja pela nomes_da_equipe (só id e nome).
  const pessoas = await nomesDaEquipe(supabase, pessoaIds);
  if (pessoas.error) throw new FalhaDoServico("auditoria_pessoas");
  const quem = (id: string | null) => (id ? pessoas.data.find((p) => p.id === id)?.nome ?? "Pessoa de fora da sua equipe" : "Sistema");
  const href = (mudanca: Record<string, string | undefined>, caminho = "/auditoria") => {
    const p = new URLSearchParams();
    const valores = { periodo: periodo === "hoje" ? undefined : periodo, alertas: soAlertas ? "1" : undefined, acessos: acessos ?? undefined, ...mudanca };
    for (const [k, v] of Object.entries(valores)) if (v) p.set(k, v);
    const texto = p.toString();
    return `${caminho}${texto ? `?${texto}` : ""}`;
  };

  return (
    <MoldeReal sessao={sessao} largura="max-w-5xl">
      <TituloPagina sobretitulo={situacao.unidade_nome} titulo="Auditoria" subtitulo={acessos === "entradas" ? "Entradas operacionais registradas nesta loja do turno." : acessos ? "Seleções registradas nesta loja do turno. O registro não pode ser apagado nem alterado." : "Quem fez o quê e quando, nesta loja e na rede. O registro não pode ser apagado nem alterado."} />
      {/* Um grupo por linha, como em Relatórios e no Financeiro: lado a lado, "30 dias" e "Tudo" acesos pareciam uma barra só. */}
      <div className="flex flex-col gap-3">
        <FiltroSegmentado rotulo="Período" opcoes={ORDEM_DOS_PERIODOS_DA_AUDITORIA.map((p) => ({ href: href({ periodo: p === "hoje" ? undefined : p }), rotulo: PERIODOS_DA_AUDITORIA[p].rotulo, ativo: p === periodo }))} />
        <FiltroSegmentado rotulo="O que mostrar" opcoes={[
          { href: href({ alertas: undefined, acessos: undefined }), rotulo: "Tudo", ativo: !soAlertas && !acessos },
          { href: href({ alertas: "1", acessos: undefined }), rotulo: "Só alertas", ativo: soAlertas },
          ...(["selecoes", "primeiras", "entradas"] as const).map((modo) => ({ href: href({ alertas: undefined, acessos: modo }), rotulo: ACESSOS_DA_AUDITORIA[modo], ativo: acessos === modo })),
        ]} />
        {acessos && <p className="text-sm text-suave">{acessos === "entradas" ? NOTA_DAS_ENTRADAS : NOTA_DOS_ACESSOS}</p>}
      </div>
      {/* FIN-009d: a planilha do mesmo período e do mesmo filtro, com todas as linhas (não só as 200 da tela). */}
      <Cartao corpo="p-0" titulo={`${visiveis.length} registro(s)`} icone={ScrollText} acao={<BaixarPlanilha endereco={href({}, "/auditoria/exportar")} rotulo="Planilha do período" />}>
        {visiveis.length === 0 ? (
          <div className="p-4 sm:p-5"><EstadoVazio titulo="Nada no período" icone={ScrollText}>Tente um período maior.</EstadoVazio></div>
        ) : (
          <ul className="divide-y divide-borda">
            {visiveis.map((e) => (
              <li key={e.id} className="grid gap-1 px-4 py-3 text-sm sm:px-5">
                <p className="flex flex-wrap items-center gap-2">
                  {acaoDeAlerta(e.acao) && <ShieldAlert aria-hidden className="size-4 text-perigo" />}
                  <span className="font-semibold">{nomeDaAcao(e.acao)}</span>
                  {e.unidade_id === null && <Selo tom="info">rede</Selo>}
                </p>
                <p className="text-xs text-suave">{quando(e.ocorrido_em)} · {quem(e.usuario_id)}{e.alvo_tipo ? ` · ${nomeDoAlvo(e.alvo_tipo)} ${e.alvo_id ? String(e.alvo_id).slice(0, 8) : ""}` : ""}{e.origem ? ` · ${nomeDaOrigem(e.origem)}` : ""}</p>
                {e.motivo && <p className="text-xs">Motivo: {e.motivo}</p>}
              </li>
            ))}
          </ul>
        )}
        {eventos.data.length === LIMITE && <p className="border-t border-borda px-5 py-3 text-xs text-suave">Mostrando os {LIMITE} registros mais recentes do período.</p>}
      </Cartao>
    </MoldeReal>
  );
}
