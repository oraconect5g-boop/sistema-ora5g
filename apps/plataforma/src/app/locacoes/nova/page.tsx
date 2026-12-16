import { randomUUID } from "node:crypto";
import type { Metadata } from "next";
import { MoldeReal } from "../../../componentes/MoldeReal";
import { Aviso,BotaoLink,Cartao,TituloPagina } from "../../../componentes/ui";
import { permite } from "../../../lib/acesso/molde";
import { obterSessao } from "../../../lib/acesso/sessao";
import { consultarPlanos } from "../../../lib/locacao/planos";
import { FormularioProposta } from "../Formularios";
export const metadata:Metadata={title:"Nova proposta de locação"};
export const dynamic="force-dynamic";
export default async function NovaLocacao(){
  const sessao=await obterSessao({exigirLoja:true});
  if(!permite(sessao,"locacao.vender"))return <MoldeReal sessao={sessao}><TituloPagina titulo="Nova proposta"/><Aviso tom="aviso">Seu papel não cria propostas.</Aviso></MoldeReal>;
  const r=await consultarPlanos(sessao.supabase,true);
  return <MoldeReal sessao={sessao}><TituloPagina titulo="Nova proposta de locação" acao={<BotaoLink href="/locacoes" variante="secundario">Voltar</BotaoLink>}/>
    <Cartao className="mt-4" titulo="Dados da proposta">
      {r.estado!=="ok"?<Aviso tom="aviso">Consulta de planos indisponível. Não crie proposta até conferir.</Aviso>:r.dados.length===0?<Aviso>Nenhum plano ativo cadastrado.</Aviso>:<FormularioProposta planos={r.dados} chave={"locp:"+randomUUID()} completa={permite(sessao,"cliente.exportar")}/>}
    </Cartao></MoldeReal>;
}
