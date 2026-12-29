import type { Metadata } from "next";
import { randomUUID } from "node:crypto";
import { Smartphone } from "lucide-react";
import { MoldeReal } from "../../componentes/MoldeReal";
import { Aviso,Cartao,Celula,EstadoVazio,Selo,Tabela,TituloPagina } from "../../componentes/ui";
import { ehUuid } from "../../lib/acesso/regras";
import { permite } from "../../lib/acesso/molde";
import { obterSessao } from "../../lib/acesso/sessao";
import { lerAtivosMdm } from "./regras";
import { CadastroMdm } from "./formulario";
export const metadata: Metadata={title:"MDM corporativo"};
export const dynamic="force-dynamic";

export default async function Mdm(){
  const sessao=await obterSessao({exigirLoja:true});
  if(!permite(sessao,"mdm.consultar"))return <MoldeReal sessao={sessao}><TituloPagina titulo="MDM corporativo"/><Aviso tom="aviso">Seu papel não consulta patrimônio MDM.</Aviso></MoldeReal>;
  const r=await sessao.supabase.rpc("mdm_listar_ativos");
  const ativos=r.error?null:lerAtivosMdm(r.data);
  return <MoldeReal sessao={sessao}>
    <TituloPagina sobretitulo={sessao.situacao.unidade_nome} titulo="MDM corporativo" subtitulo="Patrimônio declarado da loja do turno."/>
    <Aviso tom="aviso" titulo="Inscrição ainda não verificada">Este cadastro não consulta, inscreve ou controla celulares. Nenhuma cobrança ou locação cria vínculo MDM.</Aviso>
    {permite(sessao,"mdm.cadastrar")&&ehUuid(sessao.situacao.unidade_id)&&<Cartao titulo="Cadastrar aparelho corporativo" subtitulo="Somente patrimônio próprio autorizado, informado pelo responsável. Não inclua informações pessoais."><CadastroMdm chave={randomUUID()} unidade={sessao.situacao.unidade_id}/></Cartao>}
    <Cartao titulo="Patrimônio cadastrado" icone={Smartphone} subtitulo="Até 500 registros ordenados por código patrimonial. A inscrição precisa de confirmação independente.">
      {ativos===null?<Aviso tom="aviso" titulo="Consulta indisponível">Não foi possível confirmar o cadastro. Tente novamente.</Aviso>:!ativos.length?<EstadoVazio titulo="Nenhum aparelho declarado nesta loja" icone={Smartphone}/>:<Tabela legenda="Patrimônio MDM corporativo" colunas={["Patrimônio","Plataforma","Inscrição"]} minimo="min-w-[26rem]">
        {ativos.map(a=><tr key={a.id}><Celula className="break-words">{a.patrimonio}</Celula><Celula>{a.plataforma==="apple"?"Apple":"Android"}</Celula><Celula><Selo tom="neutro">Não verificada</Selo></Celula></tr>)}
      </Tabela>}
    </Cartao>
  </MoldeReal>;
}
