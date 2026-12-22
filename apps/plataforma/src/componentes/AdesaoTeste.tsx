"use client";
import { useActionState } from "react";
import { BotaoDeEnvio } from "./BotaoDeEnvio";
import { useRouter } from "next/navigation";
import { pedirPixTeste } from "./acoes";

const estadosDaAutorizacao: Record<string, string> = {
  ACTIVE: "Autorização ativa. Confira o pagamento separadamente.",
  CANCELLED: "A autorização das próximas cobranças foi cancelada.",
  EXPIRED: "A autorização chegou ao fim da vigência.",
  REFUSED: "A autorização foi recusada. Confira separadamente o primeiro pagamento.",
};

export function AdesaoTeste({carteira,contrato,unidade,estado,codigo,disponivel}:{
  carteira:string; contrato:string; unidade:string; estado:string; codigo:string|null; disponivel:boolean;
}){
  const router=useRouter();
  const [aviso, acao] = useActionState(pedirPixTeste,"");
  if(estado==="disponivel"&&!disponivel)return null;
  return <section className="my-2 grid gap-2">
    <strong>Sandbox Asaas · Somente dados fictícios</strong>
    {estado==="disponivel"&&!aviso?<form action={acao} className="grid gap-2">
      <input type="hidden" name="carteira" value={carteira}/>
      <input type="hidden" name="contrato" value={contrato}/>
      <input type="hidden" name="unidade" value={unidade}/>
      <label>Cliente de teste na Asaas <input required name="asaas" placeholder="cus_…" maxLength={80} pattern="cus_[A-Za-z0-9_\-]+" className="rounded border p-2"/></label>
      <label><input required type="checkbox" name="confirmado" value="sim"/> Conferi o cliente fictício, o valor e os vencimentos.</label>
      <BotaoDeEnvio enquanto="Solicitando…" className="rounded bg-blue-700 p-2 text-white">Solicitar Pix de teste</BotaoDeEnvio>
    </form>:<>
      <p role="status">{estado==="disponivel"?aviso:estado==="aguardando"?"Aguardando processamento. Atualize para consultar.":Object.hasOwn(estadosDaAutorizacao,estado)?estadosDaAutorizacao[estado]:codigo?"Pix de teste disponível por até cinco minutos.":"Confira a tentativa na Asaas antes de prosseguir."}</p>
      {codigo&&<label>Pix Copia e Cola de teste<textarea readOnly className="w-full rounded border p-2" value={codigo}/></label>}
      <button type="button" className="rounded border p-2" onClick={()=>router.refresh()}>Atualizar situação</button>
    </>}
  </section>;
}
