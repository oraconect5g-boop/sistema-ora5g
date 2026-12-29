import type { Metadata } from "next";
import Link from "next/link";
import { Smartphone } from "lucide-react";
import { MoldeReal } from "../../componentes/MoldeReal";
import { Aviso,BotaoLink,Cartao,Celula,EstadoVazio,FiltroSegmentado,Selo,Tabela,TituloPagina } from "../../componentes/ui";
import { permite } from "../../lib/acesso/molde";
import { obterSessao } from "../../lib/acesso/sessao";
import { brl } from "../../lib/formato";
import { textoDoParametro,type ValorDeParametro } from "../../lib/parametros";
import { consultarContratos,dataLocacao,SITUACOES } from "../../lib/locacao/consulta";
export const metadata:Metadata={title:"Locações"};
export const dynamic="force-dynamic";
export default async function Locacoes({searchParams}:{searchParams:Promise<{situacao?:ValorDeParametro}>}){
  const sessao=await obterSessao({exigirLoja:true});
  if(!permite(sessao,"locacao.vender")&&!permite(sessao,"locacao.gerir"))return <MoldeReal sessao={sessao}><TituloPagina titulo="Locações"/><Aviso tom="aviso">Seu papel não consulta locações.</Aviso></MoldeReal>;
  const pedido=textoDoParametro((await searchParams).situacao);
  const filtro=pedido&&Object.hasOwn(SITUACOES,pedido)?pedido as keyof typeof SITUACOES:undefined;
  const r=await consultarContratos(sessao.supabase,filtro);
  return <MoldeReal sessao={sessao}>
    <TituloPagina sobretitulo={sessao.situacao.unidade_nome} titulo="Locações" subtitulo="Consulta de contratos da loja do turno. Baixas registradas não comprovam liquidação bancária."/>
    <div className="mt-4 flex flex-wrap gap-2">{permite(sessao,"locacao.vender")&&<BotaoLink href="/locacoes/nova">Nova proposta</BotaoLink>}{permite(sessao,"locacao.gerir")&&<BotaoLink href="/locacoes/carteira" variante="secundario">Carteira e vencimentos</BotaoLink>}{permite(sessao,"locacao.gerir")&&<BotaoLink href="/locacoes/cobranca" variante="secundario">Cobrança de clientes</BotaoLink>}{permite(sessao,"locacao.planos")&&<BotaoLink href="/locacoes/planos" variante="secundario">Gerenciar planos</BotaoLink>}<BotaoLink href="/locacoes/minuta" variante="secundario">Minuta fictícia</BotaoLink>{permite(sessao,"locacao.planos")&&<BotaoLink href="/locacoes/credito" variante="secundario">Autorizações de crédito</BotaoLink>}</div>
    <div className="my-4"><FiltroSegmentado rotulo="Situação" opcoes={[{href:"/locacoes",rotulo:"Todas",ativo:!filtro},...Object.entries(SITUACOES).map(([k,v])=>({href:"/locacoes?situacao="+k,rotulo:v,ativo:k===filtro}))]}/></div>
    <Cartao titulo="Contratos" icone={Smartphone} subtitulo="Até 500 registros mais recentes no filtro selecionado.">
      {r.estado!=="ok"?<Aviso tom="aviso" titulo="Consulta indisponível">Não foi possível obter os contratos. Nenhum total foi presumido.</Aviso>:!r.dados.length?<EstadoVazio titulo="Nenhum contrato neste filtro" icone={Smartphone}/>:<Tabela legenda="Contratos de locação" colunas={["Contrato / cliente","Aparelho","Situação","Mensalidade","Próximo vencimento","Em atraso"]} alinharDireita={[3,5]} minimo="min-w-[48rem]">
        {r.dados.map(c=><tr key={c.id}><Celula><Link prefetch={false} href={"/locacoes/"+c.id} className="font-semibold text-acao">nº {c.numero}</Link><div>{c.cliente}</div></Celula><Celula>{c.aparelho}</Celula><Celula><Selo tom="neutro">{SITUACOES[c.situacao]}</Selo></Celula><Celula className="text-right numeros">{brl(c.mensalidade)}</Celula><Celula>{dataLocacao(c.vencimento)}</Celula><Celula className="text-right numeros">{c.atrasadas} · {brl(c.emAtraso)}</Celula></tr>)}
      </Tabela>}
    </Cartao>
  </MoldeReal>;
}
