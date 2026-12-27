import { ArrowRight, Lock, ShieldCheck, Signal, Store } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";

import { EsquecerLembrancas } from "../../componentes/EsquecerLembrancas";
import { Marca } from "../../componentes/Marca";
import { RodapeVersao } from "../../componentes/RodapeVersao";
import { Aviso, Botao } from "../../componentes/ui";
import { portaoDaDemo } from "../../lib/acesso/portao-da-demo";
import { chaveDoCatalogo, type ValorDeParametro } from "../../lib/parametros";
import { configuracaoSupabase } from "../../lib/supabase/configuracao";
import { entrar } from "./acoes";
import "./entrar-sinal.css";
import { CampoSenha } from "./CampoSenha";
import { LinkDoEmail } from "./LinkDoEmail";

export const metadata: Metadata = { title: "Entrar" };
export const dynamic = "force-dynamic";

// O código vem do endereço (?erro=...): só chave própria deste catálogo vira aviso (REV-017 / #16).
// "__proto__", "constructor", "toString", código desconhecido ou repetido: nenhum aviso.
const ERROS = {
  credenciais: "E-mail ou senha incorretos.",
  dados: "Preencha e-mail e senha.",
  configuracao: "O login ainda não está configurado neste ambiente.",
  turno: "Seu turno terminou. Entre de novo para continuar.",
  bloqueado: "Seu acesso está bloqueado. Fale com o dono ou o administrador.",
  link: "O link venceu ou já foi usado. Peça um novo.",
} as const;

const classeCampo = "min-h-12 w-full rounded-botao border border-borda bg-slate-50/60 px-3.5 text-[15px] outline-none transition focus:border-acao focus:bg-white focus:ring-2 focus:ring-acao/20";
const BARRAS = [42, 58, 50, 72, 66, 84, 78, 96];

export default async function Entrar({ searchParams }: { searchParams: Promise<{ erro?: ValorDeParametro }> }) {
  const erro = chaveDoCatalogo(ERROS, (await searchParams).erro);
  const configuracao = configuracaoSupabase();
  const configurado = configuracao !== null;
  const aviso = erro && <Aviso tom="perigo" className="mt-5">{ERROS[erro]}</Aviso>;
  return (
    <main className="grid min-h-dvh bg-white lg:grid-cols-[minmax(0,1fr)_minmax(0,1.05fr)]">
      <EsquecerLembrancas />
      <section className="flex flex-col px-5 py-8 sm:px-10 lg:px-16">
        <Link href="/" aria-label="ora5G, página inicial" className="w-fit"><Marca tamanho="text-2xl" /></Link>
        <div className="mx-auto flex w-full max-w-sm flex-1 flex-col justify-center py-10">
          <h1 className="text-3xl font-bold tracking-tight">Bem-vindo à Ora</h1>
          <p className="mt-1 text-suave">Acesse a plataforma de gestão integrada.</p>
          {/* TEC-link (ORA-ORG-006): o link do e-mail com a sessão no fragmento chega aqui com ?erro=link (a rota /auth/confirmar
              não vê o fragmento). Só nesse caso o endereço e a chave pública do Supabase vão ao navegador. */}
          {erro === "link" && configuracao ? <LinkDoEmail supabaseUrl={configuracao.url} chavePublica={configuracao.chavePublica}>{aviso}</LinkDoEmail> : aviso}
          {configurado ? (
            <form action={entrar} className="mt-6 space-y-4">
              <div>
                <label htmlFor="email" className="text-sm font-semibold">E-mail</label>
                <input id="email" name="email" type="email" autoComplete="email" inputMode="email" required placeholder="seuemail@ora5g.com.br" className={`${classeCampo} mt-1`} />
              </div>
              <div>
                <label htmlFor="senha" className="text-sm font-semibold">Senha</label>
                <CampoSenha classe={classeCampo} />
              </div>
              <p className="text-sm"><Link href="/entrar/recuperar" className="font-semibold text-acao hover:underline">Esqueci minha senha</Link></p>
              <Botao type="submit" tamanho="lg" className="w-full" enquanto="Entrando…">Entrar na plataforma <ArrowRight aria-hidden className="size-5" /></Botao>
            </form>
          ) : (
            <Aviso tom="aviso" className="mt-6">O login ainda não está configurado neste ambiente.</Aviso>
          )}
          <p className="mt-6 flex items-start gap-2 text-xs text-suave"><Lock aria-hidden className="mt-0.5 size-3.5 shrink-0" /> Acesso protegido por loja e perfil. Cada pessoa vê só o que o papel dela permite.</p>
          {/* D-051 (o proprietário, 18/11): com a demonstração desligada (ORA_DEMO_DESLIGADA=1), o link some, como na página inicial. */}
          {portaoDaDemo().tipo !== "fechada" && (
            <Link href="/demo" className="mt-6 flex items-center justify-center gap-1.5 rounded-botao border border-dashed border-borda-forte px-4 py-3 text-sm font-semibold text-acao hover:bg-acao-clara/50">
              Ver a demonstração
            </Link>
          )}
        </div>
        <RodapeVersao className="mt-0" />
      </section>

      <section aria-hidden className="relative hidden overflow-hidden bg-navegacao p-12 text-white lg:flex lg:flex-col lg:justify-center">
        <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(40rem_30rem_at_70%_20%,rgba(43,89,232,0.32),transparent),radial-gradient(30rem_24rem_at_10%_100%,rgba(42,120,214,0.22),transparent)]" />
        <div className="ora-entrada-horizonte" />
        <div className="relative max-w-lg">
          <p className="text-xs font-semibold uppercase tracking-[0.2em] text-destaque">Tecnologia para crescer</p>
          <p className="mt-4 text-4xl font-bold leading-tight tracking-tight">Toda a operação da rede, <span className="text-destaque">em tempo real.</span></p>
          <p className="mt-4 text-slate-300">Vendas, estoque por IMEI, clientes, caixa e Ora Connect no mesmo sistema, do celular do vendedor ao painel da diretoria.</p>
          <div className="ora-entrada-vidro mt-10 p-6">
            <div className="flex items-center justify-between text-sm"><span className="text-slate-300">Vendas da rede · 8 dias</span><span className="rounded-full bg-destaque/15 px-2.5 py-0.5 text-xs font-semibold text-destaque">ilustrativo</span></div>
            <div className="mt-5 flex h-32 items-end gap-2">
              {BARRAS.map((altura, i) => <div key={i} className="flex-1 rounded-t-md bg-gradient-to-t from-acao to-destaque" style={{ height: `${altura}%`, opacity: 0.55 + i * 0.06 }} />)}
            </div>
            <div className="mt-5 grid grid-cols-3 gap-3 text-sm">
              <div className="rounded-2xl bg-white/[0.05] p-3"><Store className="size-4 text-destaque" /><p className="mt-2 font-semibold">Gestão de lojas</p></div>
              <div className="rounded-2xl bg-white/[0.05] p-3"><Signal className="size-4 text-destaque" /><p className="mt-2 font-semibold">Ora Connect</p></div>
              <div className="rounded-2xl bg-white/[0.05] p-3"><ShieldCheck className="size-4 text-destaque" /><p className="mt-2 font-semibold">Auditoria</p></div>
            </div>
          </div>
        </div>
      </section>
    </main>
  );
}
