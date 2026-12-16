import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Smartphone,ShieldCheck } from "lucide-react";
import { MoldeReal } from "../../../componentes/MoldeReal";
import { Aviso,BotaoLink,Cartao,Celula,ListaDados,Selo,Tabela,TituloPagina } from "../../../componentes/ui";
import { permite } from "../../../lib/acesso/molde";
import { ehUuid } from "../../../lib/acesso/regras";
import { obterSessao } from "../../../lib/acesso/sessao";
import { brl } from "../../../lib/formato";
import { consultarFicha,dataLocacao,SITUACOES,podeSolicitarCompra } from "../../../lib/locacao/consulta";
import { FormularioEntrega,FormularioRecebimento,FormularioCancelarProposta,FormularioManifestacaoCompra } from "../Formularios";
export const metadata:Metadata={title:"Contrato de locação"};
export const dynamic="force-dynamic";
const BLOQUEIOS:Record<string,string>={
  contrato_nao_ativo:"Contrato não ativo",sem_opcao_contratada:"Sem opção contratada",sem_manifestacao:"Sem manifestação do cliente",
  mensalidades_pendentes:"Mensalidades pendentes",alocacoes_divergentes:"Alocações divergentes",valores_a_conferir:"Valores a conferir",
  posicao_aparelho_divergente:"Posição do aparelho divergente",residual_sem_liquidacao:"Valor residual sem liquidação",
  caucao_a_conferir:"Caução a conferir",destinacao_caucao_pendente:"Destinação da caução pendente",
  conciliacao_externa_pendente:"Conciliação externa pendente",documento_fiscal_pendente:"Documento fiscal pendente",
  termo_transferencia_pendente:"Termo de transferência pendente",politica_comercial_pendente:"Política comercial pendente",
};
export default async function ContratoLocacao({params}:{params:Promise<{id:string}>}){
  const {id}=await params;if(!ehUuid(id))notFound();
  const sessao=await obterSessao({exigirLoja:true}),gerencia=permite(sessao,"locacao.gerir");
  if(!gerencia&&!permite(sessao,"locacao.vender"))return <MoldeReal sessao={sessao}><TituloPagina titulo="Contrato de locação"/><Aviso tom="aviso">Seu papel não consulta locações.</Aviso></MoldeReal>;
  const r=await consultarFicha(sessao.supabase,id,gerencia);
  if(r.estado==="nao_encontrado")notFound();
  if(r.estado!=="ok")return <MoldeReal sessao={sessao}><TituloPagina titulo="Contrato de locação"/><Aviso tom="aviso">Não foi possível consultar o contrato.</Aviso><BotaoLink href="/locacoes">Voltar</BotaoLink></MoldeReal>;
  const f=r.dados,p=f.preparacao;
  const abertas=f.parcelas.filter(m=>m.tipo==="mensalidade"&&m.situacao==="aberta");
  const hoje=new Intl.DateTimeFormat("en-CA",{timeZone:"America/Sao_Paulo",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date());

  return <MoldeReal sessao={sessao}>
    <TituloPagina titulo={"Locação nº "+f.numero} subtitulo={f.cliente} acao={<BotaoLink href="/locacoes" variante="secundario">Voltar às locações</BotaoLink>}/>
    <div className="mt-4 grid gap-4">
      <Cartao titulo="Contrato" icone={Smartphone}><ListaDados itens={[["Aparelho",f.aparelho],["IMEI",f.imei],["Situação",<Selo tom="neutro">{SITUACOES[f.situacao]}</Selo>],["Mensalidade",brl(f.mensalidade)],["Caução contratada",brl(f.caucao)],["Opção de compra",f.modalidade===null?"Não contratada":f.modalidade==="incluido_na_ultima"?"Incluída na última mensalidade":"Residual separado"],["Valor de exercício",f.preco===null?"—":brl(f.preco)]]}/></Cartao>
      {f.situacao==="proposta"&&permite(sessao,"locacao.vender")&&<Cartao titulo="Registrar entrega"><FormularioEntrega contrato={f.id} total={f.caucao+f.mensalidade}/></Cartao>}
      {f.situacao==="proposta"&&(gerencia||permite(sessao,"locacao.vender"))&&<Cartao titulo="Cancelar proposta"><FormularioCancelarProposta contrato={f.id}/></Cartao>}
      <Cartao titulo="Parcelas" subtitulo="Situação registrada no sistema; não representa conciliação bancária.">
        <Tabela legenda="Parcelas do contrato" colunas={["Parcela","Vencimento","Valor","Situação","Pago registrado"]} alinharDireita={[2,4]}>
          {f.parcelas.map(m=><tr key={m.id}><Celula>{m.tipo==="caucao"?"Caução":"Mensalidade "+m.numero}</Celula><Celula>{dataLocacao(m.vencimento)}</Celula><Celula className="text-right numeros">{brl(m.valor)}</Celula><Celula>{({aberta:"Aberta",paga:"Paga registrada",cancelada:"Cancelada"} as Record<string,string>)[m.situacao]}</Celula><Celula className="text-right numeros">{m.pago===null?"—":brl(m.pago)}</Celula></tr>)}
        </Tabela>
      </Cartao>
      {gerencia&&(f.situacao==="ativo"||f.situacao==="encerrado")&&abertas.length>0&&<Cartao titulo="Registrar recebimento"><FormularioRecebimento contrato={f.id} parcelas={abertas} hoje={hoje}/></Cartao>}
      {gerencia&&podeSolicitarCompra(f)&&<Cartao titulo="Manifestação de compra"><FormularioManifestacaoCompra contrato={f.id}/></Cartao>}
      {p&&<Cartao titulo="Conferência para transferência" icone={ShieldCheck}><Aviso tom="aviso" titulo="Transferência ainda não autorizada">A quitação local não transfere a propriedade nem libera o gerenciamento do aparelho.</Aviso>
        <ListaDados className="mt-3" itens={[["Mensalidades registradas",p.pagas+" / "+p.previstas],["Alocações coerentes",p.coerentes+" / "+p.previstas],["Valores a conferir",p.valoresAConferir],["Manifestação registrada",p.pedido?"Sim":"Não"],["Posição do aparelho",p.posicao?"Coerente":"A conferir"],["Caução sem destinação",brl(p.caucaoPendente)]]}/>
        <ul className="mt-3 list-disc pl-5 text-sm">{p.bloqueios.map(b=><li key={b}>{Object.hasOwn(BLOQUEIOS,b)?BLOQUEIOS[b]:"Conferência adicional necessária"}</li>)}</ul>
      </Cartao>}
    </div>
  </MoldeReal>;
}
