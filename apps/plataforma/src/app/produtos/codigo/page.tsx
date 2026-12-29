import { ArrowLeft, Barcode, ScanLine, ShieldAlert } from "lucide-react";
import type { Metadata } from "next";
import Form from "next/form";
import Link from "next/link";

import { LerCodigo } from "../../../componentes/LerCodigo";
import { MoldeReal } from "../../../componentes/MoldeReal";
import { Aviso, Botao, Cartao, TituloPagina } from "../../../componentes/ui";
import { permite } from "../../../lib/acesso/molde";
import { FalhaDoServico, obterSessao } from "../../../lib/acesso/sessao";
import { buscarNoCatalogo, termoDaBusca } from "../../../lib/catalogo/busca";
import { ERROS_DO_CADASTRO } from "../../../lib/catalogo/cadastro";
import { COLUNAS_DA_EMBALAGEM, codigoExatoDaEmbalagem, ehCodigoDeBarras, organizacaoDaUnidade, podeLigarEmbalagem, type VarianteDaEmbalagem } from "../../../lib/catalogo/codigos";
import { chaveDoCatalogo, textoDoParametro, type ValorDeParametro } from "../../../lib/parametros";
import { campo } from "../formulario";
import { ligarCodigoDaEmbalagem } from "./acoes";

export const metadata: Metadata = { title: "Ligar código de barras" };
export const dynamic = "force-dynamic";

const LIMITE_DA_BUSCA = 40;
const NA_TELA = 20;

