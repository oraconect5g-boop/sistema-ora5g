import { ArrowDownRight, ArrowUpRight, CircleCheck, Info, LoaderCircle, OctagonAlert, Search, TriangleAlert, type LucideIcon } from "lucide-react";
import Form from "next/form";
import Link from "next/link";
import type { ComponentProps, ReactNode } from "react";

import { iniciais, variacao as textoVariacao } from "../lib/formato";
import { BotaoDeEnvio } from "./BotaoDeEnvio";
import { Sparkline } from "./graficos";
import { Holofote } from "./Holofote";

// Componentes visuais básicos (docs/08: KpiCard, Badge, EmptyState, NoPermissionState...).
// Todos funcionam no servidor; os interativos ficam em arquivos com "use client".
// Visual de 10/11/2026 (prints de referência, azul): cartões bem arredondados, ícones em círculo,
// pílulas para filtros, variações e ações, botão redondo de busca.

export function Cartao({ titulo, subtitulo, acao, icone: IconeCartao, children, className = "", id, corpo, nivelDoTitulo = 2 }: {
  titulo?: ReactNode;
  subtitulo?: ReactNode;
  acao?: ReactNode;
  icone?: LucideIcon;
  children: ReactNode;
  className?: string;
  id?: string;
  /** Classes do corpo; por padrão, espaçamento interno do cartão. */
  corpo?: string;
  /** 1 quando o cartão é a página inteira (Minha conta, Sem permissão, o comprovante): o título vira o h1 dela. */
  nivelDoTitulo?: 1 | 2;
}) {
  const espaco = corpo ?? (titulo || acao ? "px-4 pb-4 pt-3 sm:px-6 sm:pb-6" : "p-4 sm:p-6");
  const Titulo = nivelDoTitulo === 1 ? "h1" : "h2";
  return (
    <section id={id} className={`min-w-0 rounded-cartao border border-borda/80 bg-superficie shadow-cartao ${className}`}>
      {(titulo || acao) && (
        // Ação comprida em cartão estreito (celular, coluna lateral) desce para baixo do título, em vez
        // de espremer o subtítulo numa coluna de uma palavra por linha.
        <header className="flex flex-wrap items-start justify-between gap-x-3 gap-y-2 px-4 pt-4 sm:px-6 sm:pt-6">
          <div className="flex min-w-0 flex-[1_1_15rem] items-start gap-3">
            {IconeCartao && (
              <span className="grid size-10 shrink-0 place-items-center rounded-full bg-acao-clara text-acao">
                <IconeCartao aria-hidden className="size-[18px]" />
              </span>
            )}
            <div className="min-w-0">
              {titulo && <Titulo className="text-base font-bold leading-6 tracking-tight">{titulo}</Titulo>}
              {subtitulo && <p className="text-sm text-suave">{subtitulo}</p>}
            </div>
          </div>
          {acao && <div className="max-w-full shrink-0">{acao}</div>}
        </header>
      )}
      <div className={espaco}>{children}</div>
    </section>
  );
}

const TONS = {
  neutro: "bg-slate-100 text-slate-700 ring-slate-200",
  info: "bg-info-clara text-blue-800 ring-blue-200",
  sucesso: "bg-sucesso-clara text-emerald-800 ring-emerald-200",
  aviso: "bg-aviso-clara text-amber-900 ring-amber-200",
  perigo: "bg-perigo-clara text-red-800 ring-red-200",
  marca: "bg-acao-clara text-acao-escura ring-blue-200",
} as const;

const PONTOS = {
  neutro: "bg-slate-400",
  info: "bg-info",
  sucesso: "bg-sucesso",
  aviso: "bg-amber-500",
  perigo: "bg-perigo",
  marca: "bg-acao",
} as const;

export type Tom = keyof typeof TONS;

