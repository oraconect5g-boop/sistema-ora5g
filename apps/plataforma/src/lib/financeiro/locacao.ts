// LOC-f: relatório de registros manuais, não de liquidação ou DRE.
import type { obterSessao } from "../acesso/sessao";
import { ehObjeto, inteiro, lista, objeto, texto, type Linha, type Leitura } from "../leitura-do-banco";
import { RespostaInesperada, type Janela } from "./painel";

type Cliente = Awaited<ReturnType<typeof obterSessao>>["supabase"];
const CAMPOS = ["mensalidades", "caucoes", "correcoes", "devolucoes", "restituidas", "dinheiro_entradas",
  "dinheiro_saidas", "mensalidades_liquidas", "caucao_liquida"] as const;
type Campo = typeof CAMPOS[number];
export type TotaisLocacao = Record<Campo, number>;
export type RelatorioLocacao = {
  inicio: string; fim: string; totais: TotaisLocacao;
  lojas: (TotaisLocacao & { unidadeId: string; unidadeNome: string })[];
};

function lerTotais(l: Linha): TotaisLocacao {
  const t = Object.fromEntries(CAMPOS.map(c => [c, inteiro(l,c)])) as TotaisLocacao;
  if (CAMPOS.slice(0,7).some(c => t[c] < 0)
      || t.mensalidades_liquidas !== t.mensalidades - t.correcoes - t.devolucoes
      || t.caucao_liquida !== t.caucoes - t.restituidas
      || t.dinheiro_entradas > t.mensalidades + t.caucoes
      || t.dinheiro_saidas > t.correcoes + t.devolucoes + t.restituidas) throw new RespostaInesperada("totais_locacao");
  return t;
}
export function lerRelatorioLocacao(dado: unknown): RelatorioLocacao {
  if (!ehObjeto(dado)) throw new RespostaInesperada("locacao_relatorio_financeiro");
  const inicio=texto(dado,"inicio"),fim=texto(dado,"fim");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(inicio) || !/^\d{4}-\d{2}-\d{2}$/.test(fim) || inicio>fim) throw new RespostaInesperada("periodo_locacao");
  const totais=lerTotais(objeto(dado,"totais"));
  const lojas=lista(dado,"lojas").map(l=>({...lerTotais(l),unidadeId:texto(l,"unidade_id"),unidadeNome:texto(l,"unidade_nome")}));
  if (new Set(lojas.map(l=>l.unidadeId)).size!==lojas.length
      || CAMPOS.some(c=>lojas.reduce((s,l)=>s+l[c],0)!==totais[c])) throw new RespostaInesperada("lojas_locacao");
  return {inicio,fim,totais,lojas};
}

const dia=new Intl.DateTimeFormat("en-CA",{timeZone:"America/Sao_Paulo",year:"numeric",month:"2-digit",day:"2-digit"});
export async function consultarRelatorioLocacao(supabase: Cliente,janela: Janela,unidade:string|null):Promise<Leitura<RelatorioLocacao>> {
  const inicio=dia.format(janela.inicio),fim=dia.format(janela.fim);
  const r=await supabase.rpc("locacao_relatorio_financeiro",{p_inicio:inicio,p_fim:fim,...(unidade?{p_unidade:unidade}:{})});
  if(r.error){
    if(["PGRST202","42883"].includes(r.error.code)) return {estado:"indisponivel"};
    console.error("financeiro: falha ao ler a locação",{codigo:r.error.code||null});
    return {estado:"falha"};
  }
  try{
    const dados=lerRelatorioLocacao(r.data);
    if(dados.inicio!==inicio || dados.fim!==fim || (unidade && dados.lojas.some(l=>l.unidadeId!==unidade))) throw new RespostaInesperada("escopo_locacao");
    return {estado:"ok",dados};
  }catch(e){
    console.error("financeiro: resposta inesperada da locação",{campo:e instanceof RespostaInesperada?e.message:null});
    return {estado:"falha"};
  }
}