// ORA-POS-016: o código que a câmera leu e o catálogo não conhece é ligado a um produto uma vez; depois a câmera acha. Quem gere
// o catálogo (dono e administrador) lê, busca o produto pelo nome e liga, um atrás do outro. O mesmo produto aceita vários
// códigos (capinhas e películas de fornecedores diferentes no mesmo SKU).
export default async function LigarCodigo({ searchParams }: {
  searchParams: Promise<{ codigo?: ValorDeParametro; q?: ValorDeParametro; ligado?: ValorDeParametro; erro?: ValorDeParametro }>;
}) {
  const parametros = await searchParams;
  const lido = textoDoParametro(parametros.codigo) ?? "";
  const codigo = ehCodigoDeBarras(lido) ? lido : null;
  const ligado = textoDoParametro(parametros.ligado);
  const erro = chaveDoCatalogo(ERROS_DO_CADASTRO, parametros.erro) ?? (lido && !codigo ? "codigo_barras" : undefined);
  const busca = termoDaBusca(textoDoParametro(parametros.q));
  const sessao = await obterSessao({ exigirLoja: true });
  const { supabase, situacao } = sessao;
  if (!permite(sessao, "catalogo.gerir")) {
    return (
      <MoldeReal sessao={sessao}>
        <Cartao nivelDoTitulo={1} titulo="Sem permissão" icone={ShieldAlert}>
          <p className="text-sm text-suave">Só o dono e o administrador ligam um código de barras a um produto.</p>
        </Cartao>
      </MoldeReal>
    );
  }

  const unidade = situacao.unidade_id as string;
  const organizacao = await organizacaoDaUnidade(supabase, unidade);
  const numero = codigo ?? (ehCodigoDeBarras(ligado) ? ligado : null);
  const exato = numero ? await codigoExatoDaEmbalagem(supabase, organizacao, numero) : null;
  const dono = exato && "variante" in exato ? exato.variante : undefined;
  const procurar = codigo !== null && exato?.estado === "ausente" && busca !== "";
  const achados = procurar ? await buscarNoCatalogo(supabase, busca, { limite: LIMITE_DA_BUSCA, organizacao, unidadeDosImeis: null }) : null;
  const ids = achados?.variantes ?? [];
  const [variantes, saldos] = await Promise.all([
    ids.length ? supabase.from("variantes").select(COLUNAS_DA_EMBALAGEM).eq("organizacao_id", organizacao).in("id", ids).order("nome") : Promise.resolve({ data: [], error: null }),
    ids.length ? supabase.from("estoque_saldos").select("variante_id, quantidade, reservado").eq("unidade_id", unidade).in("variante_id", ids)
      : Promise.resolve({ data: [], error: null }),
  ]);
  if (variantes.error || saldos.error) throw new FalhaDoServico("codigo_de_barras");
  const quantidades = new Map(saldos.data.map(s => [s.variante_id, { fisico: Number(s.quantidade), livre: Number(s.quantidade) - Number(s.reservado) }]));
  const nestaLoja = (id: string) => quantidades.get(id) ?? { fisico: 0, livre: 0 };
  const opcoes = (variantes.data as unknown as VarianteDaEmbalagem[]).filter(podeLigarEmbalagem)
    .sort((a,b) => Number(nestaLoja(b.id).livre > 0) - Number(nestaLoja(a.id).livre > 0)).slice(0, NA_TELA);

  return (
    <MoldeReal sessao={sessao}>
      <TituloPagina titulo="Ligar código de barras" subtitulo="Leia a embalagem de uma unidade vendável. Escolha a variação correta; o código identifica o produto, não garante estoque nem preço na loja."
        acao={<Link href="/vender" prefetch={false} className="inline-flex min-h-11 items-center gap-1 text-sm font-semibold text-acao"><ArrowLeft aria-hidden className="size-4" /> Voltar ao Vender</Link>} />
      {erro && <Aviso tom="perigo">{ERROS_DO_CADASTRO[erro]}</Aviso>}
      {!codigo && dono && exato?.estado === "encontrado" && <Aviso tom="sucesso">{`Código ${ligado} ligado a ${dono.nome} (${dono.sku}). Leia o próximo.`}</Aviso>}

      <Cartao titulo="1. Leia o código" icone={ScanLine}>
        <Form action="/produtos/codigo" prefetch={false} className="flex flex-wrap items-end gap-2">
          <label className="min-w-0 grow basis-56 text-sm font-medium">Código de barras<input key={lido} id="codigo-da-embalagem" name="codigo" defaultValue={lido} inputMode="numeric" required className={campo} autoComplete="off" /></label>
          <LerCodigo alvo="codigo-da-embalagem" />
          <Botao type="submit" enquanto="Conferindo…">Conferir</Botao>
        </Form>
      </Cartao>

      {exato?.estado === "conflito" && <Aviso tom="perigo">Código em conflito entre variações. Não ligue nem venda pelo código até resolver o cadastro.</Aviso>}
      {exato?.estado === "inativo" && <Aviso tom="aviso">O código já existe, mas a variação não é vendável. Não ligue a outro produto.</Aviso>}
      {codigo && dono && exato?.estado === "encontrado" && <Aviso tom="info">{`O código ${codigo} já está em ${dono.nome} (${dono.sku}).`}</Aviso>}
      {codigo && exato?.estado === "ausente" && (
        <Cartao titulo="2. Escolha o produto" subtitulo={`Código ${codigo}`} icone={Barcode}>
          <Form action="/produtos/codigo" prefetch={false} className="flex flex-wrap items-end gap-2" role="search">
            <input type="hidden" name="codigo" value={codigo} />
            <label className="min-w-0 grow basis-56 text-sm font-medium">Nome ou código do produto<input key={busca} name="q" defaultValue={busca} required className={campo} autoComplete="off" /></label>
            <Botao type="submit" enquanto="Buscando…">Buscar</Botao>
          </Form>
          {procurar && opcoes.length === 0 && <p className="mt-3 text-sm text-suave">Nenhum produto com este nome.</p>}
          <ul className="mt-3 divide-y divide-borda">
            {opcoes.map((v) => (
              <li key={v.id} className="flex flex-wrap items-center gap-2 py-2 text-sm">
                <div className="min-w-0 flex-1">
                  <p className="font-semibold">{v.nome}</p>
                  <p className="numeros text-xs text-suave">{`${v.sku} · ${nestaLoja(v.id).fisico} físico · ${nestaLoja(v.id).livre} livre nesta loja${v.codigo_barras ? ` · já tem o código ${v.codigo_barras}` : ""}`}</p>
                </div>
                <form action={ligarCodigoDaEmbalagem}>
                  <input type="hidden" name="codigo" value={codigo} /><input type="hidden" name="variante" value={v.id} /><input type="hidden" name="q" value={busca} />
                  <input type="hidden" name="unidade" value={unidade} />
                  <label className="flex items-center gap-2 text-xs"><input type="checkbox" name="unidade_vendavel" value="sim" required /> Confirmo uma unidade vendável, não caixa/pack</label>
                  <Botao type="submit" tamanho="sm" enquanto="Ligando…" aria-label={`Ligar o código a ${v.nome}`}>Ligar</Botao>
                </form>
              </li>
            ))}
          </ul>
          {(achados?.cortada || variantes.data.length > NA_TELA) && <p className="mt-2 text-xs text-suave">Há mais produtos com este nome: escreva mais para refinar.</p>}
        </Cartao>
      )}
    </MoldeReal>
  );
}
