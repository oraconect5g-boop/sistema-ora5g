import { ArrowRight, ShoppingBag } from "lucide-react";
import Link from "next/link";

import { Marca } from "../componentes/Marca";
import { BotaoLink } from "../componentes/ui";

import estilos from "./vitrine-v6.module.css";

// Mantém a decisão de disponibilidade da demonstração no servidor.
export const dynamic = "force-dynamic";

export default function Inicio() {
  const demonstracao = process.env.ORA_DEMO_DESLIGADA !== "1";
  return (
    <main className="min-h-dvh bg-[#080c16] text-[#f4f6ff]">
      <div className="mx-auto max-w-7xl px-4 sm:px-8">
        <header className="flex min-h-20 flex-wrap items-center justify-between gap-3 border-b border-white/15">
          <Marca claro tamanho="text-2xl" />
          <nav aria-label="Acesso" className="flex items-center gap-3">
            <BotaoLink href="/loja" tamanho="sm" className="bg-[#c8d8ff] text-[#0a1428] shadow-none hover:bg-white">Comprar</BotaoLink>
            <BotaoLink href="/entrar" variante="claro" tamanho="sm">Entrar</BotaoLink>
          </nav>
        </header>

        <section className={`${estilos.abertura} border-b border-white/15 py-16 sm:py-24`}>
          <span className={estilos.palavra} aria-hidden="true">Conecta</span>
          <span className={estilos.globo} aria-hidden="true" />
          <div>
            <h1 className="max-w-4xl text-[clamp(2.65rem,7.5vw,7rem)] font-semibold leading-[.99] tracking-[-.065em]">
              <span className={`${estilos.linha} block`}>Seu próximo celular.</span>
              <span className={`${estilos.linha} block text-[#b8ccff]`}>Sua linha com a Ora.</span>
            </h1>
            <p className="mt-6 max-w-xl text-base leading-relaxed text-[#e1e8f8] sm:text-xl">Confira os celulares e acessórios da Ora 5G, escolha a loja e retire pessoalmente.</p>
            <div className="mt-8 flex flex-wrap gap-3">
              <BotaoLink href="/loja" tamanho="lg" className="bg-[#c8d8ff] text-[#0a1428] shadow-none hover:bg-white">
                <ShoppingBag aria-hidden className="size-5" /> Ver loja
              </BotaoLink>
              <BotaoLink href="#ora-connect" tamanho="lg" variante="claro">Ora Connect <ArrowRight aria-hidden className="size-5" /></BotaoLink>
            </div>
            <Link href="#boleto" className="mt-3 inline-flex min-h-11 items-center text-sm font-semibold text-[#b8ccff] underline underline-offset-4">Condições do boleto</Link>
          </div>
        </section>

        <div className="grid gap-8 py-12 sm:grid-cols-2 sm:py-20">
          <section id="boleto" className="rounded-3xl border border-white/15 p-6 sm:p-8">
            <h2 className="text-2xl font-semibold tracking-tight sm:text-3xl">Celular no boleto</h2>
            <p className="mt-3 max-w-md leading-relaxed text-[#d1dbef]">Consulte as condições com a equipe na loja. A compra no boleto está sujeita à análise de crédito.</p>
            <Link href="/loja" className="mt-3 inline-flex min-h-11 items-center gap-2 font-semibold text-[#b8ccff] underline underline-offset-4">
              Ver celulares na loja <ArrowRight aria-hidden className="size-4" />
            </Link>
          </section>
          <section id="ora-connect" className="rounded-3xl border border-white/15 p-6 sm:p-8">
            <h2 className="text-2xl font-semibold tracking-tight sm:text-3xl">Ora Connect</h2>
            <p className="mt-3 max-w-md leading-relaxed text-[#d1dbef]">A equipe da Ora orienta a ativação de uma nova linha ou a portabilidade do seu número.</p>
            <ul className="mt-3 flex flex-wrap gap-x-5 text-[#b8ccff]">
              <li><Link href="/connect/ativar" className="inline-flex min-h-11 items-center font-semibold underline underline-offset-4">Ativação · equipe</Link></li>
              <li><Link href="/connect/portabilidade" className="inline-flex min-h-11 items-center font-semibold underline underline-offset-4">Portabilidade · equipe</Link></li>
            </ul>
          </section>
        </div>

        <footer className="flex flex-wrap items-center justify-between gap-4 border-t border-white/15 py-6 text-sm text-[#b7c4dd]">
          <Marca claro tamanho="text-xl" />
          <div className="flex flex-wrap gap-x-5 gap-y-2">
            <Link href="/entrar" className="underline underline-offset-4">Acesso da equipe</Link>
            {demonstracao && <Link href="/demo" className="underline underline-offset-4">Demonstração com dados fictícios</Link>}
          </div>
        </footer>
      </div>
    </main>
  );
}
