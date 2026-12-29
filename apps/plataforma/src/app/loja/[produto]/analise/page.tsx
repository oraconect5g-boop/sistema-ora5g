import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Aviso, TituloPagina } from "../../../../componentes/ui";
import { enderecoDaAnalise, selecionarOfertaAnalise } from "../../../../lib/loja/analise-locacao";
import { organizacaoDaLoja, type DetalheDoProduto } from "../../../../lib/loja/vitrine";
import { clienteSupabaseServidor } from "../../../../lib/supabase/servidor";
import { ConsultaDaLocacao } from "./ConsultaDaLocacao";

export const metadata: Metadata = { title: "Consultar locação", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";
export default async function Analise({ params, searchParams }: {
  params: Promise<{ produto: string }>;
  searchParams: Promise<{ variante?: string | string[]; loja?: string | string[] }>;
}) {
  const { produto } = await params;
  const { variante, loja } = await searchParams;
  if (!enderecoDaAnalise(produto, variante, loja)) notFound();
  const organizacao = organizacaoDaLoja();
  if (!organizacao) return <><TituloPagina titulo="Solicitar análise" /><Aviso tom="aviso">Consulta indisponível.</Aviso></>;
  const supabase = await clienteSupabaseServidor();
  if (!supabase) return <><TituloPagina titulo="Solicitar análise" /><Aviso tom="aviso">Consulta indisponível.</Aviso></>;
  const { data, error } = await supabase.rpc("loja_produto", { p_organizacao: organizacao, p_produto: produto });
  if (error) return <><TituloPagina titulo="Solicitar análise" /><Aviso tom="aviso">Consulta indisponível. Tente novamente.</Aviso></>;
  const oferta = selecionarOfertaAnalise(data as unknown as DetalheDoProduto | null, produto, variante, loja);
  if (!oferta) notFound();
  return <div className="mx-auto max-w-2xl space-y-4">
    <Link className="inline-flex min-h-11 items-center font-semibold text-acao" href={`/loja/${produto}#analise`}>Voltar ao aparelho</Link>
    <TituloPagina titulo="Solicitar análise" subtitulo={oferta.produto} />
    <div><p>Versão escolhida: <strong>{oferta.variante}</strong></p><p>Loja escolhida: <strong>{oferta.loja}</strong></p><p>{oferta.disponibilidade === "sem_estoque" ? "Sem estoque nesta loja no momento." : "Consulte a disponibilidade na retirada."}</p></div>
    <ConsultaDaLocacao preco={oferta.preco} entrada={oferta.entrada} planoAtivo={oferta.planoAtivo} />
  </div>;
}
