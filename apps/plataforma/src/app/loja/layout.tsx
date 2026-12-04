import type { Metadata } from "next";
import { cookies } from "next/headers";
import Link from "next/link";
import type { ReactNode } from "react";

import { archivo } from "../../componentes/vitrine/partes";
import { COOKIE_DO_CARRINHO, lerCarrinho } from "../../lib/loja/carrinho";
import { COOKIE_DA_MEDICAO, destinosLigados, lerDecisao } from "../../lib/loja/medicao";
import { organizacaoDaLoja } from "../../lib/loja/vitrine";
import { AvisoDaMedicao, EscolhaDaMedicao } from "./AvisoDaMedicao";
import "./loja-v6.css";

// A loja online (ONLINE-a; ADR-009) é pública: sem o menu da equipe e sem login. Enquanto o proprietário não decide o
// endereço definitivo (D-024), os buscadores não indexam estas páginas.
export const metadata: Metadata = { title: { default: "Loja online", template: "%s · Loja online Ora 5G" }, robots: { index: false, follow: false } };

// ONLINE-k: a loja inteira com a cara da V6 (loja-v6.css): o topo e o rodapé da vitrine, e o produto, o carrinho e o
// pedido com as cores e a letra dela, no mesmo fluxo de antes.
export default async function LayoutDaLoja({ children }: { children: ReactNode }) {
  // ONLINE-e: quantos itens o carrinho tem, lido do cookie dele (só os identificadores, sem dado pessoal e sem ir ao banco).
  const pote = await cookies();
  const noCarrinho = lerCarrinho(pote.get(COOKIE_DO_CARRINHO)?.value).itens.length;
  // INTEG-MG: a medição dos anúncios só existe com ela configurada (o ID do pixel ou o do GA4) e a loja online ligada.
  const medicao = destinosLigados().length > 0 && organizacaoDaLoja() !== null;
  const decisao = medicao ? lerDecisao(pote.get(COOKIE_DA_MEDICAO)?.value) : null;
  return (
    <div className={`loja-v6 ${archivo.variable} flex min-h-dvh flex-col`}>
      <header className="loja-v6__topo">
        <Link href="/loja" aria-label="Loja online da Ora 5G" className="loja-v6__marca">Ora 5G</Link>
        <nav aria-label="Compra" className="loja-v6__nav">
          {/* O número fica sobre o canto da palavra (como a bolinha de contagem), para o topo caber num celular de 360 px. */}
          <Link href="/loja/carrinho" aria-label={noCarrinho > 0 ? `Carrinho, ${noCarrinho} ${noCarrinho === 1 ? "item" : "itens"}` : undefined}>
            Carrinho
            {noCarrinho > 0 && <span aria-hidden className="loja-v6__conta numeros">{noCarrinho}</span>}
          </Link>
          <Link href="/loja/pedido">Meu pedido</Link>
        </nav>
      </header>
      {medicao && !decisao && <AvisoDaMedicao />}
      {/* A vitrine e o catálogo (.ora-site) vão de ponta a ponta; o produto, o carrinho e o pedido ficam na largura de sempre */}
      <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-6 has-[.ora-site]:max-w-none has-[.ora-site]:p-0">{children}</main>
      {/* ONLINE-g: como comprar e o pedido; embaixo, o aviso dos preços e das imagens */}
      <footer className="loja-v6__rodape">
        <div className="loja-v6__colunas">
          <div>
            <p className="loja-v6__marca">Ora 5G</p>
            <p className="mt-2 max-w-xs">Celulares e acessórios com retirada nas lojas Ora 5G.</p>
          </div>
          <div>
            <p className="loja-v6__titulo">Como comprar</p>
            <ol>
              <li>Escolha os produtos e a loja</li>
              <li>Reserve com o seu nome e o WhatsApp</li>
              <li>Retire e pague na loja</li>
            </ol>
          </div>
          <div>
            <p className="loja-v6__titulo">Seu pedido</p>
            <ul>
              <li><Link href="/loja/pedido">Acompanhar o pedido</Link></li>
              <li><Link href="/loja/carrinho">Ver o carrinho</Link></li>
            </ul>
            {medicao && <EscolhaDaMedicao decisao={decisao} />}
          </div>
        </div>
        <div className="loja-v6__avisos">
          <p>Os preços são os do balcão de cada loja hoje e podem mudar. A retirada é feita na loja.</p>
          <p>Imagens ilustrativas. Ora 5G.</p>
        </div>
        <p className="loja-v6__palavra" aria-hidden="true">Ora 5G</p>
      </footer>
    </div>
  );
}
