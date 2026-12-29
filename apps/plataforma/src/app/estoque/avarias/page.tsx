import { redirect } from "next/navigation";

import { MoldeReal } from "../../../componentes/MoldeReal";
import { Aviso, Botao, BotaoLink, Cartao, TituloPagina } from "../../../componentes/ui";
import { permite } from "../../../lib/acesso/molde";
import { FalhaDoServico, obterSessao } from "../../../lib/acesso/sessao";
import { ehUuid } from "../../../lib/acesso/regras";
import { centavosDoBanco, inteiroDoBanco } from "../../../lib/dinheiro";
import { brl } from "../../../lib/formato";
import { paginaDoEndereco } from "../../../lib/estoque/conferencia";

import { baixarAvaria, encaminharAvaria } from "./acoes";

export const dynamic = "force-dynamic";

export default async function Avarias({ searchParams }: { searchParams: Promise<{ pagina?: string; erro?: string; ok?: string }> }) {
  const sessao = await obterSessao({ exigirLoja: true });
  if (!permite(sessao, "estoque.consultar")) redirect("/estoque");
  const { supabase, situacao } = sessao;
  const unidade = situacao.unidade_id as string;
  const parametros = await searchParams;
  const pagina = paginaDoEndereco(parametros.pagina ?? "");
  const gerencia = permite(sessao, "estoque.transferir") && permite(sessao, "venda.cancelar");
  const podeBaixar = permite(sessao, "estoque.ajustar") && permite(sessao, "custo.ver") && sessao.molde.vinculos.some((v) => v.papel === "dono" && v.escopo === "organizacao");
  const inicio = (pagina - 1) * 25;
  const reservas = await supabase.from("estoque_reservas").select("id, quantidade, variante_id, item_serializado_id, criado_em, chave_idempotencia")
    .eq("unidade_id", unidade).eq("origem", "avaria").eq("situacao", "ativa")
    .order("criado_em").order("id").range(inicio, inicio + 25);
  if (reservas.error) throw new FalhaDoServico("estoque_avarias");
  const itens = reservas.data.slice(0, 25);
  const ids = itens.flatMap((r) => r.item_serializado_id ? [r.item_serializado_id] : []);
  const [produtos, seriais] = await Promise.all([
    itens.length ? supabase.from("variantes").select("id, nome, sku").in("id", itens.map((r) => r.variante_id)) : { data: [], error: null },
    ids.length ? supabase.from("itens_serializados").select("id, imei, iccid").eq("unidade_id", unidade).in("id", ids) : { data: [], error: null },
  ]);
  if (produtos.error || seriais.error) throw new FalhaDoServico("estoque_avarias");
  const baixas = podeBaixar && permite(sessao, "resultado.ver") ? await supabase.from("perdas_avaria")
    .select("reserva_id, quantidade, custo_unitario_centavos, motivo, ocorrido_em, variante_id")
    .eq("unidade_id", unidade).not("movimento_id", "is", null).order("ocorrido_em", { ascending: false }).limit(25) : null;
  if (baixas?.error) throw new FalhaDoServico("estoque_avarias_baixas");
  const variantesBaixadas = baixas?.data.length ? await supabase.from("variantes").select("id, nome, sku")
    .in("id", baixas.data.map((b) => b.variante_id)) : { data: [], error: null };
  if (variantesBaixadas.error) throw new FalhaDoServico("estoque_avarias_baixas");

  return (
    <MoldeReal sessao={sessao}>
      <TituloPagina sobretitulo={situacao.unidade_nome} titulo="Avarias bloqueadas" acao={<BotaoLink href="/estoque">Estoque</BotaoLink>} />
      {parametros.ok === "baixa" && <Aviso tom="sucesso">Baixa definitiva registrada pelo custo na loja de origem. Nenhuma movimentação de caixa foi gerada.</Aviso>}
      {parametros.erro && <Aviso tom="aviso">{parametros.erro === "destino"
        ? "Confira se há um único local DEFEITOS ativo na rede. O bloqueio permanece."
        : parametros.erro === "origem-custo" ? "A origem ou o custo não pôde ser comprovado. O item permanece bloqueado; concilie os registros antes de descartar."
        : parametros.erro === "baixa" ? "Baixa não confirmada. Confira o bloqueio e as permissões antes de tentar de novo."
        : parametros.erro === "dados" ? "Confira a loja, o motivo e a confirmação."
        : "Não foi possível confirmar o encaminhamento. Confira as transferências e os bloqueios da loja."}</Aviso>}
      <Cartao titulo="Aguardando decisão da gerência" subtitulo="Os itens continuam nesta loja. O bloqueio impede a venda e não vence.">
        <p className="text-xs text-suave">A baixa definitiva pelo Dono exige reserva ativa nesta loja, origem e custo comprovados. Encaminhar a DEFEITOS não é perda. Este fluxo não baixa itens já recebidos em DEFEITOS; eles precisam de conciliação de custódia, origem e custo. Locação e legado sem custo histórico comprovado permanecem bloqueados.</p>
        {!itens.length && <p>Nenhum bloqueio nesta página.</p>}
        {itens.map((r) => {
          const produto = produtos.data.find((p) => p.id === r.variante_id);
          const serial = seriais.data.find((s) => s.id === r.item_serializado_id);
          const partes = r.chave_idempotencia.split(":");
          const origem = partes[1];
          // A chave privada só indica qual cadeia verificar; a RPC confere os vínculos e o custo original.
          const candidata = partes[0] === "avaria" && ["retorno", "site", "devolucao-reaberta"].includes(origem ?? "")
            && (partes.length === 3 || (partes.length === 4 && partes[2] === "reaberta"))
            && ehUuid(partes.at(-1));
          const rotuloOrigem = candidata ? origem === "site" ? "Origem indicada: devolução do site"
            : origem === "devolucao-reaberta" ? "Origem indicada: devolução reaberta"
            : "Origem indicada: retorno de cancelamento" : origem === "locacao" ? "Locação (baixa não disponível)"
            : "Origem não comprovada";
          return (
            <article key={r.id} className="border-b border-borda py-3 text-sm">
              <strong>{r.quantidade} × {produto?.nome ?? "Produto sem nome"} · {produto?.sku}</strong>
              <p>{rotuloOrigem} · {new Date(r.criado_em).toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" })}</p>
              {serial && <p>{serial.imei ? "IMEI" : "ICCID"} final {(serial.imei ?? serial.iccid)?.slice(-6)}</p>}
              {podeBaixar && candidata && produto && (!r.item_serializado_id || serial) && (
                <details className="mt-2">
                  <summary className="cursor-pointer font-semibold text-acao">Baixa definitiva por avaria</summary>
                  <form action={baixarAvaria} className="mt-2 grid gap-3">
                    <input type="hidden" name="loja" value={unidade} />
                    <input type="hidden" name="reserva" value={r.id} />
                    <label>Motivo do descarte<textarea name="motivo" required minLength={3} maxLength={450} className="block w-full rounded-botao border border-borda p-2" /></label>
                    <label><input type="checkbox" name="confirmacao" value="sim" required /> Conferi a custódia e confirmo a baixa definitiva de toda esta quantidade. A perda pelo custo fica na loja de origem. Não haverá novo reembolso.</label>
                    <Botao type="submit">Confirmar baixa definitiva</Botao>
                  </form>
                </details>
              )}
              {gerencia && produto && (!r.item_serializado_id || serial) && (
                <details className="mt-2">
                  <summary className="cursor-pointer font-semibold text-acao">Encaminhar para DEFEITOS</summary>
                  <form action={encaminharAvaria} className="mt-2 grid gap-3">
                    <input type="hidden" name="loja" value={unidade} />
                    <input type="hidden" name="reserva" value={r.id} />
                    <label>Motivo da decisão<textarea name="motivo" required minLength={3} maxLength={450} className="block w-full rounded-botao border border-borda p-2" /></label>
                    <label><input type="checkbox" name="confirmacao" value="sim" required /> Conferi o produto e autorizo abrir a transferência. O envio é feito à parte.</label>
                    <Botao type="submit">Registrar encaminhamento</Botao>
                  </form>
                </details>
              )}
            </article>
          );
        })}
        <nav className="mt-3 flex gap-3">
          {pagina > 1 && <BotaoLink href={`/estoque/avarias?pagina=${pagina - 1}`}>Anterior</BotaoLink>}
          {reservas.data.length > 25 && <BotaoLink href={`/estoque/avarias?pagina=${pagina + 1}`}>Próxima</BotaoLink>}
        </nav>
      </Cartao>
      {baixas && <Cartao titulo="Últimas baixas definitivas desta loja" subtitulo="Até 25 registros no período todo. Custo congelado, separado de caixa e CMV.">
        {!baixas.data.length && <p>Nenhuma baixa registrada.</p>}
        {baixas.data.map((b) => {
          const variante = variantesBaixadas.data.find((v) => v.id === b.variante_id);
          const quantidade = inteiroDoBanco(b.quantidade);
          const custo = centavosDoBanco(b.custo_unitario_centavos);
          if (quantidade <= 0 || custo < 0) throw new FalhaDoServico("estoque_avarias_baixas");
          const perda = centavosDoBanco(quantidade * custo);
          return <article key={b.reserva_id} className="border-b border-borda py-3 text-sm">
            <strong>{quantidade} × {variante?.nome ?? "Produto"} · {variante?.sku}</strong>
            <p>Perda pelo custo: {brl(perda)} · {new Date(b.ocorrido_em).toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" })}</p>
            <p>{b.motivo}</p>
          </article>;
        })}
      </Cartao>}
    </MoldeReal>
  );
}
