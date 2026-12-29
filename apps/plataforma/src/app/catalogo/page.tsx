import { ImageOff, Images, Package } from "lucide-react";
import type { Metadata } from "next";
import Form from "next/form";
import Link from "next/link";

import { Guias } from "../../componentes/Guias";
import { LerCodigo } from "../../componentes/LerCodigo";
import { MoldeReal } from "../../componentes/MoldeReal";
import { Aviso, Botao, Cartao, Selo, TituloPagina } from "../../componentes/ui";
import { permite } from "../../lib/acesso/molde";
import { FalhaDoServico, obterSessao } from "../../lib/acesso/sessao";
import { buscarNoCatalogo, filtroDoIdentificador, identificadorDigitado, termoDaBusca } from "../../lib/catalogo/busca";
import { miniatura } from "../../lib/catalogo/foto-da-variante";
import { nomeCurtoDoTipo } from "../../lib/catalogo/cadastro";
import { consultarTelaDoCatalogo } from "../../lib/catalogo/tela";
import { inteiroDoBanco } from "../../lib/dinheiro";
import { textoDoParametro, type ValorDeParametro } from "../../lib/parametros";
import { configuracaoSupabase } from "../../lib/supabase/configuracao";
import { EnviarFoto } from "./EnviarFoto";
import { FotoAmpliavel } from "./FotoAmpliavel";

export const metadata: Metadata = { title: "Catálogo e fotos" };
export const dynamic = "force-dynamic";

const LIMITE = 200;

/** Mesmo identificador exato do Estoque, limitado ao produto ativo da loja do turno. */
async function produtoDoIdentificador(supabase: Awaited<ReturnType<typeof obterSessao>>["supabase"], unidade: string, numero: string) {
  const item = await supabase.from("itens_serializados").select("variante_id").eq("unidade_id", unidade).eq("em_estoque", true)
    .or(filtroDoIdentificador(numero)).limit(1).maybeSingle();
  if (item.error) throw new FalhaDoServico("catalogo_identificador");
  if (!item.data) return null;
  const variante = await supabase.from("variantes").select("produto_id").eq("id", item.data.variante_id).eq("ativa", true).maybeSingle();
  if (variante.error) throw new FalhaDoServico("catalogo_identificador");
  return variante.data?.produto_id ?? null;
}

