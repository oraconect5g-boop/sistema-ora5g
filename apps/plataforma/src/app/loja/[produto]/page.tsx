import { Store } from "lucide-react";
import type { Metadata } from "next";
import { cookies } from "next/headers";
import { notFound } from "next/navigation";

import { EstadoVazio } from "../../../componentes/ui";
import { COOKIE_DA_MEDICAO, destinosLigados, lerDecisao } from "../../../lib/loja/medicao";
import { ehUuidDaVitrine, linksDasFotos, organizacaoDaLoja, type DetalheDoProduto } from "../../../lib/loja/vitrine";
import { clienteSupabaseServidor } from "../../../lib/supabase/servidor";
import { type EstadoDaOferta, DetalheDaLoja } from "./DetalheDaLoja";
import { MedicaoDaVisita } from "./MedicaoDaVisita";

export const metadata: Metadata = { title: "Produto" };
export const dynamic = "force-dynamic";

// O detalhe de um produto do site (ONLINE-a; ADR-009): as fotos, a descrição e, em cada variação, o preço do balcão e
// a situação do estoque em cada loja. Fora do site (ou sem preço em loja nenhuma), "não encontrado".
export default async function ProdutoDaLoja({ params, searchParams }: {
  params: Promise<{ produto: string }>;
  searchParams: Promise<{ variante?: string | string[]; loja?: string | string[] }>;
}) {
  const { produto } = await params;
  if (!ehUuidDaVitrine(produto)) notFound();
  const organizacao = organizacaoDaLoja();
  const supabase = organizacao ? await clienteSupabaseServidor() : null;
  if (!organizacao || !supabase) {
    return <EstadoVazio titulo="A loja online ainda não está no ar" icone={Store} nivelDoTitulo={1}>Enquanto isso, procure uma das lojas da Ora 5G.</EstadoVazio>;
  }
  const { data, error } = await supabase.rpc("loja_produto", { p_organizacao: organizacao, p_produto: produto });
  // Fora do site, o banco devolve vazio, sem erro (ONLINE-c). O P0002 era o jeito antigo de dizer o mesmo e continua
  // tratado, para a página servir a um banco que ainda não recebeu a migration.
  if (error?.code === "P0002") notFound();
  if (error) {
    console.error("loja: falha ao ler o produto", { codigo: error.code });
    return <EstadoVazio titulo="A loja online está fora do ar agora" icone={Store} nivelDoTitulo={1}>Tente de novo em instantes.</EstadoVazio>;
  }
  if (!data) notFound();
  let p = data as unknown as DetalheDoProduto;
  let oferta: EstadoDaOferta | undefined;
  const { variante, loja } = await searchParams;
  if (variante !== undefined || loja !== undefined) {
    if (!ehUuidDaVitrine(variante) || (loja !== undefined && !ehUuidDaVitrine(loja))) notFound();
    const escolhida = p.variantes.find(v => v.id === variante);
    if (!escolhida) notFound();
    const lojas = loja === undefined ? escolhida.lojas : escolhida.lojas.filter(l => l.id === loja);
    if (!lojas.length) notFound();
    oferta = "variante";
    if (loja !== undefined) {
      const elegivel = lojas[0]?.elegivel_feed;
      oferta = elegivel === true ? "confirmada" : elegivel === false ? "indisponivel" : "sem_confirmacao";
    }
    p = {
      ...p, variantes: [{ ...escolhida, lojas }],
      fotos: [...p.fotos.filter(f => f.variante === variante), ...p.fotos.filter(f => f.variante === null && escolhida.foto_geral_compativel === true)],
    };
  }
  const fotos = await linksDasFotos(supabase, p.fotos.map((f) => f.caminho));
  const imagens = p.fotos.flatMap((f) => (fotos.get(f.caminho) ? [{ ...f, url: fotos.get(f.caminho) as string }] : []));
  // INTEG-MG: a visita vai para a medição dos anúncios só com o sim do visitante (sem ele, a página nem leva o aviso).
  const medir = destinosLigados().length > 0 && lerDecisao((await cookies()).get(COOKIE_DA_MEDICAO)?.value)?.situacao === "sim";
  return (
    <>
      <DetalheDaLoja produto={p} imagens={imagens} oferta={oferta} />
      {medir && <MedicaoDaVisita produto={p.id} />}
    </>
  );
}
