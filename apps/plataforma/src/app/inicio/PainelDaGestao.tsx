import { Award, ChartNoAxesCombined, Smartphone, Store, Target, Wallet } from "lucide-react";
import Link from "next/link";

import { BarraSegmentada, BarrasHorizontais, Medidor } from "../../componentes/graficos";
import { EstadoDoPainel, LIGACAO, NOTA, NUMERO_PRINCIPAL, plural } from "../../componentes/paineis-de-vendas";
import { Cartao } from "../../componentes/ui";
import type { EstoqueDoBanco } from "../../lib/estoque/painel";
import type { LojaDoFiltro } from "../../lib/financeiro/escopo";
import { PERIODOS_FINANCEIROS } from "../../lib/financeiro/painel";
import { brl, numero } from "../../lib/formato";
import type { GestaoDoInicio, PaineisComDados } from "../../lib/inicio/consulta";
import { aparelhosDisponiveis, lojaDestaque, metasBatidas, partesDoAReceber, vendedorDestaque } from "../../lib/inicio/gestao";
import type { Leitura } from "../../lib/leitura-do-banco";
import { nomeDoMes, type MetasDasLojas } from "../../lib/metas/painel";
import { enderecoDosRecebiveis, JANELA_PADRAO, type Recebiveis } from "../../lib/pagamentos/recebiveis";

// O painel da gestão no Início (T5a, ORA-REPORT-001): no lugar da grade de pendências de quem gere (que segue no sino),
// as peças do pedido do dono (14/12), com as escolhas provisórias de 15/12/2026, no mesmo filtro de rede ou loja da tela.
// O financeiro é o indicador que já está no resumo do período, logo acima. Cada peça diz o estado da própria leitura:
// indisponível ou falha nunca viram zero; a peça que pede uma permissão que a pessoa não tem não aparece (o banco nem é
// perguntado). Sem acesso a dados aqui.
const NOME = "text-lg font-bold leading-tight";
const unidades = (n: number) => plural(n, "unidade", "unidades");

function oQueFaltaReceber(r: Recebiveis) {
  const total = r.totalAReceber;
  if (total.valor === 0) return <p className={NOTA}>Nada a receber agora.</p>;
  return (
    <>
      <p className={NUMERO_PRINCIPAL}>{brl(total.valor)}</p>
      <p className={`${NOTA} mb-3`}>{plural(total.quantidade, "item a receber", "itens a receber")}</p>
      <BarraSegmentada rotulo="A receber" formatar={brl} partes={partesDoAReceber(r.linhas)} />
    </>
  );
}

function osAparelhos(estoque: EstoqueDoBanco, deposito: GestaoDoInicio["deposito"], redeInteira: boolean, enderecoDoEstoque: string) {
  // Depósito que não se leu: o total não aparece (seria menor do que é); só o das lojas, dito como tal.
  const semDeposito = deposito !== null && deposito.estado !== "ok";
  const a = aparelhosDisponiveis(estoque, deposito?.estado === "ok" ? deposito.dados : null);
  const abaixo = estoque.totais.abaixoDoMinimo;
  const onde = a.deposito !== null ? `${plural(a.nasLojas, "aparelho", "aparelhos")} nas lojas e ${numero(a.deposito)} no depósito`
    : semDeposito ? "Só nas lojas: não deu para ler o depósito agora" : redeInteira ? "Nas lojas" : "Disponíveis para vender";
  return (
    <>
      <p className={NUMERO_PRINCIPAL}>{numero(semDeposito ? a.nasLojas : a.total)}</p>
      <p className={`${NOTA} mb-3`}>{onde}</p>
      {a.modelos.length > 0 && (
        <>
          <p className="mb-2 text-xs font-semibold text-suave">{a.deposito !== null || semDeposito ? "Os modelos com mais aparelhos nas lojas" : "Os modelos com mais aparelhos"}</p>
          <BarrasHorizontais nomeSerie="Disponível" formatar={numero} dados={a.modelos.map((m) => ({ rotulo: m.produto, valor: m.disponivel }))} />
        </>
      )}
      {abaixo > 0 && (
        <p className="mt-3 text-sm">
          <strong className="font-semibold">Estoque abaixo do mínimo:</strong> {plural(abaixo, redeInteira ? "produto × loja" : "produto", redeInteira ? "produtos × lojas" : "produtos")}, de todos os tipos.{" "}
          <Link href={enderecoDoEstoque} prefetch={false} className="font-semibold text-acao underline">Ver no painel do estoque</Link>
        </p>
      )}
    </>
  );
}

