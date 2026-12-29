"use client";
import { useActionState } from "react";
import { Botao } from "../../componentes/ui";
import { cadastrarMdm } from "./acoes";

const campo="mt-1 block w-full min-h-11 rounded-botao border border-borda bg-white px-3 py-2 text-sm outline-none focus:border-acao focus:ring-2 focus:ring-acao/20";
export function CadastroMdm({chave,unidade}:{chave:string;unidade:string}){
  const [estado, acao, pendente] = useActionState(cadastrarMdm, { erro: "" });
  return <form action={acao} className="grid gap-4 max-w-xl">
    <input type="hidden" name="chave" value={chave}/>
    <input type="hidden" name="unidade" value={unidade}/>
    <label className="block text-sm font-medium">Código patrimonial interno (não use CPF ou IMEI)
      <input className={campo} name="patrimonio" required minLength={3} maxLength={40} pattern={"(?=.*[A-Za-z0-9])[A-Za-z0-9\\-]{3,40}"} autoComplete="off" spellCheck={false}/>
    </label>
    <label className="block text-sm font-medium">Plataforma
      <select className={campo} name="plataforma" required defaultValue=""><option value="" disabled>Selecione…</option><option value="android">Android</option><option value="apple">Apple</option></select>
    </label>
    <label className="block text-sm font-medium">Referência do termo corporativo (código, sem dados pessoais)
      <input className={campo} name="termo" required minLength={6} maxLength={64} pattern={"[A-Za-z0-9\\-]{6,64}"} autoComplete="off" spellCheck={false}/>
    </label>
    <label className="flex min-h-11 gap-3 items-start text-sm"><input type="checkbox" name="corporativo" value="sim" required className="mt-1 accent-acao focus-visible:ring-2 focus-visible:ring-acao"/>Declaro que o aparelho pertence à empresa, é de uso corporativo autorizado e o usuário foi informado. Não se destina a controle por financiamento ou dívida.</label>
    {estado.erro&&<p role="alert" className="text-sm text-suave">{estado.erro}</p>}
    <div><Botao type="submit" disabled={pendente}>{pendente?"Cadastrando…":"Registrar patrimônio"}</Botao></div>
  </form>;
}
