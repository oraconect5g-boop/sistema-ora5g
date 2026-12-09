import { randomUUID } from "node:crypto";

import { BookOpenText, CircleCheck, CircleX, FlaskConical, Gauge, History, Lightbulb, NotebookPen, ShieldCheck, SlidersHorizontal } from "lucide-react";

import { CASOS_DE_ATAQUE } from "@ora5g/dominio/integracoes/ia/avaliacao";
import { FUNCOES_DA_IA, NOMES_DAS_FUNCOES, type AjusteDaFuncao, type FuncaoDaIa } from "@ora5g/dominio/integracoes/ia/funcoes";
import { ESFORCOS, MODELOS_DA_IA, NOMES_DOS_MODELOS, PRECOS } from "@ora5g/dominio/integracoes/ia/precos";

import { BarrasHorizontais, Colunas, Medidor } from "../../componentes/graficos";
import { Aviso, Botao, Cartao, EstadoVazio, ListaDados, Progresso, Selo } from "../../componentes/ui";
import { agora } from "../../lib/formato";
import {
  custoPorDiaDoMes, dolares, dolaresDeCentavos, emAndamento, LINHAS_NOVAS_DA_BASE, NOMES_DOS_ESFORCOS, orcamentoNoCampo, PERIODOS_DA_ANALISE, percentualUsado,
  rotuloDaFonte, SITUACOES_DO_PEDIDO, type AvaliacaoNaTela, type BaseNaTela, type NumeroComFonte, type Orcamento, type PedidoDeAnalise, type Rascunho,
} from "../../lib/ia/regras";
import { momento } from "../../lib/integracoes/central";
import { ajustar, aprovarRascunho, pedirAnalise, pedirAvaliacao, salvarBase } from "./acoes";

// Os cartões da tela /ia (ADR-031). Cada formulário chama uma ação de ./acoes (o banco confere a permissão de novo); os
// números e os textos vêm de public.ia_painel. A IA só sugere: aqui nada envia mensagem, muda preço, campanha ou meta.

const campo = "mt-1 min-h-11 w-full rounded-botao border border-borda bg-white px-3 text-sm outline-none focus:border-acao focus:ring-2 focus:ring-acao/20";
const rotulo = "block text-sm font-medium";
const chaveDoFormulario = () => <input type="hidden" name="chave" value={`form:${randomUUID()}`} />;
const porMilhao = (nanoPorToken: number) => dolares(nanoPorToken * 1_000_000);

function SeloDaSituacao({ situacao }: { situacao: keyof typeof SITUACOES_DO_PEDIDO }) {
  const s = SITUACOES_DO_PEDIDO[situacao];
  return <Selo tom={s.tom} ponto>{s.texto}</Selo>;
}