// quebra: o texto longo vai para a linha de baixo em vez de virar "…" (o selo das Entregas, aceite de 09/12).
export function Selo({ tom = "neutro", children, ponto = false, quebra = false, className = "" }: { tom?: Tom; children: ReactNode; ponto?: boolean; quebra?: boolean; className?: string }) {
  return (
    <span className={`inline-flex max-w-full items-center gap-1.5 px-2.5 text-xs font-semibold ring-1 ring-inset ${quebra ? "rounded-xl py-1" : "rounded-full py-0.5"} ${TONS[tom]} ${className}`}>
      {ponto && <span aria-hidden className={`size-1.5 shrink-0 rounded-full ${PONTOS[tom]}`} />}
      <span className={`min-w-0 ${quebra ? "break-words" : "truncate"}`}>{children}</span>
    </span>
  );
}

const BOTOES = {
  primario: "bg-acao text-white shadow-sm hover:bg-acao-escura",
  secundario: "border border-borda bg-white text-texto hover:border-borda-forte hover:bg-slate-50",
  fantasma: "text-acao hover:bg-acao-clara",
  perigo: "border border-red-200 bg-white text-perigo hover:bg-perigo-clara",
  escuro: "bg-navegacao text-white hover:bg-navegacao-3",
  claro: "bg-white/10 text-white ring-1 ring-inset ring-white/20 hover:bg-white/15",
} as const;

const TAMANHOS = {
  sm: "min-h-9 px-3.5 text-[13px]",
  md: "min-h-11 px-5 text-sm",
  lg: "min-h-12 px-6 text-base",
} as const;

export type VarianteBotao = keyof typeof BOTOES;

export const classeBotao = (variante: VarianteBotao = "primario", tamanho: keyof typeof TAMANHOS = "md", extra = "") =>
  `inline-flex items-center justify-center gap-2 rounded-botao font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${TAMANHOS[tamanho]} ${BOTOES[variante]} ${extra}`;

/**
 * O botão do sistema. Com type="submit" ele é o botão de envio (BotaoDeEnvio): enquanto o formulário está no servidor
 * fica travado e mostra o texto de `enquanto` ("Aguarde…" quando a tela não escolhe outro).
 */
export function Botao({ variante = "primario", tamanho = "md", className = "", enquanto, type = "button", ...props }: ComponentProps<"button"> & {
  variante?: VarianteBotao;
  tamanho?: keyof typeof TAMANHOS;
  /** Só para type="submit": o que o botão mostra enquanto o pedido está no servidor. */
  enquanto?: ReactNode;
}) {
  const classe = classeBotao(variante, tamanho, className);
  if (type === "submit") return <BotaoDeEnvio className={classe} enquanto={enquanto} {...props} />;
  return <button type={type} className={classe} {...props} />;
}

export function BotaoLink({ variante = "primario", tamanho = "md", className = "", ...props }: ComponentProps<typeof Link> & { variante?: VarianteBotao; tamanho?: keyof typeof TAMANHOS }) {
  return <Link className={classeBotao(variante, tamanho, className)} {...props} />;
}

const ICONES_AVISO: Record<Tom, LucideIcon> = {
  neutro: Info,
  info: Info,
  marca: Info,
  sucesso: CircleCheck,
  aviso: TriangleAlert,
  perigo: OctagonAlert,
};

const FUNDOS_AVISO: Record<Tom, string> = {
  neutro: "border-slate-200 bg-slate-50 text-slate-800",
  info: "border-blue-200 bg-info-clara text-blue-950",
  marca: "border-blue-200 bg-acao-clara text-blue-950",
  sucesso: "border-emerald-200 bg-sucesso-clara text-emerald-950",
  aviso: "border-amber-200 bg-aviso-clara text-amber-950",
  perigo: "border-red-200 bg-perigo-clara text-red-950",
};

export function Aviso({ tom = "info", titulo, children, className = "" }: { tom?: Tom; titulo?: ReactNode; children?: ReactNode; className?: string }) {
  const IconeAviso = ICONES_AVISO[tom];
  return (
    <div role="note" className={`flex gap-3 rounded-2xl border px-4 py-3 text-sm ${FUNDOS_AVISO[tom]} ${className}`}>
      <IconeAviso aria-hidden className="mt-0.5 size-[18px] shrink-0 opacity-80" />
      <div className="min-w-0">
        {titulo && <p className="font-semibold">{titulo}</p>}
        {children && <div className={titulo ? "mt-0.5 opacity-90" : ""}>{children}</div>}
      </div>
    </div>
  );
}

