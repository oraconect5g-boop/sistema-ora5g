// J01: seletor real em renderização sintética; nenhum login, escolha real de loja ou uso de credenciais.
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const A = "00000000-0000-4000-8000-0000000000aa", B = "00000000-0000-4000-8000-0000000000bb";
const cenario = vi.hoisted(() => ({
  unidade: null as string | null,
  vinculos: [] as { papel: string; escopo: string; unidade_id: string | null }[],
  rpc: vi.fn(),
}));
vi.mock("../../lib/acesso/sessao",()=>({
  FalhaDoServico: class extends Error {},
  obterSessao: async()=>({
    situacao:{unidade_id:cenario.unidade,turno_termina_em:"2099-01-01T15:00:00Z"},
    molde:{vinculos:cenario.vinculos},
    supabase:{from:()=>({select:()=>({order:async()=>({data:[
      {id:A,nome:"Loja A",tipo:"loja_fisica",cidade:null},{id:B,nome:"Loja B",tipo:"loja_fisica",cidade:null}
    ],error:null})})}),rpc:cenario.rpc},
  }),
}));
vi.mock("next/navigation",()=>({redirect:(d:string)=>{throw new Error(d);}}));
import EscolherLoja from "./page";

const vendedor=(unidade_id:string)=>({papel:"vendedor",escopo:"unidade",unidade_id});
const tela=async(erro?:string)=>renderToStaticMarkup(await EscolherLoja({searchParams:Promise.resolve({erro})})).replace(/<!-- -->/g,"");
describe("seleção de loja do vendedor na sessão (J01)",()=>{
  beforeEach(()=>{cenario.unidade=null;cenario.vinculos=[vendedor(A),vendedor(B)];cenario.rpc.mockReset();});
  it("antes da primeira seleção, mantém as lojas autorizadas; depois apenas a atual para vendedor puro",async()=>{
    expect(await tela()).not.toMatch(/<button[^>]*\sdisabled=""/);
    cenario.unidade=A;
    const html=await tela();
    const botoes=[...html.matchAll(/<button[^>]*>.*?<\/button>/g)].map(m=>m[0]);
    expect(botoes).toHaveLength(2);
    expect(botoes[0]).toContain("Loja A");expect(botoes[0]).not.toContain('disabled=""');
    expect(botoes[1]).toContain("Loja B");expect(botoes[1]).toContain('disabled=""');
    expect(html).toContain("nova alocação do Dono");
    expect(cenario.rpc).not.toHaveBeenCalled();
  });
  it("não retira seleção de um papel de gestão ou conta mista; recusa do banco orienta sem dizer que perdeu vínculos",async()=>{
    cenario.unidade=A;
    cenario.vinculos.push({papel:"administrador",escopo:"organizacao",unidade_id:null});
    expect(await tela()).not.toMatch(/<button[^>]*\sdisabled=""/);
    expect(await tela("loja")).toContain("solicite a mudança ao Dono");
    expect(cenario.rpc).not.toHaveBeenCalled();
  });
});
