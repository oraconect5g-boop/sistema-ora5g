import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { MoldeReal } from "../../../../componentes/MoldeReal";
import { BotaoImprimir } from "../../../../componentes/BotaoImprimir";
import { BotaoLink, TituloPagina } from "../../../../componentes/ui";
import { permite } from "../../../../lib/acesso/molde";
import { ehUuid } from "../../../../lib/acesso/regras";
import { obterSessao } from "../../../../lib/acesso/sessao";
import { consultarFicha } from "../../../../lib/locacao/consulta";
import { brl } from "../../../../lib/formato";

export const metadata: Metadata = { title: "Condições aprovadas da proposta", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";
export const revalidate = 0;

// Consulta de novo a mesma ficha: RPC vincula unidade do turno e calcula crédito
// comparando as condições atuais com a decisão. Não é minuta jurídica nem prova de assinatura.
export default async function CondicoesDaProposta({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!ehUuid(id)) notFound();
  const sessao = await obterSessao({ exigirLoja: true });
  const gerencia = permite(sessao, "locacao.gerir");
  if (!gerencia && !permite(sessao, "locacao.vender")) notFound();
  const r = await consultarFicha(sessao.supabase, id, gerencia);
  if (r.estado !== "ok" || r.dados.situacao !== "proposta" || r.dados.credito?.estado !== "aprovada") notFound();
  const { mensalidade, prazo, caucao, diaVencimento, multa, juros, versao, modalidade, preco } = r.dados;
  const mensalidades = mensalidade * prazo;
  const totalComCompra = modalidade === null ? null : mensalidades + (modalidade === "residual_separado" ? preco! : 0);
  const percentual = (bp: number) => (bp / 100).toFixed(2).replace(".", ",") + "%";
  return (
    <MoldeReal sessao={sessao}>
      <div className="nao-imprimir"><TituloPagina titulo="Condições aprovadas da proposta" acao={<BotaoLink href={"/locacoes/" + id}>Voltar à proposta</BotaoLink>} /></div>
      <article className="space-y-4 rounded-cartao border border-borda bg-white p-5 text-sm">
        <p className="font-bold">RESUMO NÃO CONTRATUAL — NÃO ASSINAR</p>
        <div className="nao-imprimir"><BotaoImprimir rotulo="Imprimir condições aprovadas" /></div>
        <h2 className="text-lg font-semibold">Condições registradas na proposta aprovada</h2>
        <p>Versão contratual registrada: {versao}. Conferência interna apenas; não é contrato, assinatura, autorização de retirada ou confirmação de pagamento.</p>
        <dl className="space-y-2">
          <div><dt>Mensalidade</dt><dd>{brl(mensalidade)}</dd></div>
          <div><dt>Prazo</dt><dd>{prazo} meses</dd></div>
          <div><dt>Dia de vencimento</dt><dd>{diaVencimento}</dd></div>
          <div><dt>Caução separada</dt><dd>{brl(caucao)}</dd></div>
          <div><dt>Primeira mensalidade + caução na entrega física</dt><dd>{brl(mensalidade + caucao)}</dd></div>
          <div><dt>Multa de mora</dt><dd>{percentual(multa)}</dd></div>
          <div><dt>Juros mensais de mora</dt><dd>{percentual(juros)}</dd></div>
          <div><dt>Total nominal das mensalidades</dt><dd>{brl(mensalidades)}</dd></div>
          <div><dt>Opção de compra</dt><dd>{modalidade === null ? "Não contratada" : modalidade === "incluido_na_ultima" ? "Incluída na última mensalidade" : "Residual separado"}</dd></div>
          <div><dt>Valor do exercício</dt><dd>{preco === null ? "Não contratado" : brl(preco)}</dd></div>
          <div><dt>Total nominal com exercício</dt><dd>{totalComCompra === null ? "Não contratado" : brl(totalComCompra)}</dd></div>
        </dl>
        <p>Os totais nominais excluem a caução e eventuais encargos por atraso. A opção exige manifestação e conferência; não transfere propriedade automaticamente. Nenhum pagamento é presumido.</p>
        <p className="font-bold">RESUMO NÃO CONTRATUAL — NÃO ASSINAR. Reabra a ficha para conferir condições e estado atuais antes de qualquer entrega.</p>
      </article>
    </MoldeReal>
  );
}