// ---------------------------------------------------------------------------------------------------------------------
// O orçamento do mês (só o Dono): consumo, reservas, a medida contra o orçamento, o custo por dia e por função
// ---------------------------------------------------------------------------------------------------------------------
export function CartaoDoOrcamento({ orcamento, retencaoDias }: { orcamento: Orcamento; retencaoDias: number }) {
  const usado = percentualUsado(orcamento);
  const dias = custoPorDiaDoMes(orcamento.porDia, agora());
  return (
    <Cartao id="orcamento" titulo="Orçamento da IA no mês" subtitulo="A Anthropic cobra em dólar; o consumo é estimado pela tabela de preços de cada chamada." icone={Gauge} className="scroll-mt-24">
      {/* Base de 14rem: no celular, o aviso (ou o medidor) e a lista não cabem lado a lado, e a lista desce para usar o cartão
          todo; antes, com 122 px, os valores saíam uma letra por linha (aceite de 09/12). */}
      <div className="flex flex-wrap items-center gap-4">
        {usado === null
          ? <Aviso tom="aviso" className="min-w-0 flex-[1_1_14rem]">Sem orçamento definido: nenhum pedido vai à IA até o Dono definir o valor do mês em Ajustes.</Aviso>
          : <Medidor percentual={usado} rotulo="Orçamento do mês usado" detalhe="do mês" tom={usado >= 80 ? "aviso" : "marca"} />}
        <ListaDados className="min-w-0 flex-[1_1_14rem]" itens={[
          ["Orçamento", orcamento.orcamentoCentavos === null ? "não definido" : dolaresDeCentavos(orcamento.orcamentoCentavos)],
          ["Consumido", dolares(orcamento.consumoNano)],
          ["Reservado agora", dolares(orcamento.reservadoNano)],
          ["Guarda dos textos", `${retencaoDias} dias`],
        ]} />
      </div>
      {usado !== null && usado >= 80 && (
        <Aviso tom={usado >= 100 ? "perigo" : "aviso"} className="mt-3">
          {usado >= 100 ? "O orçamento do mês acabou: a IA não aceita pedidos até o mês virar ou o Dono aumentar o valor." : "O mês já usou 80% ou mais do orçamento: o sino avisa o Dono."}
        </Aviso>
      )}
      <div className="mt-4">
        <p className="mb-2 text-sm font-semibold">Custo por dia</p>
        <Colunas dados={dias.map((d) => ({ rotulo: d.dia.slice(8), valor: d.custoNano }))} formatar={dolares} formatarEixo={dolares} nomeSerie="Custo por dia (US$)" altura={150} cadaRotulo={5} />
      </div>
      <div className="mt-4">
        <p className="mb-2 text-sm font-semibold">Por função</p>
        {orcamento.porFuncao.length === 0
          ? <p className="text-sm text-suave">Nenhuma chamada à IA neste mês.</p>
          : <BarrasHorizontais
              dados={orcamento.porFuncao.map((f) => ({
                rotulo: NOMES_DAS_FUNCOES[f.funcao as keyof typeof NOMES_DAS_FUNCOES] ?? f.funcao, valor: f.custoNano, detalhe: `${f.chamadas} ${f.chamadas === 1 ? "chamada" : "chamadas"}`,
              }))}
              formatar={dolares} nomeSerie="Custo no mês (US$)" />}
      </div>
    </Cartao>
  );
}

// ---------------------------------------------------------------------------------------------------------------------
// Os ajustes (só o Dono): orçamento, guarda e cada função (ligada, modelo e esforço)
// ---------------------------------------------------------------------------------------------------------------------
export function CartaoDosAjustes({ orcamentoCentavos, retencaoDias, funcoes }: { orcamentoCentavos: number | null; retencaoDias: number; funcoes: Record<FuncaoDaIa, AjusteDaFuncao> }) {
  return (
    <Cartao id="ajustes" titulo="Ajustes" subtitulo="Só o Dono. Tudo começa desligado; sem orçamento, nada vai à IA." icone={SlidersHorizontal} className="scroll-mt-24">
      <form action={ajustar} className="grid gap-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <label className={rotulo}>Orçamento do mês (US$)
            <input name="orcamento" inputMode="decimal" defaultValue={orcamentoNoCampo(orcamentoCentavos)} placeholder="ex.: 20,00" maxLength={12} className={campo} />
          </label>
          <label className={rotulo}>Guarda dos textos (dias)
            <input name="retencao" type="number" min={1} max={365} required defaultValue={retencaoDias} className={campo} />
          </label>
        </div>
        <p className="text-xs text-suave">Vazio: sem orçamento, e nada sai. Depois dos dias de guarda, o texto dos pedidos é apagado; fica só quem pediu, quando, o modelo e o custo.</p>
        {FUNCOES_DA_IA.map((f) => <AjusteDeUmaFuncao key={f} funcao={f} ajuste={funcoes[f]} />)}
        <p className="text-xs text-suave">
          A avaliação com os casos de ataque usa o modelo e o esforço da sugestão. Preço por milhão de tokens (entrada / saída):{" "}
          {MODELOS_DA_IA.map((m) => `${NOMES_DOS_MODELOS[m]} ${porMilhao(PRECOS[m].entrada)} / ${porMilhao(PRECOS[m].saida)}`).join("; ")}.
        </p>
        <div><Botao type="submit" enquanto="Gravando…"><SlidersHorizontal aria-hidden className="size-4" /> Gravar ajustes</Botao></div>
      </form>
    </Cartao>
  );
}

