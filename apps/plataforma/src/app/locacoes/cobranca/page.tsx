import {randomUUID} from "node:crypto";
import {redirect} from "next/navigation";
import {MoldeReal} from "../../../componentes/MoldeReal";
import {Aviso,Botao,BotaoLink,Cartao,TituloPagina} from "../../../componentes/ui";
import {permite} from "../../../lib/acesso/molde";
import {obterSessao} from "../../../lib/acesso/sessao";
import {ehUuid} from "../../../lib/acesso/regras";
import {brl} from "../../../lib/formato";
import {dataLocacao} from "../../../lib/locacao/consulta";

const rota="/locacoes/cobranca";
const resultados:Record<string,string>={contato:"Contato realizado",sem_resposta:"Sem resposta",promessa:"Promessa de pagamento",contestacao:"Dívida contestada"};

async function registrar(form:FormData){
  "use server";
  const campo=(k:string)=>String(form.get(k)??"");
  const p_parcela=campo("parcela"),p_chave=campo("chave"),p_retorno=campo("retorno"),p_resultado=campo("resultado");
  const p_contatos=Number(campo("contatos"));
  if(!ehUuid(p_parcela)||!ehUuid(p_chave)||!Object.hasOwn(resultados,p_resultado)||!/^\d{4}-\d{2}-\d{2}$/.test(p_retorno)
    ||!campo("contatos")||!Number.isSafeInteger(p_contatos)||p_contatos<0) redirect(rota+"?aviso=erro");
  const {supabase}=await obterSessao({exigirLoja:true});
  const {error}=await supabase.rpc("cobranca_registrar",{p_origem:campo("origem"),p_parcela,p_chave,p_contatos,p_resultado,p_retorno});
  redirect(rota+"?aviso="+(!error?"ok":error.code==="55000"?"atualizar":"erro"));
}

export default async function Cobranca({searchParams}:{searchParams:Promise<{pagina?:string;aviso?:string}>}){
  const sessao=await obterSessao({exigirLoja:true});
  const params=await searchParams;
  const pagina=Math.max(0,Math.min(10000,Number.parseInt(params.pagina??"",10)||0));
  if(!permite(sessao,"locacao.gerir"))return <MoldeReal sessao={sessao}><TituloPagina titulo="Cobrança de clientes"/><Aviso tom="aviso">Seu perfil não acessa a cobrança.</Aviso></MoldeReal>;
  const {data,error}=await sessao.supabase.rpc("cobranca_fila",{p_pagina:pagina});
  return <MoldeReal sessao={sessao}>
    <TituloPagina titulo="Cobrança de clientes" sobretitulo={sessao.situacao.unidade_nome} subtitulo="Parcelas vencidas da loja. Registrar um contato não envia mensagens nem confirma pagamento."/>
    {params.aviso==="ok"?<Aviso tom="sucesso">Contato registrado.</Aviso>:params.aviso&&<Aviso tom="aviso">{params.aviso==="atualizar"?"A parcela mudou. Confira a fila atualizada.":"Não foi possível registrar. Confira o prazo e os dados."}</Aviso>}
    <div className="mt-4 grid gap-4">
      {error||!data?<Aviso tom="aviso">Consulta indisponível. Tente novamente.</Aviso>:<>
        {!data.length&&<p>Nenhuma parcela vencida nesta página.</p>}
        {data.slice(0,30).map(p=><Cartao key={p.origem+p.parcela} titulo={p.cliente} subtitulo={(p.origem==="locacao"?"Locação ":"Crédito próprio ")+p.referencia+" · Parcela "+p.numero}>
          <p>Vencimento em {dataLocacao(p.vencimento)} · Principal {brl(p.principal)} · Atualizado {brl(p.atualizado)}</p>
          {p.ultimo&&<p>{p.contatos} registro(s) · {resultados[p.ultimo]} · {p.aguardar?"Aguardar até":"Retomar em"} {dataLocacao(p.retorno)}</p>}
          <div className="my-3 flex flex-wrap gap-2">
            {p.origem==="locacao"&&<BotaoLink href={"/locacoes/"+p.contrato}>Ver contrato</BotaoLink>}
            <BotaoLink variante="secundario" href={"/clientes/"+p.cliente_id}>Ficha do cliente</BotaoLink>
          </div>
          <details><summary className="cursor-pointer">Registrar acompanhamento</summary>
            <form action={registrar} className="mt-3 flex flex-wrap items-end gap-3">
              <input type="hidden" name="origem" value={p.origem}/>
              <input type="hidden" name="parcela" value={p.parcela}/>
              <input type="hidden" name="chave" value={randomUUID()}/>
              <input type="hidden" name="contatos" value={p.contatos}/>
              <label>Resultado<select required name="resultado" defaultValue="" className="block min-h-11 rounded-xl border p-2">
                <option value="" disabled>Escolha</option>{Object.entries(resultados).map(([v,t])=><option key={v} value={v}>{t}</option>)}
              </select></label>
              <label>Próximo acompanhamento<input required name="retorno" type="date" className="block min-h-11 rounded-xl border p-2"/></label>
              <Botao type="submit">Registrar</Botao>
            </form>
          </details>
        </Cartao>)}
        {data.length>30&&pagina<10000&&<BotaoLink href={rota+"?pagina="+(pagina+1)}>Próxima</BotaoLink>}
      </>}
      {pagina>0&&<BotaoLink href={rota+"?pagina="+(pagina-1)}>Anterior</BotaoLink>}
    </div>
  </MoldeReal>;
}