export function TituloPagina({ titulo, subtitulo, sobretitulo, acao }: { titulo: string; subtitulo?: ReactNode; sobretitulo?: ReactNode; acao?: ReactNode }) {
  return (
    <div className="mb-5 flex flex-wrap items-end justify-between gap-x-4 gap-y-3 sm:mb-6">
      <div className="min-w-0">
        {sobretitulo && <p className="mb-1 text-xs font-semibold uppercase tracking-[0.14em] text-acao">{sobretitulo}</p>}
        <h1 className="text-2xl font-bold tracking-tight text-texto sm:text-[28px] sm:leading-9">{titulo}</h1>
        {subtitulo && <p className="mt-1 text-sm text-suave">{subtitulo}</p>}
      </div>
      {acao && <div className="flex flex-wrap items-center gap-2">{acao}</div>}
    </div>
  );
}

/** Variação contra um período anterior. `bomQuandoSobe` decide a cor (ex.: desconto subir é ruim). */
export type Variacao = { fracao: number; referencia: string; bomQuandoSobe?: boolean };

export function SeloVariacao({ variacao }: { variacao: Variacao }) {
  const { fracao, referencia, bomQuandoSobe = true } = variacao;
  const neutro = Math.abs(fracao) < 0.0005;
  const bom = neutro ? null : fracao > 0 === bomQuandoSobe;
  const Seta = fracao >= 0 ? ArrowUpRight : ArrowDownRight;
  const cor = bom === null ? "bg-slate-100 text-suave" : bom ? "bg-sucesso-clara text-sucesso" : "bg-perigo-clara text-perigo";
  return (
    <span className="inline-flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
      <span className={`inline-flex items-center gap-0.5 rounded-full px-2 py-0.5 text-xs font-bold ${cor}`}>
        {!neutro && <Seta aria-hidden className="size-3.5" />}
        {textoVariacao(fracao)}
      </span>
      <span className="text-xs text-suave">{referencia}</span>
    </span>
  );
}

const TONS_INDICADOR = {
  neutro: "text-suave",
  bom: "text-sucesso",
  atencao: "text-aviso",
  ruim: "text-perigo",
} as const;

/**
 * Bloco de indicador (KPI): ícone em círculo e, se houver, a ação em pílula no topo; depois rótulo,
 * valor, variação e a tendência recente.
 */
export function Indicador({ rotulo, valor, detalhe, tom = "neutro", icone: IconeIndicador, variacao, tendencia, acao, className = "" }: {
  rotulo: string;
  valor: ReactNode;
  detalhe?: ReactNode;
  tom?: keyof typeof TONS_INDICADOR;
  icone?: LucideIcon;
  variacao?: Variacao;
  tendencia?: readonly number[];
  /** Atalho para a tela do assunto (ex.: "Ver vendas"). */
  acao?: { href: string; rotulo: string };
  className?: string;
}) {
  return (
    <div className={`flex min-w-0 flex-col rounded-cartao border border-borda/80 bg-superficie p-4 shadow-cartao sm:p-5 ${className}`}>
      {acao ? (
        <>
          <div className="mb-3 flex items-center justify-between gap-2">
            {IconeIndicador ? (
              <span className="grid size-10 shrink-0 place-items-center rounded-full bg-acao-clara text-acao">
                <IconeIndicador aria-hidden className="size-[18px]" />
              </span>
            ) : <span />}
            <Link href={acao.href} className="inline-flex min-h-9 items-center whitespace-nowrap rounded-full border border-borda bg-white px-3.5 text-xs font-semibold text-texto hover:border-borda-forte hover:bg-slate-50">
              {acao.rotulo}
            </Link>
          </div>
          <p className="text-[13px] font-medium text-suave">{rotulo}</p>
        </>
      ) : (
        // Sem ação: ícone ao lado do rótulo, para o cartão não crescer à toa no celular.
        <div className="flex items-start gap-2.5">
          {IconeIndicador && (
            <span className="grid size-8 shrink-0 place-items-center rounded-full bg-acao-clara text-acao sm:size-9">
              <IconeIndicador aria-hidden className="size-4" />
            </span>
          )}
          <p className="min-w-0 pt-1.5 text-[13px] font-medium leading-tight text-suave sm:pt-2">{rotulo}</p>
        </div>
      )}
      <p className={`${acao ? "mt-0.5" : "mt-2"} break-words text-xl font-extrabold leading-tight tracking-tight sm:text-[26px]`}>{valor}</p>
      {variacao && <div className="mt-1.5"><SeloVariacao variacao={variacao} /></div>}
      {detalhe && <p className={`mt-1 text-[13px] font-medium ${TONS_INDICADOR[tom]}`}>{detalhe}</p>}
      {tendencia && tendencia.length > 1 && (
        <div className="mt-auto pt-3">
          <Sparkline valores={tendencia} rotulo={`Tendência de ${rotulo.toLowerCase()}`} />
        </div>
      )}
    </div>
  );
}

