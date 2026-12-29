import type { Metadata } from "next";
import Link from "next/link";
import { Smartphone } from "lucide-react";
import { MoldeReal } from "../../componentes/MoldeReal";
import { Aviso,BotaoLink,Cartao,Celula,EstadoVazio,FiltroSegmentado,Selo,Tabela,TituloPagina } from "../../componentes/ui";
import { permite } from "../../lib/acesso/molde";
import { obterSessao } from "../../lib/acesso/sessao";
import { brl } from "../../lib/formato";
import { textoDoParametro,type ValorDeParametro } from "../../lib/parametros";
import { consultarPaginaContratos,dataLocacao,SITUACOES,ESTADOS_CREDITO,numeroLocacaoValido,type FiltrosPaginaLocacao } from "../../lib/locacao/consulta";
export const metadata:Metadata={title:"Locações"};
export const dynamic="force-dynamic";
export default async function Locacoes({searchParams}:{searchParams:Promise<{situacao?:ValorDeParametro;credito?:ValorDeParametro;antes?:ValorDeParametro}>}){
  const sessao=await obterSessao({exigirLoja:true});
  if(!permite(sessao,"locacao.vender")&&!permite(sessao,"locacao.gerir"))return <MoldeReal sessao={sessao}><TituloPagina titulo="Locações"/><Aviso tom="aviso">Seu papel não consulta locações.</Aviso></MoldeReal>;
  const params=await searchParams;
  const pedido=textoDoParametro(params.situacao),pedidoCredito=textoDoParametro(params.credito),antes=textoDoParametro(params.antes);
  const filtro=pedido&&Object.hasOwn(SITUACOES,pedido)?pedido as keyof typeof SITUACOES:undefined;
  const credito=pedidoCredito&&Object.hasOwn(ESTADOS_CREDITO,pedidoCredito)?pedidoCredito as keyof typeof ESTADOS_CREDITO:undefined;
  const invalido=(params.situacao!==undefined&&!filtro)||(params.credito!==undefined&&!credito)||(params.antes!==undefined&&!numeroLocacaoValido(antes));
  const filtros:FiltrosPaginaLocacao={situacao:filtro,credito,antes};
  const r=invalido?{estado:"falha" as const}:await consultarPaginaContratos(sessao.supabase,filtros);
  const href=(f: FiltrosPaginaLocacao)=>{const q=new URLSearchParams();if(f.situacao)q.set("situacao",f.situacao);if(f.credito)q.set("credito",f.credito);if(f.antes)q.set("antes",f.antes);return "/locacoes"+(q.size?"?"+q.toString():"");};
  return <MoldeReal sessao={sessao}>
    <TituloPagina sobretitulo={sessao.situacao.unidade_nome} titulo="Locações" subtitulo="Consulta de contratos da loja do turno. Baixas registradas não comprovam liquidação bancária."/>
    <div className="mt-4 flex flex-wrap gap-2">{permite(sessao,"locacao.vender")&&<BotaoLink href="/locacoes/nova">Nova proposta</BotaoLink>}{permite(sessao,"locacao.gerir")&&<BotaoLink href="/locacoes/carteira" variante="secundario">Carteira e vencimentos</BotaoLink>}{permite(sessao,"locacao.gerir")&&<BotaoLink href="/locacoes/cobranca" variante="secundario">Cobrança de clientes</BotaoLink>}{permite(sessao,"locacao.planos")&&<BotaoLink href="/locacoes/planos" variante="secundario">Gerenciar planos</BotaoLink>}<BotaoLink href="/locacoes/minuta" variante="secundario">Minuta fictícia</BotaoLink>{permite(sessao,"locacao.planos")&&<BotaoLink href="/locacoes/credito" variante="secundario">Autorizações de crédito</BotaoLink>}</div>
    <div className="my-4 space-y-2">
      <FiltroSegmentado rotulo="Situação do contrato" opcoes={[{href:href({credito}),rotulo:"Todas",ativo:!filtro},...Object.entries(SITUACOES).map(([k,v])=>({href:href({situacao:k as keyof typeof SITUACOES,credito}),rotulo:v,ativo:k===filtro}))]}/>
      <FiltroSegmentado rotulo="Análise de crédito" opcoes={[{href:href({situacao:filtro}),rotulo:"Todas",ativo:!credito},...Object.entries(ESTADOS_CREDITO).map(([k,v])=>({href:href({situacao:filtro,credito:k as keyof typeof ESTADOS_CREDITO}),rotulo:v,ativo:k===credito}))]}/>
    </div>
    {r.estado==="ok"&&<p className="mb-3 text-sm text-suave">{r.dados.autoridade?"Com alçada nesta loja: confira as propostas aguardando análise.":"Sem alçada de decisão nesta loja: acompanhe a situação do crédito na lista."}</p>}
    <Cartao titulo="Contratos" icone={Smartphone} subtitulo="Até 50 por página; análise humana não equivale à entrega ou pagamento.">
      {invalido?<Aviso tom="aviso" titulo="Filtro ou página inválida">Escolha um filtro válido. <Link href="/locacoes" className="underline">Limpar filtros</Link></Aviso>:r.estado!=="ok"?<Aviso tom="aviso" titulo="Consulta indisponível">Não foi possível obter os contratos. Nenhum total ou estado de crédito foi presumido.</Aviso>:!r.dados.linhas.length?<EstadoVazio titulo="Nenhum contrato neste filtro" icone={Smartphone}/>:<Tabela legenda="Contratos de locação" colunas={["Contrato / cliente","Aparelho","Situação","Crédito","Mensalidade","Próximo vencimento","Em atraso"]} alinharDireita={[4,6]} minimo="min-w-[56rem]">
        {r.dados.linhas.map(c=><tr key={c.id}><Celula><Link prefetch={false} href={"/locacoes/"+c.id} className="font-semibold text-acao">nº {c.numero}</Link><div>{c.cliente}</div></Celula><Celula>{c.aparelho}</Celula><Celula><Selo tom="neutro">{SITUACOES[c.situacao]}</Selo></Celula><Celula><Selo tom={c.credito==="aprovada"?"sucesso":c.credito==="reprovada"?"perigo":"neutro"}>{ESTADOS_CREDITO[c.credito]}</Selo>{c.podeDecidir&&<div><Link prefetch={false} href={"/locacoes/"+c.id} className="font-semibold underline">Conferir e decidir</Link></div>}</Celula><Celula className="text-right numeros">{brl(c.mensalidade)}</Celula><Celula>{dataLocacao(c.vencimento)}</Celula><Celula className="text-right numeros">{c.atrasadas} · {brl(c.emAtraso)}</Celula></tr>)}
      </Tabela>}
      {!invalido&&r.estado==="ok"&&<div className="mt-3 flex flex-wrap gap-3">
       {antes&&<BotaoLink href={href({situacao:filtro,credito})} variante="secundario">Primeira página</BotaoLink>}
       {r.dados.proximo!==null&&<BotaoLink href={href({situacao:filtro,credito,antes:r.dados.proximo})} variante="secundario">Mais contratos</BotaoLink>}
       {r.dados.proximo===null&&<p className="text-sm text-suave">Fim dos registros deste filtro.</p>}
      </div>}
    </Cartao>
  </MoldeReal>;
}
