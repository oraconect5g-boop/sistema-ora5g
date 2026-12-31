import { cpfValido, imeiValido } from "@ora5g/dominio";
import { ehUuid } from "../../lib/acesso/regras";
import { ehObjeto } from "../../lib/leitura-do-banco";
export type AtivoMdm={id:string;patrimonio:string;plataforma:"android"|"apple";situacao:"inscricao_nao_verificada"};
function identificadorPessoal(codigo: string): boolean {
  return cpfValido(codigo) || imeiValido(codigo);
}
export function lerAtivoMdm(v:unknown):AtivoMdm|null{
  if(!ehObjeto(v)||!ehUuid(v.id)||typeof v.patrimonio!=="string"||(!/^[A-Z0-9-]{3,40}$/.test(v.patrimonio)||!/[A-Z0-9]/.test(v.patrimonio))
    ||(v.plataforma!=="android"&&v.plataforma!=="apple")||v.situacao!=="inscricao_nao_verificada")return null;
  return {id:v.id,patrimonio:identificadorPessoal(v.patrimonio) ? "Código a revisar" : v.patrimonio,plataforma:v.plataforma,situacao:v.situacao};
}
export function lerAtivosMdm(v:unknown):AtivoMdm[]|null{
  if(!Array.isArray(v)||v.length>500)return null;
  const list=v.map(lerAtivoMdm);
  if(list.some(a=>a===null)||new Set(list.map(a=>a?.id)).size!==list.length)return null;
  return list as AtivoMdm[];
}
export function lerCadastroMdm(f:FormData){
  const unico=(k:string)=>{const v=f.getAll(k);return v.length===1&&typeof v[0]==="string"?v[0]:null;};
  const patrimonio=unico("patrimonio")?.trim().toUpperCase(),plataforma=unico("plataforma"),termo=unico("termo")?.trim().toUpperCase(),chave=unico("chave"),unidade=unico("unidade");
  if(!patrimonio||!/^[A-Z0-9-]{3,40}$/.test(patrimonio)||!/[A-Z0-9]/.test(patrimonio)||identificadorPessoal(patrimonio)||!termo||!/^[A-Z0-9-]{6,64}$/.test(termo)||!/[A-Z0-9]/.test(termo)||identificadorPessoal(termo)
    ||(plataforma!=="android"&&plataforma!=="apple")||!chave||!/^[a-zA-Z0-9-]{12,80}$/.test(chave)||unico("corporativo")!=="sim"||!ehUuid(unidade))return null;
  return {p_patrimonio:patrimonio,p_plataforma:plataforma,p_termo:termo,p_corporativo:true,p_chave:chave,p_unidade_esperada:unidade};
}

export type LeituraApple = { ativoId: string; inscricaoReportada: true; supervisionado: boolean | null; lidaEm: string };
export function lerLeiturasApple(v:unknown, esperados: readonly string[]): LeituraApple[] | null {
  if(!Array.isArray(v)||v.length>esperados.length)return null;
  const ids=new Set<string>();
  const saida:LeituraApple[]=[];
  for(const a of v){
    if(!ehObjeto(a)||Object.keys(a).length!==4||!ehUuid(a.ativoId)||!esperados.includes(a.ativoId)||ids.has(a.ativoId)||
      a.inscricaoReportada!==true||(a.supervisionado!==null&&typeof a.supervisionado!=="boolean")||
      typeof a.lidaEm!=="string"||!/^\d{4}-\d{2}-\d{2}T/.test(a.lidaEm)||!Number.isFinite(Date.parse(a.lidaEm)))return null;
    ids.add(a.ativoId);
    saida.push({ativoId:a.ativoId,inscricaoReportada:true,supervisionado:a.supervisionado,lidaEm:a.lidaEm});
  }
  return saida;
}
