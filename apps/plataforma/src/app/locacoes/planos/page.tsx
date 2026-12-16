import type { Metadata } from "next";
import Link from "next/link";
import { MoldeReal } from "../../../componentes/MoldeReal";
import { Aviso,BotaoLink,Cartao,TituloPagina } from "../../../componentes/ui";
import { permite } from "../../../lib/acesso/molde";
import { obterSessao } from "../../../lib/acesso/sessao";
import { ehUuid } from "../../../lib/acesso/regras";
import { brl } from "../../../lib/formato";
import { textoDoParametro,type ValorDeParametro } from "../../../lib/parametros";
import { consultarPlanos } from "../../../lib/locacao/planos";
import { FormularioPlano } from "../Formularios";
export const metadata:Metadata={title:"Planos de locação"};
export const dynamic="force-dynamic";
export default async function Planos({searchParams}:{searchParams:Promise<{plano?:ValorDeParametro;ok?:ValorDeParametro}>}){
  const sessao=await obterSessao({exigirLoja:true});
  if(!permite(sessao,"locacao.planos"))return <MoldeReal sessao={sessao}><TituloPagina titulo="Planos de locação"/><Aviso tom="aviso">Seu papel não gerencia planos.</Aviso></MoldeReal>;
  const params=await searchParams,selecionado=textoDoParametro(params.plano),r=await consultarPlanos(sessao.supabase,false);
  const atual=r.estado==="ok"&&ehUuid(selecionado)?r.dados.find(p=>p.id===selecionado):undefined;
  const sku=atual?await sessao.supabase.from("variantes").select("sku").eq("id",atual.variante).maybeSingle():null;
  const editar=Boolean(atual&&sku&&!sku.error&&sku.data?.sku);
  return <MoldeReal sessao={sessao}>
    <TituloPagina titulo="Planos de locação" acao={<BotaoLink href="/locacoes" variante="secundario">Voltar</BotaoLink>}/>
    <div className="grid gap-4 mt-4">
      {textoDoParametro(params.ok)==="salvo"&&editar&&<Aviso>Plano salvo. Confira as condições registradas.</Aviso>}
      <Cartao titulo="Planos cadastrados" acao={<BotaoLink href="/locacoes/planos" tamanho="sm">Novo plano</BotaoLink>}>
        {r.estado!=="ok"?<Aviso tom="aviso">Consulta de planos indisponível.</Aviso>:<ul className="divide-y divide-borda">{r.dados.map(p=><li key={p.id} className="py-3 text-sm"><Link href={"/locacoes/planos?plano="+p.id} className="font-semibold text-acao">{p.nome}</Link><div>{p.aparelho} · {brl(p.mensalidade)}/mês · {p.prazo} meses · {p.ativo?"Ativo":"Inativo"}</div></li>)}{!r.dados.length&&<li>Nenhum plano cadastrado.</li>}</ul>}
      </Cartao>
      {r.estado==="ok"&&(!selecionado||editar)?<Cartao titulo={atual?"Alterar plano":"Cadastrar plano"}><FormularioPlano key={atual?.id??"novo"} atual={atual??null} sku={sku?.data?.sku??""}/></Cartao>:selecionado?<Aviso tom="aviso">Não foi possível carregar o plano selecionado para edição.</Aviso>:null}
    </div>
  </MoldeReal>;
}
