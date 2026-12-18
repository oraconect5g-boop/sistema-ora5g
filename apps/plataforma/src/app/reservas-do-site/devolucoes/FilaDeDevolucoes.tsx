import { PackageOpen, Undo2 } from "lucide-react";

import { Aviso, Botao, Cartao, EstadoVazio, Selo, type Tom } from "../../../componentes/ui";
import { brl } from "../../../lib/formato";
import { NOME_DO_PROVEDOR, ROTULOS_DA_DESISTENCIA, type SituacaoDaDesistencia } from "../../../lib/loja/arrependimento";
import { ehViva, prontaParaAprovar, textoDoEstorno, type DevolucaoDoSite, type UnidadeDevolvida } from "../../../lib/loja/devolucoes-do-site";
import { CONDICOES_DE_RETORNO } from "../../../lib/vendas/regras";
import { aprovarReembolso, conferirUnidade, pedirEstornoDeNovo, recusarDevolucao } from "./acoes";

const campo = "mt-1 min-h-10 w-full rounded-botao border border-borda bg-white px-3 text-sm outline-none focus:border-acao focus:ring-2 focus:ring-acao/20";
const dataHora = (iso: string) => new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", dateStyle: "short", timeStyle: "short" }).format(new Date(iso));
const dia = (iso: string) => new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", dateStyle: "short" }).format(new Date(iso));
const TONS: Record<SituacaoDaDesistencia, Tom> = { pedida: "aviso", recebida: "info", reembolso_aprovado: "info", reembolsada: "sucesso", recusada: "neutro" };
const TIPOS: Record<string, string> = { aparelho: "Aparelho", chip: "Chip", acessorio: "Acessório", servico: "Serviço", ora_connect: "Ora Connect" };

/** O nome da unidade como a equipe a reconhece: o produto, a variação (sem repetir) e o fim do IMEI/ICCID vendido. */
const nomeDaUnidade = (u: UnidadeDevolvida) => [
  [u.produto ?? TIPOS[u.tipo] ?? "Item", u.variacao && u.variacao !== u.produto ? u.variacao : null].filter(Boolean).join(" · "),
  u.quantidade > 1 ? `× ${u.quantidade}` : null,
  u.final_do_identificador ? `IMEI/ICCID com final ${u.final_do_identificador}` : null,
].filter(Boolean).join(" · ");

/**
 * A fila "Devoluções do site" (ORA-ONLINE-005; ADR-032): as vivas primeiro (a conferir, a aprovar, o estorno a caminho) e as
 * fechadas nos últimos 30 dias. Os botões aparecem para quem pode; o banco confere tudo de novo.
 */
