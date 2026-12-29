import { isValidElement } from "react";
import { beforeEach, expect, it, vi } from "vitest";

const c = vi.hoisted(()=>({papeis: ["dono"], permissoes: new Set<string>(), consultas: [] as string[]}));
vi.mock("next/navigation",()=>({redirect:(s:string)=>{throw new Error(s);}}));
const reserva="00000000-0000-4000-8000-000000000001";
const variante="00000000-0000-4000-8000-000000000002";
const tabelas: Record<string,unknown[]> = {
  estoque_reservas:[{id:reserva,quantidade:1,variante_id:variante,item_serializado_id:null,criado_em:"2026-12-29T12:00:00Z",chave_idempotencia:"avaria:retorno:00000000-0000-4000-8000-000000000003"}],
  variantes:[{id:variante,nome:"Capa teste",sku:"CAPA"}],
  perdas_avaria:[{reserva_id:reserva,quantidade:1,custo_unitario_centavos:1800,motivo:"Descarte fictício",ocorrido_em:"2026-12-29T12:30:00Z",variante_id:variante}],
};
vi.mock("../../../lib/acesso/sessao",()=>({
  FalhaDoServico:class extends Error{},
  obterSessao:async()=>({situacao:{unidade_id:"loja",unidade_nome:"Loja teste"},molde:{permissoes:c.permissoes,vinculos:c.papeis.map(papel=>({papel,escopo:"organizacao"}))},supabase:{
    from:(nome:string)=>{
      c.consultas.push(nome);
      const q={
        select:()=>q,eq:()=>q,in:()=>q,not:()=>q,order:()=>q,range:()=>q,limit:()=>q,
        then:(resolve:(r:{data:unknown[];error:null})=>unknown)=>Promise.resolve({data:tabelas[nome]??[],error:null}).then(resolve)
      };
      return q;
    }
  }})
}));
import Avarias from "./page";
function texto(x:unknown):string {
  if(typeof x==="string"||typeof x==="number")return String(x);
  if(Array.isArray(x))return x.map(texto).join(" ");
  if(isValidElement<Record<string,unknown>>(x))return texto([x.props.titulo,x.props.subtitulo,x.props.children]);
  return "";
}
beforeEach(()=>{
  c.consultas=[];
  c.papeis=["dono"];
  c.permissoes=new Set(["estoque.consultar","estoque.transferir","venda.cancelar","estoque.ajustar","custo.ver","resultado.ver"]);
});
it("Dono lê a perda pelo custo e pode confirmar descarte; não confunde com reembolso",async()=>{
  const t=texto(await Avarias({searchParams:Promise.resolve({ok:"baixa"})}));
  expect(t).toContain("Confirmar baixa definitiva");
  expect(t).toContain("Perda pelo custo:");
  expect(t).toContain("18,00");
  expect(t).toContain("Nenhuma movimentação de caixa");
  expect(t).toContain("Este fluxo não baixa itens já recebidos em DEFEITOS");
  expect(c.consultas).toContain("perdas_avaria");
});
it("gerência encaminha sem consultar custos nem acessar a confirmação de descarte",async()=>{
  c.papeis=["gerente"];
  c.permissoes.delete("estoque.ajustar");c.permissoes.delete("resultado.ver");
  const t=texto(await Avarias({searchParams:Promise.resolve({})}));
  expect(t).toContain("Encaminhar para DEFEITOS");
  expect(t).not.toContain("Confirmar baixa definitiva");
  expect(c.consultas).not.toContain("perdas_avaria");
});

it("origens candidatas não são garantias; locação e legado sem prova só oferecem encaminhamento",async()=>{
  const original=tabelas.estoque_reservas![0] as Record<string,unknown>;
  try {
    for(const origem of ["retorno","site","devolucao-reaberta","site:reaberta"]) {
      original.chave_idempotencia="avaria:"+origem+":00000000-0000-4000-8000-000000000003";
      const t=texto(await Avarias({searchParams:Promise.resolve({})}));
      expect(t).toContain("Origem indicada:");
      expect(t).toContain("Confirmar baixa definitiva");
    }
    for(const origem of ["locacao","locacao:reaberta","legado","site:malformado"]) {
      original.chave_idempotencia="avaria:"+origem+":00000000-0000-4000-8000-000000000003";
      const t=texto(await Avarias({searchParams:Promise.resolve({})}));
      expect(t).not.toContain("Confirmar baixa definitiva");
      expect(t).toContain("Encaminhar para DEFEITOS");
      expect(t).toContain(origem.startsWith("locacao")?"Locação (baixa não disponível)":"Origem não comprovada");
    }
  } finally {original.chave_idempotencia="avaria:retorno:00000000-0000-4000-8000-000000000003";}
});
it("histórico recusa quantidade fracionada ou inválida e valor fora do inteiro seguro, também na multiplicação",async()=>{
  const baixa=tabelas.perdas_avaria![0] as Record<string,unknown>;
  try {
    Object.assign(baixa,{quantidade:2,custo_unitario_centavos:"1800"});
    expect(texto(await Avarias({searchParams:Promise.resolve({})}))).toContain("36,00");
    for(const [quantidade,custo] of [[0,1800],[-1,1800],[1.5,1800],[1,-1],[1,"9007199254740992"],[2,Number.MAX_SAFE_INTEGER],[1,"1.1"]]) {
      Object.assign(baixa,{quantidade,custo_unitario_centavos:custo});
      await expect(Avarias({searchParams:Promise.resolve({})})).rejects.toThrow();
    }
  } finally {Object.assign(baixa,{quantidade:1,custo_unitario_centavos:1800});}
});