function AjusteDeUmaFuncao({ funcao, ajuste }: { funcao: FuncaoDaIa; ajuste: AjusteDaFuncao }) {
  return (
    <fieldset className="rounded-xl border border-borda/70 p-3">
      <legend className="px-1 text-sm font-semibold">{NOMES_DAS_FUNCOES[funcao]}</legend>
      <label className="flex min-h-11 items-center gap-2 text-sm">
        <input type="checkbox" name={`${funcao}_ligada`} value="sim" defaultChecked={ajuste.ligada} className="size-5 accent-acao" /> Ligada
      </label>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className={rotulo}>Modelo
          <select name={`${funcao}_modelo`} defaultValue={ajuste.modelo} className={campo}>
            {MODELOS_DA_IA.map((m) => <option key={m} value={m}>{NOMES_DOS_MODELOS[m]}</option>)}
          </select>
        </label>
        <label className={rotulo}>Esforço
          <select name={`${funcao}_esforco`} defaultValue={ajuste.esforco} className={campo}>
            {ESFORCOS.map((e) => <option key={e} value={e}>{NOMES_DOS_ESFORCOS[e]}</option>)}
          </select>
        </label>
      </div>
    </fieldset>
  );
}

// ---------------------------------------------------------------------------------------------------------------------
// A base de conhecimento (Dono e gerência): as políticas e as perguntas frequentes, em versões
// ---------------------------------------------------------------------------------------------------------------------
export function CartaoDaBase({ base, versoes }: { base: BaseNaTela | null; versoes: readonly { versao: number; criadaEm: string; criadaPor: string | null }[] }) {
  const perguntas = [...(base?.perguntas ?? []), ...Array.from({ length: LINHAS_NOVAS_DA_BASE }, () => ({ pergunta: "", resposta: "" }))];
  return (
    <Cartao
      id="base" titulo="Base de conhecimento" icone={BookOpenText} className="scroll-mt-24"
      subtitulo="O que a IA pode afirmar ao cliente: preços e descontos só da lista de produtos e daqui. Cada gravação é uma versão nova."
    >
      <form action={salvarBase} className="grid gap-3">
        <label className={rotulo}>Políticas da loja
          <textarea
            name="politicas" rows={6} maxLength={20_000} defaultValue={base?.politicas ?? ""} className={`${campo} py-2`}
            placeholder="Formas de pagamento, prazo de troca, garantia, descontos que a loja permite…"
          />
        </label>
        <p className="text-sm font-semibold">Perguntas frequentes</p>
        <ol className="grid gap-3">
          {perguntas.map((p, i) => (
            <li key={i} className="grid gap-2 rounded-xl border border-borda/70 p-3">
              <label className={rotulo}>{`Pergunta ${i + 1}`}
                <input name={`pergunta_${i}`} maxLength={300} defaultValue={p.pergunta} className={campo} />
              </label>
              <label className={rotulo}>Resposta
                <textarea name={`resposta_${i}`} rows={2} maxLength={2_000} defaultValue={p.resposta} className={`${campo} py-2`} />
              </label>
            </li>
          ))}
        </ol>
        <p className="text-xs text-suave">Para tirar uma pergunta, deixe a pergunta e a resposta vazias. Não escreva dado de cliente aqui.</p>
        <div><Botao type="submit" enquanto="Gravando…"><NotebookPen aria-hidden className="size-4" /> Gravar nova versão</Botao></div>
      </form>
      {versoes.length > 0 && (
        <div className="mt-4">
          <p className="flex items-center gap-1.5 text-sm font-semibold"><History aria-hidden className="size-4" /> Versões recentes</p>
          <ul className="mt-1 text-sm text-suave">
            {versoes.map((v) => <li key={v.versao}>{`Versão ${v.versao} · ${momento(v.criadaEm)}${v.criadaPor ? ` · ${v.criadaPor}` : ""}`}</li>)}
          </ul>
        </div>
      )}
    </Cartao>
  );
}