export function FilaDeDevolucoes({ devolucoes }: { devolucoes: DevolucaoDoSite[] }) {
  const vivas = devolucoes.filter(ehViva);
  const fechadas = devolucoes.filter((d) => !ehViva(d));
  return (
    <div className="mt-4 space-y-4">
      {vivas.length === 0
        ? <EstadoVazio titulo="Nenhuma devolução esperando" icone={Undo2}>Quando um cliente desistir de um pedido pago pelo site, a desistência aparece aqui, com o número do protocolo.</EstadoVazio>
        : vivas.map((d) => <CartaoDaDevolucao key={d.id} d={d} />)}
      {fechadas.length > 0 && (
        <Cartao titulo="Fechadas nos últimos 30 dias" subtitulo="Reembolsadas e recusadas" icone={PackageOpen}>
          <ul className="divide-y divide-borda text-sm">
            {fechadas.map((d) => (
              <li key={d.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <span className="min-w-0">
                  <span className="numeros font-semibold">{`Nº ${d.numero}`}</span>
                  {` · pedido ${d.pedido.codigo} · ${d.pedido.nome} · ${brl(d.valor_centavos)}`}
                  {d.situacao === "recusada" && d.explicacao_recusa && <span className="block text-xs text-suave">{d.explicacao_recusa}</span>}
                </span>
                <Selo tom={TONS[d.situacao]}>{ROTULOS_DA_DESISTENCIA[d.situacao]}</Selo>
              </li>
            ))}
          </ul>
        </Cartao>
      )}
    </div>
  );
}

function CartaoDaDevolucao({ d }: { d: DevolucaoDoSite }) {
  const estorno = textoDoEstorno(d);
  const conferindo = d.situacao === "pedida" && d.retirado_em !== null;
  const aguardando = d.unidades.filter((u) => u.situacao === "aguardando").length;
  return (
    <Cartao titulo={`Desistência nº ${d.numero}`} subtitulo={`Pedido ${d.pedido.codigo} · pedida em ${dataHora(d.pedida_em)}`} icone={Undo2}
      acao={<Selo tom={TONS[d.situacao]} ponto>{ROTULOS_DA_DESISTENCIA[d.situacao]}</Selo>}>
      <dl className="grid gap-x-4 gap-y-1 text-sm sm:grid-cols-2">
        <div><dt className="text-suave">Cliente</dt><dd className="font-medium">{d.pedido.nome}</dd></div>
        <div><dt className="text-suave">WhatsApp</dt><dd className="numeros">{d.pedido.whatsapp_mascarado}</dd></div>
        <div><dt className="text-suave">{`Pago pelo site (${NOME_DO_PROVEDOR[d.provedor]})`}</dt><dd className="numeros font-bold">{brl(d.valor_centavos)}</dd></div>
        <div><dt className="text-suave">Retirada</dt><dd>{d.retirado_em
          ? `${dataHora(d.retirado_em)}${d.prazo_ate ? ` · prazo até 23:59 de ${dia(new Date(Date.parse(d.prazo_ate) - 1).toISOString())}` : ""}`
          : "Ainda não retirado: a aprovação cancela o pedido"}</dd></div>
        {d.venda && <div><dt className="text-suave">Venda</dt><dd className="numeros">{`Nº ${d.venda.numero}`}</dd></div>}
      </dl>

      {d.unidades.length > 0 && (
        <div className="mt-3">
          <p className="text-xs font-semibold uppercase tracking-wide text-suave">{conferindo ? `Unidades a conferir (${aguardando} de ${d.unidades.length})` : "Unidades"}</p>
          <ul className="mt-1 space-y-2 text-sm">
            {d.unidades.map((u) => (
              <li key={u.id} className="rounded-cartao border border-borda p-3">
                <p className="flex flex-wrap items-center justify-between gap-2">
                  <span className="numeros">{nomeDaUnidade(u)}</span>
                  {u.situacao === "conferida"
                    ? <Selo tom="sucesso" ponto>{`conferida${u.condicao ? ` · ${CONDICOES_DE_RETORNO[u.condicao as keyof typeof CONDICOES_DE_RETORNO] ?? u.condicao}` : ""}`}</Selo>
                    : <Selo tom="aviso" ponto>aguardando a conferência</Selo>}
                </p>
                {conferindo && u.situacao === "aguardando" && (
                  <form action={conferirUnidade} className="mt-2 grid gap-2 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
                    <input type="hidden" name="devolucao" value={d.id} />
                    <input type="hidden" name="unidade" value={u.id} />
                    {u.final_do_identificador
                      ? <label className="text-xs font-medium">IMEI/ICCID da unidade trazida<input name="identificador" required inputMode="numeric" autoComplete="off" maxLength={25} className={`${campo} numeros`} /></label>
                      : <p className="self-center text-xs text-suave">Sem número de série: confira o item e a quantidade.</p>}
                    <label className="text-xs font-medium">Condição<select name="condicao" required defaultValue="" className={campo}>
                      <option value="" disabled>escolha a condição</option>
                      {Object.entries(CONDICOES_DE_RETORNO).map(([codigo, nome]) => <option key={codigo} value={codigo}>{nome}</option>)}
                    </select></label>
                    <Botao type="submit" tamanho="sm" enquanto="Conferindo…">Conferir</Botao>
                  </form>
                )}
              </li>
            ))}
          </ul>
          {conferindo && <p className="mt-1 text-xs text-suave">A unidade só volta ao estoque quando o gerente aprova o reembolso. Se estiver avariada, fica bloqueada na loja até decisão da gerência. Se a unidade trazida não for a vendida, o gerente recusa, com o motivo.</p>}
        </div>
      )}

      {d.contratos.length > 0 && (
        <Aviso tom="aviso" titulo="Contratos vendidos junto: cancele" className="mt-3">
          <ul className="list-disc space-y-0.5 pl-4">{d.contratos.map((c, i) => <li key={i}>{`${TIPOS[c.tipo] ?? c.tipo}: ${c.descricao}`}</li>)}</ul>
          <p className="mt-1 text-xs">A desistência desfaz os contratos acessórios sem custo para o cliente (Decreto 7.962/2013, art. 5º, § 2º).</p>
        </Aviso>
      )}

      {(estorno || d.estorno.divergencia) && (
        <div className="mt-3 space-y-1 text-sm">
          {estorno && <p><span className="text-suave">Estorno: </span>{estorno}</p>}
          {d.estorno.divergencia && <Aviso tom="aviso">{`Conciliação: ${d.estorno.divergencia}`}</Aviso>}
        </div>
      )}

      <div className="mt-3 flex flex-wrap items-start gap-x-4 gap-y-2">
        {d.pode_decidir && prontaParaAprovar(d) && (
          <form action={aprovarReembolso} className="w-full sm:w-auto">
            <input type="hidden" name="devolucao" value={d.id} />
            <Botao type="submit" tamanho="sm" enquanto="Aprovando…">{`Aprovar o reembolso de ${brl(d.valor_centavos)}`}</Botao>
            <p className="mt-1 text-xs text-suave">{`O valor inteiro volta ao cliente pela ${NOME_DO_PROVEDOR[d.provedor]}. Pede a sua senha de novo se ela foi digitada há mais de 30 minutos.`}</p>
          </form>
        )}
        {d.pode_decidir && d.retirado_em && (d.situacao === "pedida" || d.situacao === "recebida") && (
          <details className="w-full min-w-0 text-sm sm:w-auto sm:flex-1">
            <summary className="cursor-pointer py-1.5 font-semibold text-acao">Recusar: a unidade trazida não é a vendida</summary>
            <form action={recusarDevolucao} className="mt-1 flex flex-wrap items-end gap-2">
              <input type="hidden" name="devolucao" value={d.id} />
              <label className="min-w-0 flex-1 text-xs font-medium">Motivo, que o cliente vê (de 3 a 200 letras)<input name="motivo" required minLength={3} maxLength={200} className={campo} /></label>
              <Botao type="submit" tamanho="sm" variante="secundario" enquanto="Recusando…">Recusar</Botao>
            </form>
          </details>
        )}
        {!d.pode_decidir && prontaParaAprovar(d) && <p className="text-xs text-suave">O gerente da loja aprova o reembolso.</p>}
        {d.pode_pedir_de_novo && (
          <details className="w-full min-w-0 text-sm">
            <summary className="cursor-pointer py-1.5 font-semibold text-acao">{`Pedir o estorno de novo pela ${NOME_DO_PROVEDOR[d.provedor]} (só o Dono)`}</summary>
            <form action={pedirEstornoDeNovo} className="mt-1 flex flex-wrap items-end gap-2">
              <input type="hidden" name="devolucao" value={d.id} />
              <label className="min-w-0 flex-1 text-xs font-medium">Motivo (de 3 a 200 letras)<input name="motivo" required minLength={3} maxLength={200} className={campo} /></label>
              <Botao type="submit" tamanho="sm" variante="secundario" enquanto="Pedindo…">Pedir de novo</Botao>
            </form>
            <p className="mt-1 text-xs text-suave">{`Antes, confira no painel da ${NOME_DO_PROVEDOR[d.provedor]} se o estorno não aconteceu. O servidor consulta antes de enviar: o estorno feito não sai duas vezes.`}</p>
          </details>
        )}
      </div>
    </Cartao>
  );
}
