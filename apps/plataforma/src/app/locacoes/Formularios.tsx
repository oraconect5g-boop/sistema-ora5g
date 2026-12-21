"use client";
import { useActionState,useState } from "react";
import { Aviso,Botao } from "../../componentes/ui";
import { brl } from "../../lib/formato";
import { CAMPO,INICIAL,MEIOS } from "../../lib/locacao/formularios";
import type { PlanoLocacao } from "../../lib/locacao/planos";
import { BuscaDeCliente } from "../clientes/BuscaDeCliente";
import { devolverLocacao, salvarPlanoLocacao, criarPropostaLocacao, entregarLocacao, receberLocacao, cancelarPropostaLocacao, solicitarCompraLocacao, compensarRecebimentoLocacao, restituirCaucaoLocacao } from "./acoes";
const reais=(v:number)=>(v/100).toFixed(2).replace(".",",");
export function FormularioPlano({atual=null,sku=""}:{atual?:PlanoLocacao|null;sku?:string}){
  const [e, acao, pendente] = useActionState(salvarPlanoLocacao, INICIAL);
  const v=(k:string,inicial="")=>e.valores[k]??inicial;
  return <form action={acao} className="space-y-4">
    <input type="hidden" name="plano" value={atual?.id??""}/>
    {e.erro&&<Aviso tom="aviso">{e.erro}</Aviso>}
    <fieldset disabled={pendente} className="grid gap-3 sm:grid-cols-2">
      <label className="text-sm font-medium">Nome do plano<input name="nome" required minLength={3} maxLength={60} defaultValue={v("nome",atual?.nome)} className={CAMPO}/></label>
      <label className="text-sm font-medium">SKU exato do aparelho<input name="sku" required maxLength={80} defaultValue={v("sku",sku)} className={CAMPO}/></label>
      <label className="text-sm font-medium">Mensalidade (R$)<input name="mensalidade" required inputMode="decimal" defaultValue={v("mensalidade",atual?reais(atual.mensalidade):"")} className={CAMPO}/></label>
      <label className="text-sm font-medium">Prazo (3 a 36 meses)<input name="prazo" type="number" required min={3} max={36} defaultValue={v("prazo",atual?String(atual.prazo):"")} className={CAMPO}/></label>
      <label className="text-sm font-medium">Caução (R$, zero se não houver)<input name="caucao" required inputMode="decimal" defaultValue={v("caucao",atual?reais(atual.caucao):"")} className={CAMPO}/></label>
      <label className="text-sm font-medium">Versão do contrato<input name="versao" required minLength={2} maxLength={40} defaultValue={v("versao",atual?.versao)} className={CAMPO}/></label>
      <label className="text-sm font-medium">Multa (pontos-base; 100 = 1%)<input name="multa" type="number" required min={0} max={200} defaultValue={v("multa",atual?String(atual.multa):"")} className={CAMPO}/></label>
      <label className="text-sm font-medium">Juros mensais (pontos-base; 100 = 1%)<input name="juros" type="number" required min={0} max={100} defaultValue={v("juros",atual?String(atual.juros):"")} className={CAMPO}/></label>
      <label className="text-sm font-medium">Opção de compra<select name="modalidade" defaultValue={v("modalidade",atual?.modalidade??"")} className={CAMPO}><option value="">Sem opção</option><option value="incluido_na_ultima">Incluída na última mensalidade</option><option value="residual_separado">Residual separado</option></select></label>
      <label className="text-sm font-medium">Valor de exercício (R$; vazio se não houver opção)<input name="compra" inputMode="decimal" defaultValue={v("compra",atual?.compra!=null?reais(atual.compra):"")} className={CAMPO}/></label>
      <label className="text-sm font-medium">Situação<select name="ativo" defaultValue={v("ativo",atual?.ativo?"sim":"nao")} className={CAMPO}><option value="nao">Inativo</option><option value="sim">Ativo</option></select></label>
      <label className="text-sm font-medium sm:col-span-2">Motivo do cadastro ou alteração<input name="motivo" required minLength={3} maxLength={300} defaultValue={v("motivo")} className={CAMPO}/></label>
    </fieldset>
    <p className="text-sm text-suave">Use somente condições comerciais aprovadas. Alterações valem para novas propostas, não modificam contratos existentes.</p>
    <Botao type="submit" disabled={pendente}>{pendente?"Salvando…":"Salvar plano"}</Botao>
  </form>;
}
export function FormularioProposta({planos,chave,completa}:{planos:PlanoLocacao[];chave:string;completa:boolean}){
  const [e, acao, pendente] = useActionState(criarPropostaLocacao, INICIAL);
  const [chaveEstavel] = useState(chave);
  return <form action={acao} className="space-y-4">
    <input type="hidden" name="chave" value={chaveEstavel}/>
    {e.erro&&<Aviso tom="aviso">{e.erro}</Aviso>}
    <fieldset disabled={pendente} className="space-y-4">
      <div><p className="text-sm font-medium mb-2">Cliente</p><BuscaDeCliente modo="escolher" completa={completa}/></div>
      <label className="block text-sm font-medium">Plano<select name="plano" required defaultValue={e.valores.plano??""} className={CAMPO}><option value="" disabled>Escolha o plano</option>
        {planos.map(p=><option value={p.id} key={p.id}>{p.nome} · {p.aparelho} · {brl(p.mensalidade)}/mês · {p.prazo} meses · caução {brl(p.caucao)}</option>)}</select></label>
      <label className="block text-sm font-medium">IMEI completo do aparelho (primeiro ou segundo)<input name="imei" required inputMode="numeric" minLength={15} maxLength={30} defaultValue={e.valores.imei??""} autoComplete="off" className={CAMPO}/></label>
      <label className="block text-sm font-medium">Dia do vencimento (1 a 28)<input name="dia" type="number" required min={1} max={28} defaultValue={e.valores.dia??""} className={CAMPO}/></label>
    </fieldset>
    <Aviso>Cria somente uma proposta. Confira na ficha as condições registradas no momento da criação antes de assinar ou entregar. Não registra pagamento nem entrega ou baixa de estoque.</Aviso>
    <Botao type="submit" disabled={pendente}>{pendente?"Registrando…":"Criar proposta"}</Botao>
  </form>;
}
export function FormularioEntrega({contrato,total}:{contrato:string;total:number}){
  const [e, acao, pendente] = useActionState(entregarLocacao, INICIAL);
  return <form action={acao} className="space-y-4">
    <input type="hidden" name="contrato" value={contrato}/>
    {e.erro&&<Aviso tom="aviso">{e.erro}</Aviso>}
    <Aviso tom="aviso" titulo="Entrega com efeitos no estoque e caixa">Confira a assinatura do contrato e a entrada efetivamente recebida. Valor esperado: {brl(total)}. Nenhuma cobrança será enviada ao fornecedor por este formulário.</Aviso>
    <fieldset disabled={pendente} className="space-y-3">
      <label className="block text-sm font-medium">Referência do contrato assinado<input name="assinatura" required minLength={3} maxLength={200} defaultValue={e.valores.assinatura??""} className={CAMPO}/></label>
      <label className="block text-sm font-medium">Meio de recebimento<select name="meio" required defaultValue={e.valores.meio??""} className={CAMPO}><option value="" disabled>Escolha</option>{Object.entries(MEIOS).map(([k,v])=><option value={k} key={k}>{v}</option>)}</select></label>
      <label className="block text-sm font-medium">Referência do comprovante<input name="referencia" required minLength={3} maxLength={120} defaultValue={e.valores.referencia??""} className={CAMPO}/></label>
      <label className="block text-sm font-medium">Valor efetivamente recebido (R$)<input name="valor" required inputMode="decimal" defaultValue={e.valores.valor??""} className={CAMPO}/></label>
      <label className="flex gap-2 items-start text-sm"><input type="checkbox" name="confirmacao" value="sim" required className="mt-1 size-4 accent-acao"/>Conferi as condições registradas nesta ficha, a versão do contrato assinado, o aparelho e o recebimento. Estou registrando a entrega física.</label>
    </fieldset>
    <Botao type="submit" disabled={pendente}>{pendente?"Registrando…":"Registrar entrega"}</Botao>
  </form>;
}


