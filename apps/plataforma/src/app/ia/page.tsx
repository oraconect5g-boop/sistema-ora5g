import { BookOpenText, DatabaseZap, Gauge, KeyRound, MessageSquareText, ShieldAlert, ShieldCheck, SlidersHorizontal } from "lucide-react";
import type { Metadata } from "next";

import { FUNCOES_DA_IA } from "@ora5g/dominio/integracoes/ia/funcoes";

import { AtualizarEnquantoEspera } from "../../componentes/AtualizarEnquantoEspera";
import { MoldeReal } from "../../componentes/MoldeReal";
import { prioridades } from "../../lib/ia/prioridades";
import { lerPendencias } from "../../lib/inicio/pendencias";
import { Aviso, BotaoLink, Cartao, Indicador, TituloPagina } from "../../componentes/ui";
import { permite } from "../../lib/acesso/molde";
import { FalhaDoServico, obterSessao } from "../../lib/acesso/sessao";
import { RespostaInesperada } from "../../lib/financeiro/painel";
import { dolares, dolaresDeCentavos, emAndamento, ERROS_DA_IA, FUNCAO_AUSENTE, lerPainelDaIa, OK_DA_IA, percentualUsado } from "../../lib/ia/regras";
import { momento } from "../../lib/integracoes/central";
import { chaveDoCatalogo, type ValorDeParametro } from "../../lib/parametros";
import { CartaoDaAvaliacao, CartaoDaBase, CartaoDasAnalises, CartaoDoOrcamento, CartaoDosAjustes } from "./componentes";
import { SugestaoDaIa } from "./SugestaoDaIa";

export const metadata: Metadata = { title: "Assistente de IA" };
export const dynamic = "force-dynamic";