/** Barra de progresso. Em "meta" a cor indica a situação; nas demais é só identidade. */
export function Progresso({ valor, rotulo, tom = "meta", grossura = "h-2" }: {
  valor: number;
  rotulo: string;
  tom?: "meta" | "marca" | "info" | "neutro";
  grossura?: string;
}) {
  const largura = Math.max(0, Math.min(100, valor));
  const cor =
    tom === "marca" ? "bg-serie-1"
      : tom === "info" ? "bg-serie-2"
        : tom === "neutro" ? "bg-slate-400"
          : valor >= 100 ? "bg-sucesso" : valor >= 80 ? "bg-serie-1" : "bg-amber-500";
  return (
    <div role="progressbar" aria-label={rotulo} aria-valuenow={Math.round(valor)} aria-valuemin={0} aria-valuemax={100} className={`w-full overflow-hidden rounded-full bg-grade ${grossura}`}>
      <div className={`h-full rounded-full ${cor}`} style={{ width: `${largura}%` }} />
    </div>
  );
}

/**
 * Aviso do celular de que a tabela continua à direita. Toda tabela do sistema tem no mínimo 30rem, mais que a tela de um
 * celular em pé: sem o aviso, as colunas de fora (o valor da venda, a margem) ficavam escondidas sem sinal (aceite de 09/12).
 */
export function DicaDeRolagem() {
  return <p aria-hidden className="pb-2 text-xs text-suave sm:hidden">Deslize a tabela para o lado para ver todas as colunas →</p>;
}