export function FormularioRecebimento({contrato,parcelas,hoje}:{contrato:string;parcelas:{id:string;numero:number;vencimento:string|null;valor:number}[];hoje:string}){
  const [e, acao, pendente] = useActionState(receberLocacao, INICIAL);
  const [escolhidas,escolher]=useState<string[]>([]);
  const principal=parcelas.filter(p=>escolhidas.includes(p.id)).reduce((v,p)=>v+p.valor,0);
  return <form action={acao} className="space-y-4">
    <input type="hidden" name="contrato" value={contrato}/>
    {e.erro&&<Aviso tom="aviso">{e.erro}</Aviso>}
    <Aviso>Registre somente recebimento efetivamente conferido. Este formulário não gera cobrança nem comprova liquidação bancária. Para pagamento agrupado, o banco exige o valor exato das parcelas e encargos na data informada.</Aviso>
    <fieldset disabled={pendente} className="space-y-3">
      <legend className="font-medium text-sm">Mensalidades a receber</legend>
      <div className="max-h-64 overflow-y-auto space-y-1">
        {parcelas.map(p=><label key={p.id} className="flex items-center gap-2 min-h-10 text-sm"><input type="checkbox" name="parcelas" value={p.id} checked={escolhidas.includes(p.id)} onChange={ev=>escolher(ids=>ev.target.checked?[...ids,p.id]:ids.filter(id=>id!==p.id))} className="size-4 accent-acao"/>Mensalidade {p.numero} · {p.vencimento?.split("-").reverse().join("/")??"—"} · {brl(p.valor)}</label>)}
      </div>
      <p className="text-sm font-semibold">Principal selecionado: {brl(principal)} ({escolhidas.length} mensalidades). Confira os encargos antes de registrar.</p>
      <label className="block text-sm font-medium">Dia do pagamento<input type="date" name="pago_em" required max={hoje} defaultValue={e.valores.pago_em??hoje} className={CAMPO}/></label>
      <label className="block text-sm font-medium">Meio<select name="meio" required defaultValue={e.valores.meio??""} className={CAMPO}><option value="" disabled>Escolha</option>{Object.entries(MEIOS).map(([k,v])=><option value={k} key={k}>{v}</option>)}</select></label>
      <label className="block text-sm font-medium">Referência do comprovante<input name="referencia" required minLength={3} maxLength={120} defaultValue={e.valores.referencia??""} className={CAMPO}/></label>
      <label className="block text-sm font-medium">Valor recebido (R$)<input name="valor" required inputMode="decimal" defaultValue={e.valores.valor??""} className={CAMPO}/></label>
      <label className="flex gap-2 items-start text-sm"><input type="checkbox" name="confirmacao" value="sim" required className="mt-1 size-4 accent-acao"/>Conferi o recebimento, seu comprovante e as mensalidades selecionadas.</label>
    </fieldset>
    <Botao type="submit" disabled={pendente||escolhidas.length===0}>{pendente?"Registrando…":"Registrar recebimento"}</Botao>
  </form>;
}

