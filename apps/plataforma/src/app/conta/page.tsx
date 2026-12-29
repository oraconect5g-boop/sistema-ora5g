import { BellRing, Presentation, ShieldCheck } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";

import { Marca } from "../../componentes/Marca";
import { Aviso, Avatar, Botao, Cartao } from "../../componentes/ui";
import { portaoDaDemo } from "../../lib/acesso/portao-da-demo";
import { instanteCsv } from "../../lib/csv";
import { ehTipoDeLoja, TIPOS_DE_LOJA } from "../../lib/lojas/regras";
import { clienteSupabaseServidor } from "../../lib/supabase/servidor";
import { sair } from "../entrar/acoes";

export const metadata: Metadata = { title: "Minha conta" };
export const dynamic = "force-dynamic";

// Primeira tela real ligada ao banco: perfil e lojas vêm do Supabase, filtrados pelo RLS.
// Ela não tem o menu do sistema: o "Voltar para o início" é o caminho de volta (no app instalado não há o voltar do navegador).
// Sem pré-carga (VEL-h): o /inicio monta a sessão no banco, e na falha o banco pode estar lento.
export default async function Conta() {
  const supabase = await clienteSupabaseServidor();
  if (!supabase) redirect("/entrar?erro=configuracao");
  const { data: usuario } = await supabase.auth.getUser();
  if (!usuario.user) redirect("/entrar");

  const [perfilResposta, unidadesResposta] = await Promise.all([
    supabase.from("perfis_usuario").select("nome, email, status, ultimo_acesso_em").eq("id", usuario.user.id).maybeSingle(),
    supabase.from("unidades").select("id, nome, tipo").order("nome"),
  ]);

  // REV-014: falha do serviço não pode virar "sem perfil" ou "sem loja".
  if (perfilResposta.error || unidadesResposta.error) {
    console.error("conta: falha ao consultar o banco", {
      perfil: perfilResposta.error?.code ?? null,
      unidades: unidadesResposta.error?.code ?? null,
    });
    return (
      <main className="mx-auto max-w-lg px-4 py-10">
        <Marca tamanho="text-2xl" />
        <Cartao nivelDoTitulo={1} titulo="Minha conta" className="mt-6">
          <Aviso tom="perigo" titulo="Não foi possível carregar seus dados agora">Tente de novo em alguns instantes. Se continuar, avise o administrador.</Aviso>
          <p className="mt-4 text-sm"><Link href="/inicio" prefetch={false} className="font-semibold text-acao hover:underline">Voltar para o início</Link></p>
        </Cartao>
      </main>
    );
  }
  const perfil = perfilResposta.data;
  const unidades = unidadesResposta.data;
  // J01: o caminho para a demonstração só aparece para a pessoa do portão pessoal (ORA_DEMO_USUARIO_ID, logada). Só um
  // link: não muda acesso real nem grava nada; quem decide a entrada continua sendo o proxy (portaDaDemo).
  const portao = portaoDaDemo();
  const daDemo = portao.tipo === "pessoal" && usuario.user.role === "authenticated" && usuario.user.id === portao.usuario;

  return (
    <main className="mx-auto max-w-lg px-4 py-10">
      <Marca tamanho="text-2xl" />
      <Cartao nivelDoTitulo={1} titulo="Minha conta" subtitulo={usuario.user.email} className="mt-6">
        {perfil ? (
          <p className="flex items-center gap-3 text-sm"><Avatar nome={perfil.nome} /> <span><strong>{perfil.nome}</strong><span className="block text-suave">Situação: {perfil.status}</span></span></p>
        ) : (
          <Aviso tom="aviso">Usuário sem perfil cadastrado na Ora. Peça ao administrador para criar o seu vínculo.</Aviso>
        )}
        {perfil && <p className="mt-4 text-sm"><strong>Última seleção de loja registrada:</strong> {perfil.ultimo_acesso_em ? instanteCsv(perfil.ultimo_acesso_em) : "Sem seleção registrada"}<span className="block text-xs text-suave">Horário de São Paulo. Não é marcação de ponto nem de jornada.</span></p>}
        <h2 className="mt-4 text-sm font-semibold">Lojas em que você pode entrar</h2>
        <ul className="mt-2 space-y-1 text-sm">
          {(unidades ?? []).map((u) => <li key={u.id}>{u.nome} <span className="text-suave">· {ehTipoDeLoja(u.tipo) ? TIPOS_DE_LOJA[u.tipo] : u.tipo}</span></li>)}
          {(unidades ?? []).length === 0 && <li className="text-suave">Nenhuma loja vinculada.</li>}
        </ul>
        <Link href="/conta/seguranca" className="mt-5 flex items-center gap-2 rounded-botao border border-borda px-3 py-2.5 text-sm font-semibold text-acao hover:bg-acao-clara/40">
          <ShieldCheck aria-hidden className="size-4" />Segurança da conta: verificação em duas etapas
        </Link>
        <Link href="/conta/avisos" className="mt-2 flex items-center gap-2 rounded-botao border border-borda px-3 py-2.5 text-sm font-semibold text-acao hover:bg-acao-clara/40">
          <BellRing aria-hidden className="size-4" />Avisos no celular: aprovações num toque
        </Link>
        {daDemo && (
          <Link href="/demo/perfil" prefetch={false} className="mt-2 flex items-center gap-2 rounded-botao border border-borda px-3 py-2.5 text-sm font-semibold text-acao hover:bg-acao-clara/40">
            <Presentation aria-hidden className="size-4" />Demonstração: cinco perfis fictícios, sem acesso real e sem gravar operação
          </Link>
        )}
        {/* Antes do "Sair", que tira a pessoa do sistema na hora: longe dele, o toque não erra de botão. */}
        <p className="mt-4 text-sm"><Link href="/inicio" prefetch={false} className="font-semibold text-acao hover:underline">Voltar para o início</Link></p>
        <form action={sair} className="mt-6"><Botao type="submit" variante="secundario">Sair</Botao></form>
      </Cartao>
    </main>
  );
}
