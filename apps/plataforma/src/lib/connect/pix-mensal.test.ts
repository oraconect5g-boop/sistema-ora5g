import { describe,expect,it } from "vitest";
import { lerCotacaoPixMensal,lerEstadoPixMensal,lerPaginaPixMensal } from "./pix-mensal";
describe("Pix mensal na tela Connect",()=>{
 it("cotação desligada não mostra opção como habilitada",()=>{expect(lerCotacaoPixMensal({valor_centavos:5490,habilitada:false})).toEqual({valor:5490,habilitada:false});expect(lerCotacaoPixMensal({valor_centavos:null,habilitada:true})).toBeNull();});
 it("autorização ativa não se confunde com pagamento e não mostra QR velho",()=>{expect(lerEstadoPixMensal({valor_centavos:5490,inicio:"2026-12-29",estado:"ACTIVE",cancelamento_solicitado:false,codigo:"000201FICTICIO",pagamentos:[]})).toMatchObject({valor:5490,inicio:"2026-12-29",codigo:null,pagamentos:[],rotulo:"Autorização ativa (não comprova pagamento)"});});
 it("pagamento recebido permanece separado da recusa",()=>{expect(lerEstadoPixMensal({valor_centavos:5490,inicio:"2026-12-29",estado:"REFUSED",cancelamento_solicitado:false,pagamentos:[{ciclo:"2026-12-01",situacao:"pago",valor_centavos:5490}]})).toMatchObject({estado:"REFUSED",cancelando:false,pagamentos:[{ciclo:"2026-12-01",situacao:"pago",valor:5490}]});});
 it("ciclo ausente ou inválido não significa nenhum pagamento",()=>{expect(lerEstadoPixMensal({valor_centavos:5490,inicio:"2026-12-29",estado:"ACTIVE",cancelamento_solicitado:false})).toBeNull();expect(lerEstadoPixMensal({valor_centavos:5490,inicio:"2026-12-29",estado:"ACTIVE",cancelamento_solicitado:false,pagamentos:[{ciclo:"errado",situacao:"pago",valor_centavos:5490}]})).toBeNull();});
 it("nova cotação 6200 não substitui mensalidade contratada 5490",()=>{
  expect(lerCotacaoPixMensal({valor_centavos:6200,habilitada:true})?.valor).toBe(6200);
  expect(lerEstadoPixMensal({valor_centavos:5490,inicio:"2026-12-29",estado:"ACTIVE",cancelamento_solicitado:false,pagamentos:[]})).toMatchObject({valor:5490,inicio:"2026-12-29"});
 });
 it("cancelamento solicitado não significa concluído nem exibe QR",()=>{expect(lerEstadoPixMensal({valor_centavos:5490,inicio:"2026-12-29",estado:"CREATED",codigo:"000201FICTICIO",cancelamento_solicitado:true,pagamentos:[]})).toMatchObject({cancelando:true,codigo:null});});
});

describe("página de adesões próprias",()=>{
 const em="2026-12-29T12:00:00.123456+00:00";
 const itens=Array.from({length:50},(_,i)=>({id:"12345678-1234-4234-8234-"+String(50-i).padStart(12,"0"),plano:"1718",valor_centavos:5490,
  inicio:"2026-12-29",solicitado_em:em,estado:"ACTIVE",cancelamento_solicitado:false,linha_final:"****1234"}));
 const proximo={id:itens[49]!.id,em};
 it("preserva microsegundos e cursor exato sem passar por Date",()=>{
  const p=lerPaginaPixMensal({itens,proximo,detalhe:null});
  expect(p?.itens).toHaveLength(50);expect(p?.proximo).toEqual(proximo);
  expect(p?.itens[0]?.em).toBe(em);
  const detalhe={id:itens[0]!.id,plano:"1718",linha_final:"****1234"};
  expect(lerPaginaPixMensal({itens,proximo,detalhe})?.detalhe).toEqual({id:detalhe.id,plano:"1718",linhaFinal:"****1234"});
  expect(lerPaginaPixMensal({itens,proximo,detalhe:{...detalhe,linha_final:"****9999"}})).toBeNull();
 });
 it("página parcial inválida, duplicata, cursor divergente e número exposto não viram vazio",()=>{
  for(const r of [{itens:[itens[0],{}],proximo:null,detalhe:null},{itens:[itens[0],itens[0]],proximo:null,detalhe:null},{itens,proximo:{...proximo,em:"2026-12-29T12:00:00.123Z"},detalhe:null},
   {itens:[{...itens[0],linha_final:"41999991234"}],proximo:null,detalhe:null},{itens:[]}])expect(lerPaginaPixMensal(r)).toBeNull();
  expect(lerPaginaPixMensal({itens:[],proximo:null,detalhe:null})).toEqual({itens:[],proximo:null,detalhe:null});
 });
});