export function FormularioCancelarProposta({contrato}:{contrato:string}){
  const [e, acao, pendente] = useActionState(cancelarPropostaLocacao, INICIAL);
  return <form action={acao} className="space-y-3">
    <input type="hidden" name="contrato" value={contrato}/>
    {e.erro&&<Aviso tom="aviso">{e.erro}</Aviso>}
    <Aviso tom="aviso" titulo="Cancelar somente a proposta">Esta operação encerra a proposta sem entrega. Não devolve valores, não movimenta estoque e não cancela contratos já entregues.</Aviso>
    <fieldset disabled={pendente} className="space-y-3">
      <label className="block text-sm font-medium">Motivo do cancelamento<input name="motivo" required minLength={3} maxLength={300} defaultValue={e.valores.motivo??""} className={CAMPO}/></label>
      <label className="flex gap-2 items-start text-sm"><input type="checkbox" name="confirmacao" value="sim" required className="mt-1 size-4 accent-acao"/>Confirmei que a proposta não foi entregue e desejo cancelá-la.</label>
    </fieldset>
    <Botao type="submit" variante="secundario" disabled={pendente}>{pendente?"Cancelando…":"Cancelar proposta"}</Botao>
  </form>;
}

export function FormularioManifestacaoCompra({contrato}:{contrato:string}){
  const [e, acao, pendente] = useActionState(solicitarCompraLocacao, INICIAL);
  return <form action={acao} className="space-y-3">
    <input type="hidden" name="contrato" value={contrato}/>
    {e.erro&&<Aviso tom="aviso">{e.erro}</Aviso>}
    <Aviso tom="aviso">Registre somente a manifestação expressa do cliente. Este pedido aguarda conferência: não cobra valor residual, não transfere propriedade, não libera o gerenciamento do aparelho.</Aviso>
    <fieldset disabled={pendente} className="space-y-3">
      <label className="block text-sm font-medium">Referência da manifestação do cliente<input name="manifestacao" required minLength={3} maxLength={200} defaultValue={e.valores.manifestacao??""} className={CAMPO}/></label>
      <label className="flex gap-2 items-start text-sm"><input type="checkbox" name="confirmacao" value="sim" required className="mt-1 size-4 accent-acao"/>Conferi a manifestação expressa do cliente pela opção de compra contratada.</label>
    </fieldset>
    <Botao type="submit" disabled={pendente}>{pendente?"Registrando…":"Registrar manifestação"}</Botao>
  </form>;
}

