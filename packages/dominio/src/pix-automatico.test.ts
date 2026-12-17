import { expect, it } from "vitest";
import { avaliarPix } from "./pix-automatico";

const hoje="2026-12-17";
const lista=[hoje,"2027-01-17","2027-02-17"].map((vencimento,i)=>({
  id:String(i+1),numero:i+1,tipo:"credito",centavos:8000,situacao:"aberta",vencimento
}));
it("mantém o calendário assinado e ordena sem alterar a ficha",()=>{
  const copia=[...lista].reverse();
  expect(avaliarPix("credito",copia,"2026-12-16")).toMatchObject({apto:true,hoje:false,frequencia:"MONTHLY",abertas:lista});
  expect(copia[0]?.numero).toBe(3);
});
it("exclui a caução e a mensalidade quitada",()=>{
  const loc=lista.map(p=>({...p,tipo:"mensalidade",situacao:p.numero===1?"paga":"aberta"}));
  const p=avaliarPix("locacao",[{...lista[0]!,id:"c",tipo:"caucao",numero:0,centavos:90000},...loc],"2027-01-17");
  expect(p).toMatchObject({apto:true,hoje:true,centavos:8000,abertas:loc.slice(1)});
});
it.each([{centavos:1},{situacao:"paga"},{situacao:"cancelada"},{vencimento:"2027-01-18"},
  {vencimento:"2027-02-31"},{numero:3},{tipo:"financeira"},{id:"1"}])("bloqueia divergências %j",mudanca=>{
  expect(avaliarPix("credito",lista.map(p=>p.numero===2?{...p,...mudanca}:p),hoje).apto).toBe(false);
});
it("não cria recorrência avulsa nem recupera atraso por débito automático",()=>{
  expect(avaliarPix("credito",lista.slice(0,1),hoje).apto).toBe(false);
  expect(avaliarPix("credito",lista,"2026-12-18").apto).toBe(false);
});
