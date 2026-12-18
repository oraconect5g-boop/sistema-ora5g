import type { Metadata } from "next";
import { HandCoins } from "lucide-react";
import { MoldeReal } from "../../../componentes/MoldeReal";
import { Aviso,BotaoLink,Cartao,Celula,EstadoVazio,ListaDados,Tabela,TituloPagina } from "../../../componentes/ui";
import { permite } from "../../../lib/acesso/molde";
import { obterSessao } from "../../../lib/acesso/sessao";
import { brl } from "../../../lib/formato";
import { consultarCarteira,GRUPOS } from "../../../lib/locacao/carteira";
export const metadata:Metadata={title:"Carteira de locação"};
export const dynamic="force-dynamic";
export default async function CarteiraLocacoes(){
  const sessao=await obterSessao({exigirLoja:true});
  if(!permite(sessao,"locacao.gerir"))return <MoldeReal sessao={sessao}><TituloPagina titulo="Carteira de locação"/><Aviso tom="aviso">Seu papel não consulta a carteira.</Aviso></MoldeReal>;
  const r=await consultarCarteira(sessao.supabase);
  return <MoldeReal sessao={sessao}>
    <TituloPagina titulo="Carteira de locação" subtitulo="Lojas autorizadas · posição atual das parcelas" acao={<BotaoLink href="/locacoes" variante="secundario">Voltar</BotaoLink>}/>
    <div className="mt-4 grid gap-4">
      <Aviso>Os valores abertos são principais, sem atualização de encargos. Parcelas pagas registradas incluem caução e mensalidades, não representam receita, liquidação bancária ou fluxo líquido após restituições. Consulte o painel financeiro para os fatos do período.</Aviso>
      <Cartao titulo="Vencimentos e atrasos" icone={HandCoins}>
        {r.estado!=="ok"?<Aviso tom="aviso">Carteira indisponível. Nenhum total foi presumido.</Aviso>:!r.dados.linhas.length?<EstadoVazio titulo="Nenhuma parcela no escopo" icone={HandCoins}/>:<>
          <ListaDados itens={[["Parcelas vencidas",r.dados.atraso.quantidade],["Principal vencido",brl(r.dados.atraso.valor)]]}/>
          <Tabela legenda="Faixas de vencimento" colunas={["Faixa","Parcelas","Valor registrado"]} alinharDireita={[1,2]}>
            {r.dados.resumo.map(l=><tr key={l.grupo}><Celula>{GRUPOS[l.grupo]}</Celula><Celula className="text-right numeros">{l.quantidade}</Celula><Celula className="text-right numeros">{brl(l.valor)}</Celula></tr>)}
          </Tabela>
        </>}
      </Cartao>
      {r.estado==="ok"&&r.dados.linhas.length>0&&<Cartao titulo="Detalhamento por loja"><Tabela legenda="Carteira por loja" colunas={["Loja","Faixa","Parcelas","Valor registrado"]} alinharDireita={[2,3]}>{r.dados.linhas.map(l=><tr key={l.id+":"+l.grupo}><Celula>{l.nome}</Celula><Celula>{GRUPOS[l.grupo]}</Celula><Celula className="text-right numeros">{l.quantidade}</Celula><Celula className="text-right numeros">{brl(l.valor)}</Celula></tr>)}</Tabela></Cartao>}
    </div>
  </MoldeReal>;
}