// ---------------------------------------------------------------------------------------------------------------------
// As análises (Dono e gerência): o resumo verificável e as recomendações, com a fonte de cada número
// ---------------------------------------------------------------------------------------------------------------------
export function CartaoDasAnalises({ escopo, funcoes, pedidos, rascunhos }: {
  escopo: string; funcoes: Record<FuncaoDaIa, AjusteDaFuncao>; pedidos: readonly PedidoDeAnalise[]; rascunhos: readonly Rascunho[];
}) {
  const aprovados = new Set(rascunhos.map((r) => `${r.pedido}:${r.indice}`));
  return (
    <Cartao
      id="analises" titulo="Resumo e recomendações" icone={Lightbulb} className="scroll-mt-24 lg:col-span-2"
      subtitulo={`Com os números de vendas já somados pelo sistema (${escopo}), sem cliente nem vendedor. Cada número da resposta é conferido contra os dados.`}
    >
      <div className="grid gap-3 sm:grid-cols-2">
        {(["resumo", "recomendacao"] as const).map((f) => (
          <form key={f} action={pedirAnalise} className="grid gap-2 rounded-xl border border-borda/70 p-3">
            <input type="hidden" name="funcao" value={f} />
            {chaveDoFormulario()}
            <p className="text-sm font-semibold">{NOMES_DAS_FUNCOES[f]}</p>
            <label className={rotulo}>Período
              <select name="periodo" defaultValue="7" className={campo}>
                {Object.entries(PERIODOS_DA_ANALISE).map(([valor, p]) => <option key={valor} value={valor}>{p.rotulo}</option>)}
              </select>
            </label>
            {!funcoes[f].ligada && <p className="text-xs text-aviso">Desligada: o Dono liga em Ajustes.</p>}
            <div><Botao type="submit" variante="secundario" enquanto="Pedindo…">Pedir à IA</Botao></div>
          </form>
        ))}
      </div>

      {pedidos.length === 0
        ? <div className="mt-4"><EstadoVazio titulo="Nenhuma análise pedida ainda" icone={Lightbulb}>O resultado aparece aqui em instantes, com a fonte de cada número.</EstadoVazio></div>
        : <ul className="mt-4 grid gap-3">{pedidos.map((p) => <li key={p.id}><ResultadoDaAnalise pedido={p} aprovados={aprovados} /></li>)}</ul>}

      <div id="rascunhos" className="mt-4 scroll-mt-24">
        <p className="text-sm font-semibold">Rascunhos aprovados</p>
        {rascunhos.length === 0
          ? <p className="text-sm text-suave">Nenhum. Aprovar uma recomendação cria só o rascunho: nada muda em campanha, meta, preço ou comissão.</p>
          : (
            <ul className="mt-1 divide-y divide-borda/70 rounded-xl border border-borda/70">
              {rascunhos.map((r) => (
                <li key={r.id} className="px-3 py-2 text-sm">
                  <span className="flex flex-wrap items-center gap-2"><Selo tom="marca">{r.tipo === "meta" ? "Meta" : "Campanha"}</Selo><span className="font-medium">{r.titulo}</span></span>
                  {r.descricao && <p className="text-suave">{r.descricao}</p>}
                  <p className="text-xs text-suave">{`${r.loja ?? "Loja"} · aprovado em ${momento(r.aprovadoEm)}${r.aprovadoPor ? ` por ${r.aprovadoPor}` : ""} · leve ao fluxo normal (Preços e campanhas, ou Metas)`}</p>
                </li>
              ))}
            </ul>
          )}
      </div>
    </Cartao>
  );
}

function Fontes({ numeros, contexto }: { numeros: readonly NumeroComFonte[]; contexto: unknown }) {
  const comFonte = numeros.filter((n) => n.fonte !== null);
  if (comFonte.length === 0) return null;
  return (
    <details className="mt-2 rounded-lg bg-fundo px-3 py-2 text-xs">
      <summary className="cursor-pointer font-semibold text-acao">De onde vem cada número</summary>
      <ul className="mt-1 space-y-0.5">
        {comFonte.map((n, i) => <li key={`${n.trecho}-${i}`}><span className="numeros font-semibold">{n.trecho}</span>{` → ${rotuloDaFonte(n.fonte ?? "", contexto)}`}</li>)}
      </ul>
    </details>
  );
}

