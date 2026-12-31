import { Store } from "lucide-react";
import type { Metadata } from "next";

import { EstadoVazio } from "../../componentes/ui";
import { Movimento } from "../../componentes/vitrine/Movimento";
import { Aparelhos, Credito, HeroDaLoja, Modelos } from "../../componentes/vitrine/secoes";
import "../../componentes/vitrine/vitrine.css";
import { atalhosDeAparelhos, buscaDaVitrine, ehUuidDaVitrine, linksDasFotos, organizacaoDaLoja, paginaDaVitrine, type Vitrine } from "../../lib/loja/vitrine";
import { textoDoParametro, type ValorDeParametro } from "../../lib/parametros";
import { clienteSupabaseServidor } from "../../lib/supabase/servidor";
import { VitrineDaLoja } from "./VitrineDaLoja";

export const metadata: Metadata = { title: "Celulares e acessórios" };
export const dynamic = "force-dynamic";

// A vitrine (ONLINE-a; ADR-009): o que o dono marcou para o site e se há estoque nas lojas. ONLINE-f: de 60 em 60, os
// disponíveis primeiro, pela página pedida (?pagina=).
export default async function Loja({ searchParams }: { searchParams: Promise<{ busca?: ValorDeParametro; categoria?: ValorDeParametro; pagina?: ValorDeParametro }> }) {
  const parametros = await searchParams;
  const busca = buscaDaVitrine(textoDoParametro(parametros.busca));
  const categoriaPedida = textoDoParametro(parametros.categoria);
  const categoria = ehUuidDaVitrine(categoriaPedida) ? categoriaPedida : null;
  const pagina = paginaDaVitrine(textoDoParametro(parametros.pagina));
  const organizacao = organizacaoDaLoja();
  const supabase = organizacao ? await clienteSupabaseServidor() : null;
  if (!organizacao || !supabase) {
    return <EstadoVazio titulo="A loja online ainda não está no ar" icone={Store} nivelDoTitulo={1}>Enquanto isso, procure uma das lojas da Ora 5G.</EstadoVazio>;
  }
  const { data, error } = await supabase.rpc("loja_vitrine", { p_organizacao: organizacao, p_busca: busca ?? undefined, p_categoria: categoria ?? undefined, p_pagina: pagina });
  if (error || !data) {
    console.error("loja: falha ao ler a vitrine", { codigo: error?.code });
    return <EstadoVazio titulo="A loja online está fora do ar agora" icone={Store} nivelDoTitulo={1}>Tente de novo em instantes.</EstadoVazio>;
  }
  const vitrine = data as unknown as Vitrine;
  const fotos = await linksDasFotos(supabase, vitrine.produtos.map((p) => p.foto));
  // ONLINE-k: a busca, a categoria e as outras páginas abrem direto no catálogo, já com o desenho da V6.
  if (busca || categoria || pagina !== 1) {
    return (
      <div className="ora-site ora-brand">
        <VitrineDaLoja vitrine={vitrine} fotos={fotos} busca={busca} categoria={categoria} />
      </div>
    );
  }
  const atalhos = atalhosDeAparelhos(vitrine);
  // ONLINE-001 (vitrine V6): a vitrine principal abre com o topo da loja, os modelos deslizáveis, os aparelhos em destaque
  // e o pedido de análise de crédito; embaixo, o catálogo real (ONLINE-k: no desenho da V6).
  return (
    <div className="ora-site ora-brand ora-loja">
      <HeroDaLoja />
      <Modelos />
      <Aparelhos modelosDoIphone={atalhos.iphone.href} modelosDeCelular={atalhos.celular.href} textoDoIphone={atalhos.iphone.texto} textoDeCelular={atalhos.celular.texto} />
      <Credito />
      <VitrineDaLoja vitrine={vitrine} fotos={fotos} busca={busca} categoria={categoria} nivelDoTitulo={2} />
      <Movimento />
    </div>
  );
}
