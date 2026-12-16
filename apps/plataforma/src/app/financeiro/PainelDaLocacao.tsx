import { HandCoins } from "lucide-react";
import { EstadoDoPainel } from "../../componentes/paineis-de-vendas";
import { Cartao, EstadoVazio, ListaDados } from "../../componentes/ui";
import { TabelaDoGrafico } from "../../componentes/graficos";
import { brl } from "../../lib/formato";
import type { Leitura } from "../../lib/leitura-do-banco";
import type { RelatorioLocacao } from "../../lib/financeiro/locacao";

export function PainelDaLocacao({leitura,aqui}:{leitura:Leitura<RelatorioLocacao>;aqui:string}){
  const cartao={titulo:"Locações — registros financeiros",icone:HandCoins,
    subtitulo:"Mensalidades e cauções separadas, pelas datas informadas dos fatos em São Paulo. Não é liquidação bancária nem DRE."};
  if(leitura.estado!=="ok") return <Cartao {...cartao}><EstadoDoPainel estado={leitura.estado} tentarDeNovo={aqui}/></Cartao>;
  const {totais:t,lojas}=leitura.dados;
  if(!lojas.length) return <Cartao {...cartao}><EstadoVazio titulo="Nenhum registro de locação no período" icone={HandCoins}>A leitura está funcionando; nenhum fato foi registrado neste período e escopo.</EstadoVazio></Cartao>;
  return <Cartao {...cartao}>
    <div className="grid gap-4 sm:grid-cols-2">
      <ListaDados itens={[["Mensalidades registradas",brl(t.mensalidades)],["Correções de registro",brl(t.correcoes)],
        ["Devoluções declaradas",brl(t.devolucoes)],["Mensalidades líquidas registradas",brl(t.mensalidades_liquidas)]]}/>
      <ListaDados itens={[["Cauções recebidas",brl(t.caucoes)],["Cauções restituídas",brl(t.restituidas)],
        ["Movimento líquido de cauções no período",brl(t.caucao_liquida)]]}/>
    </div>
    <p className="mt-3 text-sm text-suave">Numerário da locação: entradas {brl(t.dinheiro_entradas)}; saídas {brl(t.dinheiro_saidas)}. Estes valores já estão no livro do caixa; não os some novamente. Restituição registrada não comprova liquidação no provedor.</p>
    <TabelaDoGrafico titulo="Ver locações por loja" colunas={["Loja","Mensalidades","Correções","Devoluções","Cauções","Restituições"]}
      linhas={lojas.map(l=>[l.unidadeNome,brl(l.mensalidades),brl(l.correcoes),brl(l.devolucoes),brl(l.caucoes),brl(l.restituidas)])}/>
  </Cartao>;
}
