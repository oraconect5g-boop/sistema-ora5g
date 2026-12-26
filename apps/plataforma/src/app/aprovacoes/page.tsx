import { classeCampo as campo } from "../../componentes/estilo-de-campo";
import { BadgePercent } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";

import { Guias } from "../../componentes/Guias";
import { MoldeReal } from "../../componentes/MoldeReal";
import { Aviso, Botao, Cartao, Selo, TituloPagina } from "../../componentes/ui";
import { permite } from "../../lib/acesso/molde";
import { FalhaDoServico, obterSessao } from "../../lib/acesso/sessao";
import { centavosDoBanco } from "../../lib/dinheiro";
import { lerEmPaginas } from "../../lib/leitura-completa";
import { brl } from "../../lib/formato";
import { chaveDoCatalogo, type ValorDeParametro } from "../../lib/parametros";
import { ERROS_DA_VENDA } from "../../lib/vendas/regras";
import { decidirAprovacao } from "../caixa/acoes";

export const metadata: Metadata = { title: "Aprovações de desconto" };
export const dynamic = "force-dynamic";

const OK = { aprovar: "Desconto aprovado: o vendedor já pode concluir.", negar: "Desconto negado.", vencido: "O pedido venceu ou o item mudou; o vendedor precisa pedir de novo." } as const;


