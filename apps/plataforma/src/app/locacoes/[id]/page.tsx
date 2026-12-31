import { PreviaPixAutomatico } from "../../../componentes/PreviaPixAutomatico";
import { conferirVinculoMdm } from "../../../lib/locacao/mdm";
import { randomUUID } from "node:crypto";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Smartphone,ShieldCheck } from "lucide-react";
import { MoldeReal } from "../../../componentes/MoldeReal";
import { Aviso,BotaoLink,Cartao,Celula,ListaDados,Selo,Tabela,TituloPagina } from "../../../componentes/ui";
import { permite } from "../../../lib/acesso/molde";
import { ehUuid } from "../../../lib/acesso/regras";
import { obterSessao } from "../../../lib/acesso/sessao";
import { MEIOS } from "../../../lib/locacao/formularios";
import { brl, dataCurta } from "../../../lib/formato";
import { consultarFicha,dataLocacao,SITUACOES,podeSolicitarCompra,ESTADOS_CREDITO } from "../../../lib/locacao/consulta";
import { FormularioDevolucao,FormularioEntrega,FormularioRecebimento,FormularioCancelarProposta,FormularioManifestacaoCompra,FormularioCompensacao,FormularioRestituicao } from "../Formularios";
import { habilitadaSolicitacao } from "../../../lib/locacao/solicitacao";
import { FormularioDecisao,FormularioSolicitacao } from "../DecisaoCredito";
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
  const numerario=permite(sessao,"caixa.conferir");
  const compensaveis=f.recebimentos.filter(r=>!r.desfeito&&["parcela","agrupado"].includes(r.origem)&&(r.meio!=="dinheiro"||numerario));
  const vencidas=f.parcelas.filter(m=>m.tipo==="mensalidade"&&m.situacao==="aberta"&&m.dias!==null&&m.dias>0)
    .sort((x,y)=>(y.dias??0)-(x.dias??0));
  const totalVencido=vencidas.reduce((s,m)=>s+(m.atualizado??0),0);
  const completo=Number.isSafeInteger(totalVencido)&&vencidas.every(m=>m.atualizado!==null);
  const abertas=f.parcelas.filter(m=>m.tipo==="mensalidade"&&m.situacao==="aberta");
  const hoje=new Intl.DateTimeFormat("en-CA",{timeZone:"America/Sao_Paulo",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date());

  return <MoldeReal sessao={sessao}>
    <TituloPagina titulo={"Locação nº "+f.numero} subtitulo={f.cliente} acao={<BotaoLink href="/locacoes" variante="secundario">Voltar às locações</BotaoLink>}/>
    <div className="mt-4 grid gap-4">
      <Cartao titulo="Contrato" icone={Smartphone}><ListaDados itens={[["Aparelho",f.aparelho],["IMEI",f.imei],["Situação",<Selo key="situacao" tom="neutro">{SITUACOES[f.situacao]}</Selo>],["Mensalidade",brl(f.mensalidade)],["Prazo",f.prazo+" meses"],["Dia de vencimento",f.diaVencimento],["Multa por atraso",(f.multa/100).toFixed(2).replace(".",",")+"%"],["Juros mensais",(f.juros/100).toFixed(2).replace(".",",")+"%"],["Versão do contrato",f.versao],
        ["Referência do contrato assinado",f.entregueEm ? `Registrada na entrega em ${dataCurta(new Date(f.entregueEm))}` : "Sem entrega registrada"],
        ["Caução contratada",brl(f.caucao)],["Opção de compra",f.modalidade===null?"Não contratada":f.modalidade==="incluido_na_ultima"?"Incluída na última mensalidade":"Residual separado"],["Valor de exercício",f.preco===null?"—":brl(f.preco)]]}/></Cartao>
      <Cartao titulo="Análise humana de crédito">
        {f.credito?<><Selo tom={f.credito.estado==="aprovada"?"sucesso":"neutro"}>{ESTADOS_CREDITO[f.credito.estado]}</Selo>
          {f.credito.motivo&&<p className="text-sm">Motivo registrado: {f.credito.motivo}</p>}
          {f.situacao==="proposta"&&f.credito.podeDecidir&&f.credito.etag&&<FormularioDecisao contrato={f.id} etag={f.credito.etag}/>}
        </>:<Aviso tom="aviso">Análise de crédito indisponível nesta versão. Não entregue a proposta.</Aviso>}
      </Cartao>
      {f.situacao==="proposta"&&gerencia&&f.credito?.etag&&ehUuid(sessao.situacao.unidade_id)&&<Cartao titulo="Link privado de solicitação"><FormularioSolicitacao contrato={f.id} unidade={sessao.situacao.unidade_id} etag={f.credito.etag} habilitada={habilitadaSolicitacao()}/></Cartao>}
      {f.situacao==="proposta"&&f.credito?.estado==="aprovada"&&<Cartao titulo="Condições aprovadas"><p>Resumo interno, não contratual, para conferência antes da retirada.</p><BotaoLink href={"/locacoes/"+f.id+"/condicoes"}>Ver condições aprovadas para impressão</BotaoLink></Cartao>}
      {f.situacao==="proposta"&&f.credito?.estado==="aprovada"&&permite(sessao,"locacao.vender")&&<Cartao titulo="Registrar entrega"><FormularioEntrega contrato={f.id} total={f.caucao+f.mensalidade}/></Cartao>}
      {f.situacao==="proposta"&&f.credito?.estado!=="aprovada"&&<Aviso tom="aviso">Entrega bloqueada até decisão de crédito aprovada para as condições desta proposta.</Aviso>}
      {f.situacao==="proposta"&&(gerencia||permite(sessao,"locacao.vender"))&&<Cartao titulo="Cancelar proposta"><FormularioCancelarProposta contrato={f.id}/></Cartao>}
      {gerencia && <Cartao titulo="Vínculo do aparelho para MDM" subtitulo="Conferência local, sem consulta ou comando remoto.">
        <p className="text-sm">{conferirVinculoMdm(f.imei, f.situacao, p?.posicao)}</p>
      </Cartao>}
      {gerencia && f.situacao === "ativo" && <Cartao titulo="Devolução do aparelho" subtitulo={sessao.situacao.unidade_nome}><FormularioDevolucao contrato={f.id}/></Cartao>}
      {gerencia&&["ativo","encerrado"].includes(f.situacao)&&<PreviaPixAutomatico unidade={sessao.situacao.unidade_id} contrato={f.id} supabase={sessao.supabase} carteira="locacao" hoje={hoje}
        parcelas={f.parcelas.map(m=>({...m,centavos:m.valor}))}/>}
      {gerencia&&vencidas.length>0&&<Cartao titulo="Cobrança de mensalidades vencidas" subtitulo="Valores calculados pelo banco para hoje. Confira recebimentos e estornos antes de entrar em contato.">
        <ul className="divide-y divide-borda">
          {vencidas.map(m=><li key={m.id} className="py-2 text-sm">
            <strong>Mensalidade {m.numero}</strong> · {dataLocacao(m.vencimento)} · {m.dias} {m.dias===1?"dia":"dias"} de atraso
            <div className="numeros">Principal {brl(m.valor)} · {m.atualizado===null?"Valor atualizado indisponível":`Encargos ${brl(m.atualizado-m.valor)} · Total ${brl(m.atualizado)}`}</div>
          </li>)}
        </ul>
        <p className="font-semibold">{completo?`Total vencido atualizado ${brl(totalVencido)}`:"Total a conferir"}</p>
      </Cartao>}
      <Cartao titulo="Parcelas" subtitulo="Situação registrada no sistema; não representa conciliação bancária.">
        <Tabela legenda="Parcelas do contrato" colunas={["Parcela","Vencimento","Valor","Situação","Pago registrado"]} alinharDireita={[2,4]}>
          {f.parcelas.map(m=><tr key={m.id}><Celula>{m.tipo==="caucao"?"Caução":"Mensalidade "+m.numero}</Celula><Celula>{dataLocacao(m.vencimento)}</Celula><Celula className="text-right numeros">{brl(m.valor)}</Celula><Celula>{({aberta:"Aberta",paga:"Paga registrada",cancelada:"Cancelada"} as Record<string,string>)[m.situacao]}</Celula><Celula className="text-right numeros">{m.pago===null?"—":brl(m.pago)}</Celula></tr>)}
        </Tabela>
      </Cartao>
      {gerencia&&(f.situacao==="ativo"||f.situacao==="encerrado")&&abertas.length>0&&<Cartao titulo="Registrar recebimento"><FormularioRecebimento contrato={f.id} parcelas={abertas} hoje={hoje}/></Cartao>}
      {gerencia&&<Cartao titulo="Histórico de recebimentos" subtitulo="Registros manuais e suas alocações; não são confirmação bancária.">
        {f.recebimentos.length===0?<Aviso>Nenhum recebimento registrado.</Aviso>:<Tabela legenda="Recebimentos" colunas={["Data / referência","Meio","Origem","Valor","Estado","Parcelas"]} alinharDireita={[3]}>
          {f.recebimentos.map(r=><tr key={r.id}><Celula>{dataLocacao(r.dia)}<div>{r.referencia}</div></Celula><Celula>{MEIOS[r.meio]}</Celula><Celula>{({entrega:"Entrada",parcela:"Mensalidade",agrupado:"Agrupado"} as Record<string,string>)[r.origem]}</Celula><Celula className="text-right numeros">{brl(r.valor)}</Celula><Celula>{r.desfeito?(r.tipo==="devolucao_confirmada"?"Devolução registrada":"Registro corrigido"):"Registrado"}{r.prova&&<div>{r.prova}</div>}</Celula><Celula>{r.alocacoes.map(a=>{const parcela=f.parcelas.find(m=>m.id===a.parcela)!;return <div key={a.parcela}>{parcela.tipo==="caucao"?"Caução":"Mensalidade "+parcela.numero}: {brl(a.valor)}</div>;})}</Celula></tr>)}
        </Tabela>}
      </Cartao>}
      {gerencia&&f.situacao==="ativo"&&compensaveis.length>0&&<Cartao titulo="Compensar recebimento"><FormularioCompensacao contrato={f.id} recebimentos={compensaveis}/></Cartao>}
      {gerencia&&<Cartao titulo="Histórico de restituições de caução">
        {f.restituicoes.length===0?<Aviso>Nenhuma restituição registrada.</Aviso>:<Tabela legenda="Restituições" colunas={["Data","Meio","Valor","Comprovante","Autorização e motivo"]} alinharDireita={[2]}>
          {f.restituicoes.map(r=><tr key={r.id}><Celula>{dataLocacao(r.dia)}</Celula><Celula>{MEIOS[r.meio]}</Celula><Celula className="text-right numeros">{brl(r.valor)}</Celula><Celula>{r.referencia}</Celula><Celula>{r.autorizacao}<div>{r.motivo}</div></Celula></tr>)}
        </Tabela>}
      </Cartao>}
      {gerencia&&permite(sessao,"locacao.planos")&&f.situacao==="encerrado"&&p&&p.caucaoPendente>0&&<Cartao titulo="Registrar restituição de caução"><FormularioRestituicao key={f.restituicoes.map(r=>r.id).join(":")} contrato={f.id} saldo={p.caucaoPendente} chave={"locc:"+randomUUID()} hoje={hoje} numerario={numerario}/></Cartao>}
      {gerencia&&podeSolicitarCompra(f)&&<Cartao titulo="Manifestação de compra"><FormularioManifestacaoCompra contrato={f.id}/></Cartao>}
      {p&&<Cartao titulo="Conferência para transferência" icone={ShieldCheck}><Aviso tom="aviso" titulo="Transferência ainda não autorizada">A quitação local não transfere a propriedade nem libera o gerenciamento do aparelho.</Aviso>
        <ListaDados className="mt-3" itens={[["Mensalidades registradas",p.pagas+" / "+p.previstas],["Alocações coerentes",p.coerentes+" / "+p.previstas],["Valores a conferir",p.valoresAConferir],["Manifestação registrada",p.pedido?"Sim":"Não"],["Posição do aparelho",p.posicao?"Coerente":"A conferir"],["Caução sem destinação",brl(p.caucaoPendente)]]}/>
        <ul className="mt-3 list-disc pl-5 text-sm">{p.bloqueios.map(b=><li key={b}>{Object.hasOwn(BLOQUEIOS,b)?BLOQUEIOS[b]:"Conferência adicional necessária"}</li>)}</ul>
      </Cartao>}
    </div>
  </MoldeReal>;
}