export function Tabela({ colunas, children, legenda, minimo = "min-w-[34rem]", alinharDireita = [] }: {
  colunas: string[];
  children: ReactNode;
  legenda: string;
  minimo?: string;
  alinharDireita?: number[];
}) {
  return (
    <div>
      <DicaDeRolagem />
      <div role="region" aria-label={legenda} tabIndex={0} className="-mx-4 overflow-x-auto sm:-mx-5">
        <table className={`w-full text-left text-sm ${minimo}`}>
          <caption className="sr-only">{legenda}</caption>
          <thead>
            <tr className="border-y border-borda bg-fundo/60 text-xs font-semibold text-suave">
              {colunas.map((c, i) => (
                <th key={c} scope="col" className={`px-4 py-2.5 font-semibold sm:px-5 ${alinharDireita.includes(i) ? "text-right" : ""}`}>{c}</th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-borda">{children}</tbody>
        </table>
      </div>
    </div>
  );
}

export function Celula({ children, className = "" }: { children?: ReactNode; className?: string }) {
  return <td className={`px-4 py-3.5 align-middle sm:px-5 ${className}`}>{children}</td>;
}

export function EstadoVazio({ titulo, children, icone: IconeVazio = Info, acao, nivelDoTitulo }: {
  titulo: string; children?: ReactNode; icone?: LucideIcon; acao?: ReactNode;
  /** 1 quando o aviso é a página inteira (a loja online fora do ar): o título vira o h1 dela. */
  nivelDoTitulo?: 1;
}) {
  const Titulo = nivelDoTitulo === 1 ? "h1" : "p";
  return (
    <div className="rounded-cartao border border-dashed border-borda-forte bg-white/60 px-6 py-10 text-center">
      <span className="mx-auto grid size-11 place-items-center rounded-full bg-slate-100 text-suave">
        <IconeVazio aria-hidden className="size-5" />
      </span>
      <Titulo className="mt-3 font-semibold">{titulo}</Titulo>
      {children && <div className="mx-auto mt-1 max-w-md text-sm text-suave">{children}</div>}
      {acao && <div className="mt-4 flex justify-center">{acao}</div>}
    </div>
  );
}

const CORES_AVATAR = ["bg-blue-100 text-blue-800", "bg-teal-100 text-teal-800", "bg-orange-100 text-orange-800", "bg-violet-100 text-violet-800", "bg-amber-100 text-amber-900", "bg-pink-100 text-pink-800"];

export function Avatar({ nome, tamanho = "size-9 text-sm", className = "" }: { nome: string; tamanho?: string; className?: string }) {
  const indice = [...nome].reduce((s, c) => s + c.charCodeAt(0), 0) % CORES_AVATAR.length;
  return (
    <span aria-hidden className={`grid shrink-0 place-items-center rounded-full font-semibold ${CORES_AVATAR[indice]} ${tamanho} ${className}`}>
      {iniciais(nome)}
    </span>
  );
}

/** Etapas de um fluxo (OS, importação, venda). `atual` começa em 0. */
export function Etapas({ etapas, atual, rotulo }: { etapas: readonly string[]; atual: number; rotulo: string }) {
  return (
    <ol aria-label={rotulo} className="flex w-full items-center">
      {etapas.map((etapa, i) => {
        const feita = i < atual;
        const corrente = i === atual;
        return (
          <li key={etapa} className="flex min-w-0 flex-1 items-center last:flex-none" aria-current={corrente ? "step" : undefined}>
            <span
              title={etapa}
              className={`grid size-6 shrink-0 place-items-center rounded-full text-[11px] font-bold ${feita ? "bg-acao text-white" : corrente ? "bg-white text-acao ring-2 ring-acao" : "bg-slate-100 text-suave"}`}
            >
              {feita ? "✓" : i + 1}
              <span className="sr-only">{` ${etapa}${feita ? " (feita)" : corrente ? " (atual)" : ""}`}</span>
            </span>
            {i < etapas.length - 1 && <span aria-hidden className={`mx-1 h-0.5 flex-1 rounded-full ${feita ? "bg-acao" : "bg-slate-200"}`} />}
          </li>
        );
      })}
    </ol>
  );
}

/**
 * Lista de pares rótulo/valor (resumos e comprovantes). Rótulo e valor dividem a largura por igual, cada um até caber numa
 * linha: um valor comprido quebra sem espremer os rótulos (antes, o cliente com o WhatsApp, na OS, empurrava os rótulos para
 * baixo dele) e não toma a vez deles (aceite de 09/12). O rótulo nunca fica mais estreito que a sua maior palavra (no
 * celular, até 12rem, por causa dos nomes digitados sem espaço).
 */
export function ListaDados({ itens, className = "" }: { itens: readonly (readonly [ReactNode, ReactNode])[]; className?: string }) {
  return (
    <dl className={`grid grid-cols-[auto_auto] gap-x-4 gap-y-2 text-sm ${className}`}>
      {itens.map(([rotulo, valor], i) => (
        <div key={i} className="contents">
          <dt className="break-words text-suave max-sm:max-w-48">{rotulo}</dt>
          <dd className="numeros text-right font-medium wrap-anywhere">{valor}</dd>
        </div>
      ))}
    </dl>
  );
}

/** Filtro em botões (links): funciona sem JavaScript e o endereço pode ser compartilhado. */
// Os filtros abrem a mesma tela com outro recorte: carregam no toque, sem pré-carga (VEL-h). Antes, cada opção à vista
// pré-carregava a tela (a rede, com o filtro de 14 lojas, pré-carregava 14 vezes a mesma tela a cada abertura).
// As opções quebram em linhas em qualquer tela. No celular, era uma faixa que rolava sem barra, e a opção que não cabia
// sumia sem sinal: as OS "Encerradas", os registros de "Caixas", o mês escolhido no fechamento (aceite de 09/12).
/**
 * Guias em pílulas. Com `holofote` (M15, só onde a tela pede: Guias e CabecalhoConnect), um enfeite corre até a guia acesa,
 * por baixo do rótulo, e as pílulas têm 44px de altura (alvo de toque); os links, o aria-current, a ordem, o foco e a quebra
 * de linha são os mesmos. Sem a opção, a marcação não muda.
 */
export function FiltroSegmentado({ opcoes, rotulo, holofote = false }: { opcoes: readonly { href: string; rotulo: string; ativo: boolean; contagem?: number }[]; rotulo: string; holofote?: boolean }) {
  const guias = (
    <nav aria-label={rotulo}>
      <ul className="flex flex-wrap gap-2">
        {opcoes.map((o) => {
          const conteudo = (
            <>
              {o.rotulo}
              {o.contagem !== undefined && <span className={`numeros rounded-full px-1.5 text-[11px] ${o.ativo ? "bg-white/15 text-white" : "bg-slate-100 text-suave"}`}>{o.contagem}</span>}
            </>
          );
          return (
            <li key={o.href}>
              <Link
                href={o.href}
                prefetch={false}
                scroll={false}
                aria-current={o.ativo ? "true" : undefined}
                className={`flex ${holofote ? "min-h-11" : "min-h-10"} items-center gap-2 whitespace-nowrap rounded-full border px-4 text-[13px] font-semibold transition ${o.ativo ? "border-navegacao bg-navegacao text-white" : "border-borda bg-white text-texto hover:border-borda-forte"}`}
              >
                {holofote ? <span className="ora-holofote-rotulo flex items-center gap-2">{conteudo}</span> : conteudo}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
  if (!holofote) return guias;
  return (
    <div className="relative isolate">
      {guias}
      <Holofote grupo={rotulo} ativa={opcoes.find((o) => o.ativo)?.href ?? null} />
    </div>
  );
}

/**
 * Campo de busca que envia por GET. Com o next/form a busca troca só o endereço, sem recarregar a página: o que está na
 * tela fica até o resultado chegar e o botão gira enquanto isso. Sem JavaScript continua um formulário GET comum.
 * A chave do campo devolve a ele o termo que o servidor usou (um link que limpa o filtro também limpa o campo).
 */
export function FormBusca({ acao, nome = "busca", valor, rotulo, dica, ocultos = {} }: {
  acao: string;
  nome?: string;
  valor?: string;
  rotulo: string;
  dica: string;
  ocultos?: Record<string, string | undefined>;
}) {
  return (
    <Form action={acao} prefetch={false} role="search" className="flex min-w-0 flex-1 gap-2 sm:max-w-md">
      {Object.entries(ocultos).map(([k, v]) => (v ? <input key={k} type="hidden" name={k} value={v} /> : null))}
      <label className="sr-only" htmlFor={`campo-${nome}`}>{rotulo}</label>
      <input key={valor ?? ""} id={`campo-${nome}`} name={nome} defaultValue={valor} placeholder={dica} autoComplete="off" className="min-h-11 min-w-0 flex-1 rounded-full border border-borda bg-white px-4 text-sm outline-none focus:border-acao focus:ring-2 focus:ring-acao/20" />
      <BotaoDeEnvio aria-label="Buscar" title="Buscar" enquanto={<LoaderCircle aria-hidden className="size-5 animate-spin" />} className="grid size-11 shrink-0 place-items-center rounded-full bg-acao text-white transition-colors hover:bg-acao-escura disabled:cursor-not-allowed disabled:opacity-70">
        <Search aria-hidden className="size-5" />
      </BotaoDeEnvio>
    </Form>
  );
}
