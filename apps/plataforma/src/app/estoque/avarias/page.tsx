import { redirect } from "next/navigation";

import { MoldeReal } from "../../../componentes/MoldeReal";
import { Aviso, Botao, BotaoLink, Cartao, TituloPagina } from "../../../componentes/ui";
import { permite } from "../../../lib/acesso/molde";
import { FalhaDoServico, obterSessao } from "../../../lib/acesso/sessao";
import { paginaDoEndereco } from "../../../lib/estoque/conferencia";

import { encaminharAvaria } from "./acoes";

export const dynamic = "force-dynamic";

export default async function Avarias({ searchParams }: { searchParams: Promise<{ pagina?: string; erro?: string }> }) {
  const sessao = await obterSessao({ exigirLoja: true });
  if (!permite(sessao, "estoque.consultar")) redirect("/estoque");
  const { supabase, situacao } = sessao;
  const unidade = situacao.unidade_id as string;
  const parametros = await searchParams;
  const pagina = paginaDoEndereco(parametros.pagina ?? "");
  const gerencia = permite(sessao, "estoque.transferir") && permite(sessao, "venda.cancelar");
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
  return (
    <MoldeReal sessao={sessao}>
      <TituloPagina sobretitulo={situacao.unidade_nome} titulo="Avarias bloqueadas" acao={<BotaoLink href="/estoque">Estoque</BotaoLink>} />
      {parametros.erro && <Aviso tom="aviso">{parametros.erro === "destino"
        ? "Confira se há um único local DEFEITOS ativo na rede. O bloqueio permanece."
        : parametros.erro === "dados" ? "Confira a loja, o motivo e a confirmação."
        : "Não foi possível confirmar o encaminhamento. Confira as transferências e os bloqueios da loja."}</Aviso>}
      <Cartao titulo="Aguardando decisão da gerência" subtitulo="Os itens continuam nesta loja. O bloqueio impede a venda e não vence.">
        {!itens.length && <p>Nenhum bloqueio nesta página.</p>}
        {itens.map((r) => {
          const produto = produtos.data.find((p) => p.id === r.variante_id);
          const serial = seriais.data.find((s) => s.id === r.item_serializado_id);
          const origem = r.chave_idempotencia.split(":")[1];
          return (
            <article key={r.id} className="border-b border-borda py-3 text-sm">
              <strong>{r.quantidade} × {produto?.nome ?? "Produto sem nome"} · {produto?.sku}</strong>
              <p>{origem === "site" ? "Devolução do site" : origem === "locacao" ? "Locação" : "Retorno de cancelamento"} · {new Date(r.criado_em).toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" })}</p>
              {serial && <p>{serial.imei ? "IMEI" : "ICCID"} final {(serial.imei ?? serial.iccid)?.slice(-6)}</p>}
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
    </MoldeReal>
  );
}