export function FormularioCompensacao({contrato,recebimentos}:{contrato:string;recebimentos:{id:string;referencia:string;valor:number;meio:keyof typeof MEIOS}[]}){
  const [e, acao, pendente] = useActionState(compensarRecebimentoLocacao, INICIAL);
  return <form action={acao} className="space-y-3">
    <input type="hidden" name="contrato" value={contrato}/>
    {e.erro&&<Aviso tom="aviso">{e.erro}</Aviso>}
    <Aviso tom="aviso">A compensação integral reabre todas as mensalidades do recebimento. Não envia estorno ao provedor. Em dinheiro, registra a saída no caixa conforme as regras do banco.</Aviso>
    <fieldset disabled={pendente} className="space-y-3">
      <label className="block text-sm font-medium">Recebimento<select name="recebimento" required defaultValue={e.valores.recebimento??""} className={CAMPO}><option value="" disabled>Escolha</option>{recebimentos.map(r=><option key={r.id} value={r.id}>{r.referencia} · {MEIOS[r.meio]} · {brl(r.valor)}</option>)}</select></label>
      <label className="block text-sm font-medium">Tipo<select name="tipo" required defaultValue={e.valores.tipo??""} className={CAMPO}><option value="" disabled>Escolha</option><option value="correcao_registro">Correção de registro</option><option value="devolucao_confirmada">Devolução efetivamente confirmada</option></select></label>
      <label className="block text-sm font-medium">Motivo<input name="motivo" required minLength={3} maxLength={300} defaultValue={e.valores.motivo??""} className={CAMPO}/></label>
      <label className="block text-sm font-medium">Referência da prova<input name="comprovante" required minLength={3} maxLength={120} defaultValue={e.valores.comprovante??""} className={CAMPO}/></label>
      <label className="flex gap-2 items-start text-sm"><input type="checkbox" name="confirmacao" value="sim" required className="mt-1 size-4 accent-acao"/>Conferi o fato original e a prova da compensação integral.</label>
    </fieldset>
    <Botao type="submit" variante="secundario" disabled={pendente}>{pendente?"Registrando…":"Registrar compensação"}</Botao>
  </form>;
}
export function FormularioRestituicao({contrato,saldo,chave,hoje,numerario}:{contrato:string;saldo:number;chave:string;hoje:string;numerario:boolean}){
  const [e, acao, pendente] = useActionState(restituirCaucaoLocacao, INICIAL);
  const [chaveEstavel] = useState(chave);
  return <form action={acao} className="space-y-3">
    <input type="hidden" name="contrato" value={contrato}/><input type="hidden" name="chave" value={chaveEstavel}/>
    {e.erro&&<Aviso tom="aviso">{e.erro}</Aviso>}
    <Aviso tom="aviso">Saldo registrado da caução: {brl(saldo)}. Registre apenas restituição autorizada e conferida. Não determina desconto, retenção ou direito à restituição, nem inicia pagamento externo.</Aviso>
    <fieldset disabled={pendente} className="space-y-3">
      <label className="block text-sm font-medium">Valor (R$)<input name="valor" required inputMode="decimal" defaultValue={e.valores.valor??""} className={CAMPO}/></label>
      <label className="block text-sm font-medium">Meio<select name="meio" required defaultValue={e.valores.meio??""} className={CAMPO}><option value="" disabled>Escolha</option>{Object.entries(MEIOS).filter(([k])=>k!=="dinheiro"||numerario).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label>
      <label className="block text-sm font-medium">Data da restituição<input type="date" name="restituido_em" required max={hoje} defaultValue={e.valores.restituido_em??hoje} className={CAMPO}/></label>
      <label className="block text-sm font-medium">Referência do comprovante<input name="referencia" required minLength={3} maxLength={120} defaultValue={e.valores.referencia??""} className={CAMPO}/></label>
      <label className="block text-sm font-medium">Referência da autorização<input name="autorizacao" required minLength={3} maxLength={120} defaultValue={e.valores.autorizacao??""} className={CAMPO}/></label>
      <label className="block text-sm font-medium">Motivo<input name="motivo" required minLength={3} maxLength={300} defaultValue={e.valores.motivo??""} className={CAMPO}/></label>
      <label className="flex gap-2 items-start text-sm"><input type="checkbox" name="confirmacao" value="sim" required className="mt-1 size-4 accent-acao"/>Conferi a autorização, o valor e a restituição registrada.</label>
    </fieldset>
    <Botao type="submit" disabled={pendente}>{pendente?"Registrando…":"Registrar restituição"}</Botao>
  </form>;
}

export function FormularioDevolucao({ contrato }: { contrato: string }) {
  const [e, acao, pendente] = useActionState(devolverLocacao, INICIAL);
  return <form action={acao} className="space-y-3">
    <input type="hidden" name="contrato" value={contrato}/>
    {e.erro && <Aviso tom="aviso">{e.erro}</Aviso>}
    <Aviso tom="aviso">A devolução encerra o contrato e cancela parcelas abertas com vencimento futuro. A caução é tratada à parte. O avariado fica bloqueado nesta loja até decisão da gerência.</Aviso>
    <fieldset disabled={pendente} className="grid gap-3">
      <label>IMEI do aparelho recebido (primeiro ou segundo)<input name="imei" inputMode="numeric" autoComplete="off" required pattern="[0-9]{15}" maxLength={15} className={CAMPO}/></label>
      <label>Condição<select name="condicao" required defaultValue={e.valores.condicao ?? ""} className={CAMPO}>
        <option value="">Selecione</option><option value="seminovo">Seminovo</option><option value="avariado">Avariado</option>
      </select></label>
      <label>Motivo e estado do aparelho<input name="motivo" required minLength={3} maxLength={300} defaultValue={e.valores.motivo ?? ""} className={CAMPO}/></label>
      <label><input type="checkbox" name="confirmacao" value="sim" required/> Recebi e conferi o aparelho nesta loja.</label>
    </fieldset>
    <Botao type="submit" disabled={pendente}>{pendente ? "Registrando…" : "Registrar devolução e encerrar contrato"}</Botao>
  </form>;
}