function asMetasBatidas(d: MetasDasLojas) {
  const { batidas, comMeta } = metasBatidas(d);
  if (comMeta === 0) return <p className={NOTA}>Nenhuma loja tem meta neste mês.</p>;
  return (
    <div className="ora-metas flex items-center gap-4">
      <Medidor percentual={(batidas / comMeta) * 100} rotulo="Lojas com a meta do mês batida" detalhe={`${batidas} de ${comMeta}`} tamanho={110} />
      <p className={NOTA}>Já bateram: {batidas} de {plural(comMeta, "loja com meta", "lojas com meta")}. Conta a meta principal de cada loja (o vendido líquido, quando ela tem).</p>
    </div>
  );
}

function oVendedorDoDia(doDia: GestaoDoInicio["doDia"], nomes: PaineisComDados["nomes"], usuario: string, aqui: string) {
  // A permissão vem antes do estado da leitura (como no ranking): sem ranking.ver, nenhum número de vendedor.
  if (nomes === "sem_permissao") return <EstadoDoPainel estado="sem_permissao" motivo="Você não tem a permissão de ver o ranking de vendedores nesta loja." />;
  if (doDia.estado !== "ok") return <EstadoDoPainel estado={doDia.estado} fonte="vendas" tentarDeNovo={aqui} />;
  if (!doDia.dados.vendedores.some((v) => v.vendido - v.cancelado - v.devolvido > 0)) return <p className={NOTA}>Ninguém concluiu venda hoje. A leitura está funcionando.</p>;
  // Sem os nomes não há destaque: nenhum número é mostrado.
  if (nomes === null || nomes.estado !== "ok") return <EstadoDoPainel estado={nomes?.estado ?? "falha"} fonte="nomes" tentarDeNovo={aqui} />;
  const v = vendedorDestaque(doDia.dados.vendedores, nomes.dados, usuario);
  return v && (
    <>
      <p className={NOME}>{v.nome}</p>
      <p className={NUMERO_PRINCIPAL}>{brl(v.liquido)}</p>
      <p className={NOTA}>{plural(v.vendas, "venda hoje", "vendas hoje")}</p>
    </>
  );
}

function aLojaDoMes(d: MetasDasLojas, lojas: readonly LojaDoFiltro[]) {
  const l = lojaDestaque(d, lojas);
  if (!l) return <p className={NOTA}>Nenhuma loja vendeu neste mês.</p>;
  return (
    <>
      <p className={NOME}>{l.nome}</p>
      <p className={NUMERO_PRINCIPAL}>{brl(l.liquido)}</p>
      <p className={NOTA}>vendido líquido no mês, até agora</p>
    </>
  );
}

const doMes = (metas: Leitura<MetasDasLojas>, texto: string) => (metas.estado === "ok" ? `${texto} de ${nomeDoMes(metas.dados.mes)}` : `${texto} do mês`);

