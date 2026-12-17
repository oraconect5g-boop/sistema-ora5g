import { redirect } from "next/navigation";

import { MoldeReal } from "../../../componentes/MoldeReal";
import { BotaoLink, Cartao, TituloPagina } from "../../../componentes/ui";
import { permite } from "../../../lib/acesso/molde";
import { FalhaDoServico, obterSessao } from "../../../lib/acesso/sessao";
import { paginaDoEndereco } from "../../../lib/estoque/conferencia";

export const dynamic = "force-dynamic";

export default async function Avarias({ searchParams }: { searchParams: Promise<{ pagina?: string }> }) {
  const sessao = await obterSessao({ exigirLoja: true });
  if (!permite(sessao, "estoque.consultar")) redirect("/estoque");
  const { supabase, situacao } = sessao;
  const unidade = situacao.unidade_id as string;
  const pagina = paginaDoEndereco((await searchParams).pagina ?? "");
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