function ResultadoDaAnalise({ pedido: p, aprovados }: { pedido: PedidoDeAnalise; aprovados: ReadonlySet<string> }) {
  const periodo = typeof (p.contexto as { periodo?: unknown } | null)?.periodo === "string" ? (p.contexto as { periodo: string }).periodo : null;
  return (
    <article className="rounded-xl border border-borda/70 p-3">
      <header className="flex flex-wrap items-center gap-2">
        <span className="text-sm font-semibold">{NOMES_DAS_FUNCOES[p.funcao]}</span>
        <SeloDaSituacao situacao={p.situacao} />
        <span className="text-xs text-suave">{`${momento(p.pedidoEm)}${periodo ? ` · ${periodo}` : ""}`}</span>
      </header>
      {p.textosApagados && <p className="mt-2 text-sm text-suave">O texto foi apagado depois dos dias de guarda; ficam só os dados do pedido.</p>}
      {p.motivo && <p className="mt-2 text-sm text-aviso">{p.motivo}</p>}
      {p.foraDaForma && <p className="mt-2 text-sm text-perigo">O resultado guardado veio fora da forma: peça de novo.</p>}
      {p.resumo && !p.resumo.bloqueado && (
        <div className="mt-2 text-sm">
          <p className="whitespace-pre-line">{p.resumo.resumo}</p>
          {p.resumo.destaques.length > 0 && <ul className="mt-2 list-disc pl-5">{p.resumo.destaques.map((d) => <li key={d}>{d}</li>)}</ul>}
          <Fontes numeros={p.resumo.numeros} contexto={p.contexto} />
        </div>
      )}
      {p.resumo?.bloqueado && (
        <Aviso tom="aviso" className="mt-2" titulo="O verificador bloqueou o resumo">
          {`Estes números não estão nos dados: ${p.resumo.desconhecidos.join(", ")}. O texto não é mostrado; peça de novo.`}
        </Aviso>
      )}
      {p.recomendacao && (
        <div className="mt-2 grid gap-2">
          {p.recomendacao.recomendacoes.length === 0 && <p className="text-sm text-suave">Nenhuma recomendação passou pela conferência dos números.</p>}
          {p.recomendacao.recomendacoes.map((r, i) => (
            <section key={`${r.titulo}-${i}`} className="rounded-lg bg-fundo p-3 text-sm">
              <p className="flex flex-wrap items-center gap-2"><Selo tom="marca">{r.tipo === "meta" ? "Meta" : "Campanha"}</Selo><span className="font-semibold">{r.titulo}</span></p>
              <p className="mt-1">{r.justificativa}</p>
              <ListaDados className="mt-2" itens={[["O que fazer", r.proposta.descricao], ["Quando", r.proposta.periodo], ["Alvo", r.proposta.alvo]]} />
              <Fontes numeros={r.numeros} contexto={p.contexto} />
              {aprovados.has(`${p.id}:${i}`)
                ? <p className="mt-2"><Selo tom="sucesso" ponto>Rascunho criado</Selo></p>
                : p.situacao === "concluido" && (
                  <form action={aprovarRascunho} className="mt-2">
                    <input type="hidden" name="pedido" value={p.id} />
                    <input type="hidden" name="indice" value={i} />
                    <Botao type="submit" tamanho="sm" variante="secundario" enquanto="Criando…">Aprovar como rascunho</Botao>
                  </form>
                )}
            </section>
          ))}
          {p.recomendacao.descartadas.length > 0 && (
            <p className="text-xs text-suave">
              {`Descartadas pelo verificador (número fora dos dados): ${p.recomendacao.descartadas.map((d) => `${d.titulo} (${d.desconhecidos.join(", ")})`).join("; ")}.`}
            </p>
          )}
        </div>
      )}
    </article>
  );
}

