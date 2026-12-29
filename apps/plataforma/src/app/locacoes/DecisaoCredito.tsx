"use client";
import { useActionState } from "react";
import { Aviso,Botao } from "../../componentes/ui";
import { CAMPO,INICIAL } from "../../lib/locacao/formularios";
import { decidirCreditoLocacao,definirAlcadaLocacao } from "./acoes";

export function FormularioDecisao({contrato,etag}:{contrato:string;etag:string}){
  const [e, acao, pendente] = useActionState(decidirCreditoLocacao, INICIAL);
  return <form action={acao} className="space-y-3">
    <input type="hidden" name="contrato" value={contrato}/><input type="hidden" name="etag" value={etag}/>
    {e.erro&&<Aviso tom="aviso">{e.erro}</Aviso>}
    <Aviso>Decisão humana, vinculada às condições exibidas. Não é consulta de score nem validação de documentos. Para refazer uma decisão, cancele e crie outra proposta.</Aviso>
    <fieldset disabled={pendente} className="space-y-3">
      <label className="block">Decisão<select name="decisao" required defaultValue={e.valores.decisao??""} className={CAMPO}><option value="">Escolha</option><option value="aprovada">Aprovar</option><option value="reprovada">Reprovar</option></select></label>
      <label className="block">Motivo mínimo (não inclua dados pessoais)<input name="motivo" required minLength={3} maxLength={200} defaultValue={e.valores.motivo??""} className={CAMPO}/></label>
      <label className="flex gap-2"><input type="checkbox" name="confirmacao" value="sim" required/>Conferi as condições e confirmo minha decisão.</label>
    </fieldset>
    <Botao type="submit" disabled={pendente}>{pendente?"Registrando…":"Registrar decisão"}</Botao>
  </form>;
}

export function FormularioAlcada({vinculo,unidade,ativo}:{vinculo:string;unidade:string;ativo:boolean}){
  const [e, acao, pendente] = useActionState(definirAlcadaLocacao, INICIAL);
  return <form action={acao} className="space-y-2">
    <input type="hidden" name="vinculo" value={vinculo}/><input type="hidden" name="unidade" value={unidade}/><input type="hidden" name="ativo" value={ativo?"nao":"sim"}/>
    {e.erro&&<Aviso tom="aviso">{e.erro}</Aviso>}
    <fieldset disabled={pendente} className="space-y-2">
      <label className="block">Motivo (sem dados pessoais)<input name="motivo" required minLength={3} maxLength={200} defaultValue={e.valores.motivo??""} className={CAMPO}/></label>
      <label className="flex gap-2"><input type="checkbox" name="confirmacao" value="sim" required/>Confirmo {ativo?"revogar":"autorizar"} a alçada nesta loja.</label>
    </fieldset>
    <Botao type="submit" disabled={pendente} variante="secundario">{ativo?"Revogar autorização":"Autorizar gerente"}</Botao>
  </form>;
}