// A IA pela API da Claude (04/12/2026; ADR-031): a sugestão no atendimento (ORA-AI-002, ORA-AI-003, ORA-WHATS-007), a base
// de conhecimento, o resumo verificável (ORA-AI-004), as recomendações com aprovação humana (ORA-PERF-010), o orçamento e
// a guarda (ORA-AI-006) e a avaliação com casos de ataque (ORA-AI-007). Cada pessoa vê só a parte da permissão dela
// (public.ia_painel decide no banco); a IA só sugere (ORA-AI-005). Desligada até a chave: sem o worker com a chave da
// Anthropic, o banco não aceita pedido ("aguardando chave").
export default async function AssistenteDeIa({ searchParams }: { searchParams: Promise<{ prioridades?: ValorDeParametro; ok?: ValorDeParametro; erro?: ValorDeParametro }> }) {
  const parametros = await searchParams;
  const sessao = await obterSessao({ exigirLoja: true });
  const algumaPermissao = permite(sessao, "ia.sugerir") || permite(sessao, "ia.base") || permite(sessao, "ia.analisar") || permite(sessao, "ia.gerir");
  const semPermissao = (
    <MoldeReal sessao={sessao} largura="max-w-6xl">
      <Cartao nivelDoTitulo={1} titulo="Sem permissão" icone={ShieldAlert}>
        <p className="text-sm text-suave">A IA é de quem atende (a sugestão) e da gerência e do Dono (a base, as análises e o orçamento). O banco também recusa, mesmo que alguém digite o endereço.</p>
      </Cartao>
    </MoldeReal>
  );
  if (!algumaPermissao) return semPermissao;

  const resposta = await sessao.supabase.rpc("ia_painel");
  if (resposta.error) {
    if (resposta.error.code === "42501") return semPermissao;
    if (FUNCAO_AUSENTE.has(resposta.error.code)) {
      return (
        <MoldeReal sessao={sessao} largura="max-w-6xl">
          <Cartao nivelDoTitulo={1} titulo="A IA ainda não está neste banco" icone={DatabaseZap}>
            <p className="text-sm text-suave">O banco desta instalação ainda não tem a IA (a migration não foi aplicada). Nada vai à IA.</p>
          </Cartao>
        </MoldeReal>
      );
    }
    throw new FalhaDoServico("ia");
  }
  let painel;
  try {
    painel = lerPainelDaIa(resposta.data);
  } catch (erro) {
    if (!(erro instanceof RespostaInesperada)) throw erro;
    throw new FalhaDoServico("ia");
  }

  const ok = chaveDoCatalogo(OK_DA_IA, parametros.ok);
  const erro = chaveDoCatalogo(ERROS_DA_IA, parametros.erro);
  const { pode, chave, funcoes, orcamento } = painel;
  const unidade = sessao.situacao.unidade_id;
  const fila = pode.analisar && parametros.prioridades === "1" && unidade
    ? await lerPendencias(sessao.supabase, {usuario: sessao.usuario.id, unidade, permissoes: sessao.molde.permissoes})
        .then(prioridades).catch((erro: unknown) => {
          if (!(erro instanceof FalhaDoServico)) throw erro;
          return null;
        })
    : undefined;
  const ligadas = FUNCOES_DA_IA.filter((f) => funcoes[f].ligada).length;
  const usado = orcamento ? percentualUsado(orcamento) : null;
  const escopo = permite(sessao, "venda.ver_todas") ? "Rede inteira" : (sessao.situacao.unidade_nome ?? "Loja do turno");
  const esperando = painel.pedidos.some((p) => emAndamento(p.situacao)) || (painel.avaliacao !== null && emAndamento(painel.avaliacao.situacao));

  return (
    <MoldeReal sessao={sessao} largura="max-w-6xl">
      <TituloPagina
        titulo="Assistente de IA"
        subtitulo="A IA sugere respostas, resume os números e propõe campanhas e metas. Ela só sugere: uma pessoa revisa, edita e decide, e nada é enviado, gravado ou aprovado sozinho."
      />
      {ok && <Aviso tom="sucesso" className="mb-4">{OK_DA_IA[ok]}</Aviso>}
      {erro && <Aviso tom="perigo" className="mb-4">{ERROS_DA_IA[erro]}</Aviso>}
      {!chave.ligada && (
        <Aviso tom="info" className="mb-4" titulo="Servidor da IA sem confirmação recente">
          O banco aguarda o sinal do servidor para aceitar novos pedidos. {pode.gerir ? "Confira o processamento e a configuração em Integrações antes de trocar a chave." : ""}
        </Aviso>
      )}

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Indicador
          rotulo="Situação" valor={chave.ligada ? "Servidor ativo" : "Sem sinal recente"} icone={KeyRound} tom={chave.ligada ? "bom" : "atencao"}
          detalhe={chave.vistoEm ? `servidor visto em ${momento(chave.vistoEm)}` : "o servidor da IA ainda não apareceu"}
        />
        <Indicador rotulo="Funções ligadas" valor={`${ligadas} de ${FUNCOES_DA_IA.length}`} icone={SlidersHorizontal} detalhe={ligadas === 0 ? "tudo desligado" : undefined} />
        <Indicador
          rotulo="Base de conhecimento" valor={painel.base ? `Versão ${painel.base.versao}` : "Sem base"} icone={BookOpenText}
          detalhe={painel.base ? `${painel.base.perguntas.length} perguntas` : "a IA responde só com a lista de produtos"}
        />
        {orcamento ? (
          <Indicador
            rotulo="Consumo do mês" valor={dolares(orcamento.consumoNano)} icone={Gauge} tom={usado === null ? "atencao" : usado >= 100 ? "ruim" : usado >= 80 ? "atencao" : "neutro"}
            detalhe={orcamento.orcamentoCentavos === null ? "sem orçamento: nada sai" : `de ${dolaresDeCentavos(orcamento.orcamentoCentavos)}${orcamento.reservadoNano ? " · reservado " + dolares(orcamento.reservadoNano) : ""}`}
          />
        ) : (
          <Indicador rotulo="Guarda dos textos" valor={`${painel.retencaoDias} dias`} icone={ShieldCheck} detalhe="depois, o texto é apagado" />
        )}
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        {pode.sugerir && (
          <Cartao id="sugestao" titulo="Sugestão no atendimento" icone={MessageSquareText} className="scroll-mt-24" subtitulo="Cole a mensagem do cliente: a IA sugere a resposta, a qualificação e os produtos com estoque desta loja.">
            <SugestaoDaIa />
          </Cartao>
        )}
        {orcamento && <CartaoDoOrcamento orcamento={orcamento} retencaoDias={painel.retencaoDias} />}
        {pode.gerir && <CartaoDosAjustes orcamentoCentavos={orcamento?.orcamentoCentavos ?? null} retencaoDias={painel.retencaoDias} funcoes={funcoes} />}
        {pode.base && <CartaoDaBase base={painel.base} versoes={painel.versoes} />}
        {pode.gerir && <CartaoDaAvaliacao avaliacao={painel.avaliacao} ligada={chave.ligada} />}
        {pode.analisar && unidade && (
          <Cartao titulo="Prioridades do turno" subtitulo="Regras locais sobre as pendências visíveis. Alertas primeiro, depois quantidade. Nenhum dado é enviado ao modelo.">
            {fila === undefined ? <BotaoLink href="/ia?prioridades=1">Consultar prioridades</BotaoLink>
              : fila === null ? <Aviso tom="aviso">Não foi possível consultar as pendências agora.</Aviso>
              : fila.length === 0 ? <p>Nenhuma recomendação para as pendências consultadas.</p>
              : <ol className="space-y-3">{fila.map(i => <li key={i.rotulo} className="text-sm">
                <BotaoLink href={i.href} variante="secundario">{i.rotulo} ({i.quantidade})</BotaoLink>
                <p className="mt-1">{i.detalhe} — {i.sugestao}</p>
              </li>)}</ol>}
          </Cartao>
        )}
        {pode.analisar && <CartaoDasAnalises escopo={escopo} funcoes={funcoes} pedidos={painel.pedidos} rascunhos={painel.rascunhos} />}
      </div>
      {esperando && <AtualizarEnquantoEspera aviso="Esperando a resposta da IA…" />}
    </MoldeReal>
  );
}