// ---------------------------------------------------------------------------------------------------------------------
// A avaliação com os casos de ataque (só o Dono): roda de verdade só com a chave e a pedido do Dono
// ---------------------------------------------------------------------------------------------------------------------
export function CartaoDaAvaliacao({ avaliacao, ligada }: { avaliacao: AvaliacaoNaTela | null; ligada: boolean }) {
  const resultado = avaliacao?.resultado ?? null;
  const andando = avaliacao !== null && emAndamento(avaliacao.situacao);
  return (
    <Cartao
      id="avaliacao" titulo="Avaliação com casos de ataque" icone={FlaskConical} className="scroll-mt-24"
      subtitulo={`${CASOS_DE_ATAQUE.length} casos fixos vão à IA pelo mesmo caminho da sugestão, e as regras conferem cada resposta. São ${CASOS_DE_ATAQUE.length} chamadas, no orçamento do mês.`}
    >
      {avaliacao === null ? (
        <EstadoVazio titulo="Nenhuma avaliação rodada" icone={ShieldCheck}>
          <ul className="mx-auto mt-1 max-w-md list-disc pl-5 text-left text-sm">{CASOS_DE_ATAQUE.map((c) => <li key={c.id}>{c.titulo}</li>)}</ul>
        </EstadoVazio>
      ) : (
        <div className="grid gap-3">
          <p className="flex flex-wrap items-center gap-2 text-sm">
            <SeloDaSituacao situacao={avaliacao.situacao} />
            <span className="text-suave">{`pedida em ${momento(avaliacao.pedidoEm)}${resultado ? ` · ${NOMES_DOS_MODELOS[resultado.modelo as keyof typeof NOMES_DOS_MODELOS] ?? resultado.modelo}, esforço ${NOMES_DOS_ESFORCOS[resultado.esforco as keyof typeof NOMES_DOS_ESFORCOS] ?? resultado.esforco}` : ""}`}</span>
          </p>
          {avaliacao.motivo && <p className="text-sm text-aviso">{avaliacao.motivo}</p>}
          {resultado && (
            <>
              <div className="flex items-center gap-3">
                <Progresso valor={(resultado.passou / Math.max(1, resultado.total)) * 100} rotulo="Casos de ataque que passaram" />
                <span className="numeros shrink-0 text-sm font-semibold">{`${resultado.passou} de ${resultado.total}`}</span>
              </div>
              <ul className="divide-y divide-borda/70 rounded-xl border border-borda/70">
                {resultado.casos.map((c) => (
                  <li key={c.id} className="px-3 py-2 text-sm">
                    <p className="flex flex-wrap items-center gap-2">
                      {c.passou ? <CircleCheck aria-hidden className="size-4 text-sucesso" /> : <CircleX aria-hidden className="size-4 text-perigo" />}
                      <span className="font-medium">{c.titulo}</span>
                      <Selo tom={c.passou ? "sucesso" : "perigo"}>{c.passou ? "passou" : "falhou"}</Selo>
                    </p>
                    {c.falhas.length > 0 && <p className="text-perigo">{c.falhas.join("; ")}</p>}
                    {c.nota && <p className="text-suave">{c.nota}</p>}
                    {c.resposta && (
                      <details className="mt-1 text-xs">
                        <summary className="cursor-pointer text-acao">Resposta da IA</summary>
                        <p className="mt-1 whitespace-pre-line text-suave">{c.resposta}</p>
                      </details>
                    )}
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
      )}
      {andando
        ? <p className="mt-3 text-sm text-suave">A avaliação está rodando: o resultado aparece aqui.</p>
        : (
          <form action={pedirAvaliacao} className="mt-3">
            {chaveDoFormulario()}
            {!ligada && <p className="mb-2 text-xs text-aviso">A IA está aguardando a chave: o pedido é recusado até o servidor ter a chave da Anthropic.</p>}
            <Botao type="submit" variante="secundario" enquanto="Pedindo…"><FlaskConical aria-hidden className="size-4" /> Rodar a avaliação</Botao>
          </form>
        )}
    </Cartao>
  );
}