// Catálogo real (ORA-CAT-001, ORA-CAT-011): foto, nome, SKU e quanto há na loja do turno.
// Custo e margem nunca vêm para esta tela (o vendedor também a usa). Fotos por URL assinada de
// 1 hora, criada aqui no servidor com a sessão da pessoa (o Storage confere a organização).
export default async function Catalogo({ searchParams }: { searchParams: Promise<{ q?: ValorDeParametro; pendentes?: ValorDeParametro }> }) {
  const parametros = await searchParams;
  const busca = (textoDoParametro(parametros.q) ?? "").trim().toLowerCase().slice(0, 60);
  const soPendentes = textoDoParametro(parametros.pendentes) === "1";
  const sessao = await obterSessao({ exigirLoja: true });
  const { supabase, situacao } = sessao;
  const unidade = situacao.unidade_id as string;

  // Busca na fonte, ANTES do limite (REV-038, #40): nome do produto, SKU ou nome da variante, a
  // mesma do estoque e do PDV (lib/catalogo/busca.ts).
  const termo = termoDaBusca(busca);
  const podeEnviar = permite(sessao, "catalogo.fotos");
  // VEL-d (ADR-010): a busca, quando há termo, e depois a tela inteira numa ida ao banco: as pendências de foto, os
  // produtos, as variações, as fotos e os saldos da loja do turno, com o RLS de quem pede (lib/catalogo/tela.ts).
  const identificador = identificadorDigitado(termo);
  const podeConsultarEstoque = permite(sessao, "estoque.consultar");
  const produtoExato = identificador && podeConsultarEstoque
    ? await produtoDoIdentificador(supabase, unidade, identificador)
    : null;
  // Se não houver serial na loja, preserve a busca textual (inclusive SKUs numéricos).
  const achados = produtoExato ? { produtos: [produtoExato], cortada: false }
    : termo ? await buscarNoCatalogo(supabase, termo, { limite: LIMITE, unidadeDosImeis: podeConsultarEstoque ? unidade : null }) : null;
  const tela = await consultarTelaDoCatalogo(supabase, { ids: achados ? achados.produtos : null, soPendentes, unidade, limite: LIMITE });
  const pendencias = { data: tela.pendencias };
  const variantesPendentes = new Set(tela.pendencias.map((p) => p.variante_id));
  const produtos = { data: tela.produtos };
  const maisProdutos = tela.mais || Boolean(achados?.cortada);
  const variantes = { data: tela.variantes };
  const fotos = { data: tela.fotos };
  const saldos = { data: tela.saldos };

  const assinadas = fotos.data.length
    ? await supabase.storage.from("produtos").createSignedUrls(fotos.data.map((f) => f.caminho), 3600)
    : { data: [], error: null };
  if (assinadas.error || assinadas.data?.some(a => a.error)) console.error("catálogo: falha ao obter miniaturas do Storage");
  const urlDe = new Map((assinadas.data ?? []).map((a) => [a.path, a.error ? null : a.signedUrl]));
  const fotoDe = (produto: string, variante: string | null) => fotos.data.find((f) => f.produto_id === produto && f.variante_id === variante);
  const disponivel = (variante: string) => {
    const s = saldos.data.find((x) => x.variante_id === variante);
    return s ? inteiroDoBanco(s.quantidade) - inteiroDoBanco(s.reservado) : 0;
  };
  const configuracao = podeEnviar ? configuracaoSupabase() : null;
  const lista = produtos.data;

  return (
    <MoldeReal sessao={sessao}>
      <TituloPagina sobretitulo={situacao.unidade_nome} titulo="Catálogo e fotos" />
      <Guias tela="catalogo" ativa="/catalogo" sessao={sessao} />
      <p className="text-sm text-suave">Loja do turno: <strong>{situacao.unidade_nome}</strong>. Toque na foto para ampliar.</p>

      {/* next/form: a busca troca só o endereço, sem recarregar; a lista fica na tela até o resultado chegar. */}
      <Form action="/catalogo" prefetch={false} className="mt-4 flex flex-wrap items-end gap-2" role="search">
        <label className="min-w-0 grow basis-56 text-sm font-medium">{podeConsultarEstoque ? "Buscar por nome, marca, SKU, código de barras, IMEI ou ICCID" : "Buscar por nome, marca, SKU ou código de barras"}
          <input key={busca} id="busca-catalogo" name="q" defaultValue={busca} className="mt-1 min-h-11 w-full rounded-botao border border-borda bg-white px-3 text-sm outline-none focus:border-acao focus:ring-2 focus:ring-acao/20" />
        </label>
        {soPendentes && <input type="hidden" name="pendentes" value="1" />}
        <LerCodigo alvo="busca-catalogo" />
        <Botao type="submit" enquanto="Buscando…">Buscar</Botao>
      </Form>
      <p className="mt-3 flex flex-wrap items-center gap-2 text-sm">
        {pendencias.data.length > 0 ? (
          <><ImageOff aria-hidden className="size-4 text-aviso" /> {pendencias.data.length} {pendencias.data.length === 1 ? "foto pendente" : "fotos pendentes"}</>
        ) : <Selo tom="sucesso" ponto>sem pendências de cadastro de foto</Selo>}
        {(soPendentes || pendencias.data.length > 0) && (
          <Link href={{ pathname: "/catalogo", query: { ...(busca && { q: busca }), ...(!soPendentes && { pendentes: "1" }) } }}
            className="inline-flex min-h-11 items-center font-semibold text-acao hover:underline">
            {soPendentes ? "ver tudo" : "ver só os pendentes"}
          </Link>
        )}
        {configuracao && <> · <Link href="/catalogo/lote" className="inline-flex items-center gap-1 font-semibold text-acao hover:underline"><Images aria-hidden className="size-4" /> fotos em lote</Link></>}
      </p>
      {maisProdutos && <Aviso tom="info" className="mt-3">Mostrando os primeiros {LIMITE} produtos{busca ? " desta busca; refine o termo" : "; use a busca"}.</Aviso>}

      <Cartao className="mt-4" titulo={`${lista.length} ${lista.length === 1 ? "produto" : "produtos"}`} icone={Package}>
        <ul className="divide-y divide-borda">
          {lista.map((p) => {
            const doProduto = variantes.data.filter((v) => v.produto_id === p.id);
            const comFotoPropria = doProduto.filter((v) => variantesPendentes.has(v.id) || fotoDe(p.id, v.id));
            const foto = fotoDe(p.id, null);
            const rotulo = doProduto.length === 1 && !comFotoPropria.length ? `${p.nome} (${doProduto[0]?.sku})` : p.nome;
            return (
              <li key={p.id} className="space-y-3 py-4">
                <div className="flex gap-3">
                  <FotoAmpliavel {...miniatura(foto, urlDe)} rotulo={rotulo} />
                  <div className="min-w-0 flex-1">
                    <p className="font-semibold">{p.nome}</p>
                    <p className="text-xs text-suave">{nomeCurtoDoTipo(p.tipo)}{!foto && " · sem foto do produto"}</p>
                    <ul className="mt-1 space-y-0.5 text-xs">
                      {doProduto.map((v) => (
                        <li key={v.id} className="numeros">{v.sku} · {v.nome}{!v.ativa && " · inativa com saldo"}{["aparelho", "acessorio", "chip"].includes(p.tipo) ? ` · ${disponivel(v.id)} na loja` : ""}{["aparelho", "acessorio", "chip"].includes(p.tipo) && <> · <Link href={`/estoque?variante=${v.id}`} className="font-semibold text-acao">onde tem</Link></>}</li>
                      ))}
                    </ul>
                  </div>
                  {configuracao && <EnviarFoto supabaseUrl={configuracao.url} chavePublica={configuracao.chavePublica} organizacao={p.organizacao_id} produto={p.id} variante={null} rotulo={rotulo} />}
                </div>
                {comFotoPropria.length > 0 && (
                  <ul className="grid gap-2 sm:grid-cols-2">
                    {comFotoPropria.map((v) => {
                      const daCor = fotoDe(p.id, v.id);
                      return (
                        <li key={v.id} className="flex items-center gap-2 rounded-xl bg-fundo p-2 text-xs">
                          <FotoAmpliavel {...miniatura(daCor, urlDe)} rotulo={`${v.nome} (${v.sku})`} />
                          <span className="min-w-0 flex-1"><strong>{v.nome}</strong><span className="numeros block text-suave">{v.sku}</span>{!daCor && <span className="block text-aviso">variante sem foto própria</span>}</span>
                          {configuracao && <EnviarFoto supabaseUrl={configuracao.url} chavePublica={configuracao.chavePublica} organizacao={p.organizacao_id} produto={p.id} variante={v.id} rotulo={`${v.nome} (${v.sku})`} />}
                        </li>
                      );
                    })}
                  </ul>
                )}
              </li>
            );
          })}
          {lista.length === 0 && <li className="py-6 text-sm text-suave">Nada encontrado.</li>}
        </ul>
      </Cartao>
    </MoldeReal>
  );
}
