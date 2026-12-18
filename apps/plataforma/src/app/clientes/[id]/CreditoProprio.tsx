import { PreviaPixAutomatico } from "../../../componentes/PreviaPixAutomatico";
import { registrarCredito } from "./acoes";
import { Aviso,Botao,BotaoLink,Cartao } from "../../../componentes/ui";
import { obterSessao } from "../../../lib/acesso/sessao";
import { brl } from "../../../lib/formato";
import { dataLocacao } from "../../../lib/locacao/consulta";
import { CAMPO } from "../../../lib/locacao/formularios";
import { ParcelasAssinadas } from "./ParcelasAssinadas";

export async function CreditoProprio({sessao,cliente,aviso}:{sessao:Awaited<ReturnType<typeof obterSessao>>;cliente:string;aviso?:string}){
  const loja=sessao.situacao.unidade_id;
  if(!loja)return null;
  const {data,error}=await sessao.supabase.rpc("credito_do_cliente",{p_cliente:cliente});
  if(error?.code==="42501")return null;
  const hoje=new Intl.DateTimeFormat("en-CA",{timeZone:"America/Sao_Paulo",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date());
  const vinculo=<><input type="hidden" name="cliente" value={cliente}/><input type="hidden" name="loja" value={loja}/></>;
  return <Cartao titulo="Crédito próprio" id="credito" subtitulo={sessao.situacao.unidade_nome}>
    {error||!data?<Aviso tom="aviso">Carteira indisponível. Confira a conexão antes de cadastrar.</Aviso>:<>
      {aviso==="registrado"||aviso==="quitada"?<Aviso tom="sucesso">{aviso==="registrado"?"Contrato registrado.":"Quitação registrada."}</Aviso>:aviso&&<Aviso tom="aviso">{aviso==="duplicado"?"O número já está cadastrado na rede.":"Confira loja, contrato, datas e valores. Consulte a lista antes de repetir."}</Aviso>}
      <p className="my-2 text-sm">Para contratos já assinados. Este controle não cria venda nem movimenta o caixa.</p>
      <details><summary className="cursor-pointer">Cadastrar contrato assinado</summary>
        <form action={registrarCredito} className="my-3 grid gap-3">{vinculo}
          <label>Número do contrato<input name="referencia" required maxLength={80} className={CAMPO}/></label>
          <label>Assinatura<input name="data" required type="date" className={CAMPO}/></label>
          <ParcelasAssinadas/>
          <label><input name="confirmar" value="sim" type="checkbox" required/> Conferi o contrato assinado e as parcelas em ordem de vencimento.</label>
          <Botao type="submit">Registrar contrato</Botao>
        </form>
      </details>
      {data.map(p=><section className="my-3 border-t py-2" key={p.parcela}>
        <p>Contrato {p.referencia} · Assinado em {dataLocacao(p.assinatura)}</p>
        {p.numero===1 && <PreviaPixAutomatico unidade={sessao.situacao.unidade_id} contrato={p.contrato} supabase={sessao.supabase} carteira="credito" hoje={hoje} parcelas={data.filter(x=>x.contrato===p.contrato).map(x=>({
          id:x.parcela,numero:x.numero,vencimento:x.vencimento,centavos:x.centavos,tipo:"credito",situacao:x.quitada?"paga":"aberta"
        }))}/>}
        <p>Parcela {p.numero} · {brl(p.centavos)} · Vencimento em {dataLocacao(p.vencimento)}</p>
        {p.quitada?<p>Quitada em {dataLocacao(p.quitada)}</p>:<details><summary className="cursor-pointer">Registrar quitação integral</summary>
          <form action={registrarCredito} className="my-2 grid gap-2">{vinculo}
            <input type="hidden" name="parcela" value={p.parcela}/>
            <label>Data do pagamento<input type="date" name="data" required className={CAMPO}/></label>
            <label>Referência do comprovante<input name="comprovante" required minLength={3} maxLength={100} className={CAMPO}/></label>
            <label><input name="confirmar" value="sim" type="checkbox" required/> Conferi o recebimento integral de {brl(p.centavos)}.</label>
            <Botao type="submit">Registrar quitação</Botao>
          </form>
        </details>}
      </section>)}
      <BotaoLink variante="secundario" href="/locacoes/cobranca">Consultar cobranças vencidas</BotaoLink>
    </>}
  </Cartao>;
}