// Pedidos de desconto da loja do turno (ADR-004). Só quem tem desconto.aprovar; nunca o próprio pedido.
export default async function Aprovacoes({ searchParams }: { searchParams: Promise<{ erro?: ValorDeParametro; ok?: ValorDeParametro }> }) {
  const parametros = await searchParams;
  const erro = chaveDoCatalogo(ERROS_DA_VENDA, parametros.erro);
  const ok = chaveDoCatalogo(OK, parametros.ok);
  const sessao = await obterSessao({ exigirLoja: true });
  const { supabase, usuario, situacao } = sessao;
  const unidade = situacao.unidade_id as string;
  const pode = permite(sessao, "desconto.aprovar");
  const pedidos = pode
    ? await supabase.from("aprovacoes_desconto").select("id, solicitado_por, preco_centavos, desconto_centavos, maximo_sem_aprovacao_centavos, abaixo_do_custo, motivo, expira_em, venda_id")
        .eq("unidade_id", unidade).eq("situacao", "pendente").order("solicitado_em")
    : { data: [], error: null };
  if (pedidos.error) throw new FalhaDoServico("aprovacoes");
  // T5 (J05): o aviso de desconto de outra loja abre esta tela; ela mostra só a loja do turno e diz onde há outros pedidos
  // que a pessoa pode ler (o banco decide quem lê), sem trocar o turno. Ler não é poder decidir lá; falha vira aviso.
  const deFora = pode ? await outrasLojasComPedidos(supabase, unidade, usuario.id) : null;
  return (
    <MoldeReal sessao={sessao}>
      <TituloPagina sobretitulo={situacao.unidade_nome} titulo="Aprovações de desconto" />
      <Guias tela="aprovacoes" ativa="/aprovacoes" sessao={sessao} />
      {erro && <Aviso tom="perigo">{ERROS_DA_VENDA[erro]}</Aviso>}
      {ok && <Aviso tom={ok === "vencido" ? "aviso" : "sucesso"}>{OK[ok]}</Aviso>}
      {pode && (
        <p className="mb-3 text-sm text-suave">{`Pedidos da loja do seu turno: ${situacao.unidade_nome ?? "esta loja"}. Se o aviso era de outra loja, entre nela pela escolha de loja para ver o pedido; decidir lá depende da sua permissão naquela loja. O turno não muda sozinho.`}</p>
      )}
      {deFora?.estado === "ok" && deFora.lojas.length > 0 && (
        <Aviso tom="aviso">
          {`Também há pedidos esperando em: ${deFora.lojas.join(", ")}. `}
          <Link href="/escolher-loja" className="font-semibold underline">Escolher a loja</Link>
        </Aviso>
      )}
      {deFora?.estado === "falha" && <Aviso tom="aviso">Não foi possível conferir se há pedidos em outras lojas. A lista abaixo é só da loja do turno.</Aviso>}
      {!pode ? <Aviso tom="aviso">Só o gerente ou o dono da loja aprovam desconto.</Aviso> : (
        <Cartao titulo={`${pedidos.data.length} pedido(s) pendente(s)`} icone={BadgePercent}>
          {pedidos.data.length === 0 ? <p className="text-sm text-suave">Nada esperando aprovação.</p> : (
            <ul className="divide-y divide-borda">
              {pedidos.data.map((p) => {
                const preco = centavosDoBanco(p.preco_centavos);
                const desconto = centavosDoBanco(p.desconto_centavos);
                const proprio = p.solicitado_por === usuario.id;
                return (
                  <li key={p.id} className="space-y-2 py-3 text-sm">
                    <p className="numeros">Preço {brl(preco)} · desconto pedido <strong>{brl(desconto)}</strong> ({((desconto / Math.max(preco, 1)) * 100).toFixed(1).replace(".", ",")}%) · sem aprovação até {brl(centavosDoBanco(p.maximo_sem_aprovacao_centavos))}</p>
                    {p.abaixo_do_custo && <Selo tom="perigo" ponto>abaixo do custo</Selo>}
                    <p className="text-xs text-suave">Motivo: {p.motivo} · vale até {new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", hour: "2-digit", minute: "2-digit" }).format(new Date(p.expira_em))}</p>
                    {proprio ? <p className="text-xs text-aviso">Pedido seu: outra pessoa aprova.</p> : (
                      <form action={decidirAprovacao} className="flex flex-wrap items-end gap-2">
                        <input type="hidden" name="pedido" value={p.id} />
                        <label className="min-w-0 flex-1 text-xs font-medium">Observação<input name="observacao" className={campo} /></label>
                        <Botao type="submit" name="decisao" value="aprovar" tamanho="sm">Aprovar</Botao>
                        <Botao type="submit" name="decisao" value="negar" tamanho="sm" variante="perigo">Negar</Botao>
                      </form>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </Cartao>
      )}
    </MoldeReal>
  );
}

type Cliente = Awaited<ReturnType<typeof obterSessao>>["supabase"];
type OutrasLojas = { estado: "ok"; lojas: string[] } | { estado: "falha" };

/** Nomes das outras lojas com desconto pendente que esta pessoa lê pela RLS (sem os pedidos dela). Leitura completa
 *  em páginas, ordenada pelo id; qualquer falha devolve "falha", nunca uma lista vazia. Sem contagem. */
async function outrasLojasComPedidos(supabase: Cliente, unidade: string, eu: string): Promise<OutrasLojas> {
  const fora = await lerEmPaginas<{ unidade_id: string; solicitado_por: string }>((de, ate) => supabase.from("aprovacoes_desconto")
    .select("unidade_id, solicitado_por").neq("unidade_id", unidade).eq("situacao", "pendente").order("id").range(de, ate), Infinity);
  if (!fora.ok) return { estado: "falha" };
  const ids = [...new Set(fora.linhas.filter((l) => l.solicitado_por !== eu).map((l) => l.unidade_id))];
  if (ids.length === 0) return { estado: "ok", lojas: [] };
  const nomes = await supabase.from("unidades").select("id, nome").in("id", ids);
  if (nomes.error || !nomes.data) return { estado: "falha" };
  const nomeDe = new Map(nomes.data.map((u) => [u.id as string, u.nome as string]));
  if (ids.some((id) => !nomeDe.has(id))) return { estado: "falha" };
  return { estado: "ok", lojas: ids.map((id) => nomeDe.get(id) as string).sort((a, b) => a.localeCompare(b, "pt-BR")) };
}
