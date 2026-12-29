import type { Metadata } from "next";
import { MoldeReal } from "../../../componentes/MoldeReal";
import { Aviso,BotaoLink,Cartao,Selo,TituloPagina } from "../../../componentes/ui";
import { permite } from "../../../lib/acesso/molde";
import { ehUuid } from "../../../lib/acesso/regras";
import { obterSessao } from "../../../lib/acesso/sessao";
import { ehObjeto } from "../../../lib/leitura-do-banco";
import { FormularioAlcada } from "../DecisaoCredito";
export const metadata:Metadata={title:"Autorizações de crédito de locação"};
export const dynamic="force-dynamic";
export default async function Credito(){
  const sessao=await obterSessao({exigirLoja:true});
  const titulo=<TituloPagina titulo="Autorizações de crédito de locação" subtitulo={sessao.situacao.unidade_nome} acao={<BotaoLink href="/locacoes" variante="secundario">Voltar</BotaoLink>}/>;
  if(!permite(sessao,"locacao.planos"))return <MoldeReal sessao={sessao}>{titulo}<Aviso tom="aviso">Somente o Dono define autorizações de gerentes.</Aviso></MoldeReal>;
  const unidade=sessao.situacao.unidade_id;
  if(!ehUuid(unidade))return <MoldeReal sessao={sessao}>{titulo}<Aviso tom="aviso">Escolha a loja do turno antes de conferir as autorizações.</Aviso></MoldeReal>;
  const r=await sessao.supabase.rpc("locacao_credito_alcadas");
  const validos=Array.isArray(r.data)&&r.data.every(x=>ehObjeto(x)&&ehUuid(x.vinculo)&&typeof x.nome==="string"&&typeof x.ativo==="boolean");
  const dados=validos?r.data as {vinculo:string;nome:string;ativo:boolean}[]:null;
  return <MoldeReal sessao={sessao}>{titulo}
    <Aviso>Autorização individual do gerente para a loja do turno. Sem autorização, não aprova. Revogar impede novas decisões; não altera decisões passadas.</Aviso>
    {r.error||!dados?<Aviso tom="aviso">Não foi possível conferir as autorizações.</Aviso>:dados.length===0?<Aviso>Nenhum gerente vigente nesta loja.</Aviso>:dados.map(g=><Cartao key={g.vinculo} titulo={g.nome}>
      <Selo tom={g.ativo?"sucesso":"neutro"}>{g.ativo?"Autorizado":"Não autorizado"}</Selo><FormularioAlcada vinculo={g.vinculo} unidade={unidade} ativo={g.ativo}/>
    </Cartao>)}
  </MoldeReal>;
}
