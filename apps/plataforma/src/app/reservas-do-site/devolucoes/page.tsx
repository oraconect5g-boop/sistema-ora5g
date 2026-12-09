import type { Metadata } from "next";

import { MoldeReal } from "../../../componentes/MoldeReal";
import { Aviso, BotaoLink, TituloPagina } from "../../../componentes/ui";
import { permite } from "../../../lib/acesso/molde";
import { FalhaDoServico, obterSessao } from "../../../lib/acesso/sessao";
import { ERROS_DA_DEVOLUCAO_DO_SITE, lerDevolucoesDoSite } from "../../../lib/loja/devolucoes-do-site";
import { chaveDoCatalogo, type ValorDeParametro } from "../../../lib/parametros";
import { FilaDeDevolucoes } from "./FilaDeDevolucoes";

export const metadata: Metadata = { title: "Devoluções do site" };
export const dynamic = "force-dynamic";

const OK = {
  conferida: "Unidade conferida. Confira as outras unidades desta devolução.",
  recebida: "Todas as unidades conferidas: o gerente já pode aprovar o reembolso. Nada voltou ao estoque ainda.",
  ja_conferida: "Nada mudou: esta unidade já estava conferida.",
  recusada: "Devolução recusada, com o motivo (o cliente o vê no pedido). Nada voltou ao estoque.",
  ja_recusada: "Nada mudou: esta devolução já estava recusada.",
  aprovada: "Reembolso aprovado: as unidades voltaram ao estoque, a venda ganhou a devolução e o estorno foi pedido ao provedor do pagamento.",
  aprovada_pedido: "Reembolso aprovado: o pedido foi cancelado (as unidades voltaram ao estoque) e o estorno foi pedido ao provedor do pagamento.",
  reembolsada: "Reembolso aprovado: o pagamento já estava estornado, e a devolução fechou.",
  ja_aprovada: "Nada mudou: o reembolso desta devolução já estava aprovado.",
  estorno_de_novo: "Estorno pedido de novo: o servidor envia em instantes.",
  estorno_ja_pedido: "Nada mudou: o estorno já estava pedido.",
} as const;

// ORA-ONLINE-005 (ADR-032): as desistências dos pedidos pagos pelo site (o direito de arrependimento) na loja do turno,
// para quem vende nela. A equipe confere cada unidade trazida; o gerente recusa (com o motivo) ou aprova o reembolso; o
// Dono pede o estorno de novo. Banco sem a migration (PGRST202): o aviso de que ainda não está disponível.
export default async function DevolucoesDoSite({ searchParams }: { searchParams: Promise<{ ok?: ValorDeParametro; erro?: ValorDeParametro }> }) {
  const parametros = await searchParams;
  const ok = chaveDoCatalogo(OK, parametros.ok);
  const erro = chaveDoCatalogo(ERROS_DA_DEVOLUCAO_DO_SITE, parametros.erro);
  const sessao = await obterSessao({ exigirLoja: true });
  if (!permite(sessao, "venda.registrar")) {
    return (
      <MoldeReal sessao={sessao}>
        <TituloPagina titulo="Devoluções do site" />
        <Aviso tom="aviso">Só quem vende nesta loja vê as devoluções do site.</Aviso>
      </MoldeReal>
    );
  }
  const titulo = (
    <TituloPagina titulo="Devoluções do site"
      subtitulo="O cliente que pagou pelo site pode desistir em até 7 dias da retirada, sem dar motivo (art. 49 do Código de Defesa do Consumidor). O pedido pago no balcão não entra aqui: a troca dele segue a política da loja."
      acao={<BotaoLink href="/reservas-do-site" prefetch={false} tamanho="sm" variante="secundario">Reservas do site</BotaoLink>} />
  );
  const { data, error } = await sessao.supabase.rpc("loja_devolucoes_da_loja");
  if (error?.code === "PGRST202") {
    return <MoldeReal sessao={sessao}>{titulo}<Aviso tom="info" className="mt-4">As devoluções do site ainda não estão disponíveis neste ambiente.</Aviso></MoldeReal>;
  }
  const devolucoes = error ? null : lerDevolucoesDoSite(data);
  if (!devolucoes) throw new FalhaDoServico("loja_devolucoes_da_loja");
  return (
    <MoldeReal sessao={sessao}>
      {titulo}
      {ok && <Aviso tom="sucesso" className="mt-4">{OK[ok]}</Aviso>}
      {erro && <Aviso tom="perigo" className="mt-4">{ERROS_DA_DEVOLUCAO_DO_SITE[erro]}</Aviso>}
      <FilaDeDevolucoes devolucoes={devolucoes} />
    </MoldeReal>
  );
}