export function PainelDaGestao({ paineis, usuario, turno, aqui }: { paineis: PaineisComDados; usuario: string; turno: LojaDoFiltro; aqui: string }) {
  const { gestao, escopo, periodo, cadastro, metaDaGestao, nomes, visao } = paineis;
  if (!gestao) return null;
  const { maisVendidos, aReceber, estoque, deposito, doDia } = gestao;
  const redeInteira = visao === "rede" && escopo.unidade === null;
  const outraLoja = escopo.unidade !== null && escopo.unidade !== turno.id;
  const enderecoDoEstoque = redeInteira ? "/estoque?aba=painel&loja=rede" : outraLoja ? `/estoque?aba=painel&loja=${escopo.unidade}` : "/estoque?aba=painel";

  return (
    <section aria-label="Gestão" className="ora-gestao grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
      {aReceber && (
        <Cartao icone={Wallet} titulo="A receber" subtitulo="Maquininhas, Pix na conta e financeiras: o que ainda não caiu" acao={<Link href={enderecoDosRecebiveis({ loja: escopo.unidade, dias: JANELA_PADRAO })} prefetch={false} className={LIGACAO}>Ver recebíveis</Link>}>
          {aReceber.estado === "ok" ? oQueFaltaReceber(aReceber.dados)
            : aReceber.estado === "sem_permissao" ? <EstadoDoPainel estado="sem_permissao" motivo="Você não tem a permissão de conciliar os pagamentos desta loja." />
              : <EstadoDoPainel estado={aReceber.estado} fonte="recebiveis" tentarDeNovo={aqui} />}
        </Cartao>
      )}
      {estoque && (
        <Cartao icone={Smartphone} titulo="Aparelhos disponíveis" subtitulo={redeInteira ? "Agora, nas lojas e no depósito, sem o DEFEITOS" : "Agora, nesta loja"} acao={<Link href={enderecoDoEstoque} prefetch={false} className={LIGACAO}>Ver estoque</Link>}>
          {estoque.estado === "ok" ? osAparelhos(estoque.dados, deposito, redeInteira, enderecoDoEstoque) : <EstadoDoPainel estado={estoque.estado} fonte="estoque" tentarDeNovo={aqui} />}
        </Cartao>
      )}
      <Cartao icone={ChartNoAxesCombined} titulo="Mais vendidos" subtitulo={`Por produto, em quantidade · ${PERIODOS_FINANCEIROS[periodo].rotulo}`}>
        {maisVendidos.estado !== "ok" ? <EstadoDoPainel estado={maisVendidos.estado} fonte="mais_vendidos" tentarDeNovo={aqui} />
          : maisVendidos.dados.length === 0 ? <p className={NOTA}>Nenhum produto vendido no período. A leitura está funcionando.</p>
            : <BarrasHorizontais nomeSerie="Vendidos" formatar={unidades} dados={maisVendidos.dados.map((p) => ({ rotulo: p.produto, valor: p.quantidade, detalhe: brl(p.valor) }))} />}
      </Cartao>
      {metaDaGestao && (
        <Cartao icone={Target} titulo="Metas batidas" subtitulo={doMes(metaDaGestao, "Lojas com o realizado igual ou acima da meta")} acao={<Link href={outraLoja ? `/metas?loja=${escopo.unidade}` : "/metas"} prefetch={false} className={LIGACAO}>Ver metas</Link>}>
          {metaDaGestao.estado === "ok" ? asMetasBatidas(metaDaGestao.dados) : <EstadoDoPainel estado={metaDaGestao.estado} fonte="metas" tentarDeNovo={aqui} />}
        </Cartao>
      )}
      <Cartao icone={Award} titulo="Vendedor destaque do dia" subtitulo="O maior vendido líquido de hoje: o vendido menos o cancelado e o devolvido">
        {oVendedorDoDia(doDia, nomes, usuario, aqui)}
      </Cartao>
      {/* A loja do mês só compara na rede inteira: numa loja só, o destaque seria ela mesma. */}
      {redeInteira && metaDaGestao && (
        <Cartao icone={Store} titulo="Loja destaque do mês" subtitulo={doMes(metaDaGestao, "O maior vendido líquido")}>
          {metaDaGestao.estado === "ok" ? aLojaDoMes(metaDaGestao.dados, cadastro.length > 0 ? cadastro : [turno]) : <EstadoDoPainel estado={metaDaGestao.estado} fonte="metas" tentarDeNovo={aqui} />}
        </Cartao>
      )}
    </section>
  );
}
