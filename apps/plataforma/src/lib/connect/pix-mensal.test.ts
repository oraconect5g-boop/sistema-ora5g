import { describe,expect,it } from "vitest";
import { lerCotacaoPixMensal,lerEstadoPixMensal } from "./pix-mensal";
describe("Pix mensal na tela Connect",()=>{
 it("cotação desligada não mostra opção como habilitada",()=>{expect(lerCotacaoPixMensal({valor_centavos:5490,habilitada:false})).toEqual({valor:5490,habilitada:false});expect(lerCotacaoPixMensal({valor_centavos:null,habilitada:true})).toBeNull();});
 it("autorização ativa não se confunde com pagamento e não mostra QR velho",()=>{expect(lerEstadoPixMensal({estado:"ACTIVE",codigo:"000201FICTICIO",pagamentos:[]})).toMatchObject({codigo:null,pagamentos:[],rotulo:"Autorização ativa (não comprova pagamento)"});});
 it("pagamento recebido permanece separado da recusa",()=>{expect(lerEstadoPixMensal({estado:"REFUSED",pagamentos:[{ciclo:"2026-12-01",situacao:"pago",valor_centavos:5490}]})).toMatchObject({estado:"REFUSED",pagamentos:[{ciclo:"2026-12-01",situacao:"pago",valor:5490}]});});
 it("cancelamento solicitado não significa concluído nem exibe QR",()=>{expect(lerEstadoPixMensal({estado:"CREATED",codigo:"000201FICTICIO",cancelamento_solicitado:true})).toMatchObject({cancelando:true,codigo:null});});
});
