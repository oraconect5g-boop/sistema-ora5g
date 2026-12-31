import type { Metadata } from "next";
import Link from "next/link";
import { randomUUID } from "node:crypto";
import { Smartphone } from "lucide-react";
import { MoldeReal } from "../../componentes/MoldeReal";
import { Aviso,Cartao,Celula,EstadoVazio,Selo,Tabela,TituloPagina } from "../../componentes/ui";
import { ehUuid } from "../../lib/acesso/regras";
import { permite } from "../../lib/acesso/molde";
import { obterSessao } from "../../lib/acesso/sessao";
import { lerAtivosMdm, lerLeiturasApple } from "./regras";
import { CadastroMdm } from "./formulario";
export const metadata: Metadata={title:"MDM corporativo"};
export const dynamic="force-dynamic";

const TAMANHO_PAGINA = 50;
type Parametros = { apos?: string | string[]; unidade?: string | string[] };

export default async function Mdm({ searchParams }: { searchParams: Promise<Parametros> }){

  const sessao=await obterSessao({exigirLoja:true});
  if(!permite(sessao,"mdm.consultar"))return <MoldeReal sessao={sessao}><TituloPagina titulo="MDM corporativo"/><Aviso tom="aviso">Seu papel não consulta patrimônio MDM.</Aviso></MoldeReal>;
  const { apos, unidade } = await searchParams;
  const loja = sessao.situacao.unidade_id;
  const primeira = apos === undefined && unidade === undefined;
  const continuacao = typeof apos === "string" && ehUuid(apos) && unidade === loja;
  const resposta = ehUuid(loja) && (primeira || continuacao)
    ? await sessao.supabase.rpc("mdm_listar_pagina", {
        p_unidade_esperada: loja,
        ...(continuacao ? { p_apos: apos } : {}),
      })
    : null;
  const lote = resposta && !resposta.error ? lerAtivosMdm(resposta.data) : null;
  const ativos = lote && lote.length <= TAMANHO_PAGINA + 1 ? lote.slice(0, TAMANHO_PAGINA) : null;
  const proxima = lote?.length === TAMANHO_PAGINA + 1 ? ativos?.at(-1)?.id : undefined;
  const apple=ativos?.filter(a=>a.plataforma==="apple").map(a=>a.id)??[];
  let leituras: ReturnType<typeof lerLeiturasApple> = [];
  if(apple.length && ehUuid(loja)){
    try {
      const r=await sessao.supabase.rpc("mdm_apple_leituras",{p_unidade_esperada:loja,p_ativos:apple});
      leituras=r.error?null:lerLeiturasApple(r.data,apple);
    } catch { leituras=null; }
  }
  const porAtivo=new Map(leituras?.map(l=>[l.ativoId,l]));
  return <MoldeReal sessao={sessao}>
    <TituloPagina sobretitulo={sessao.situacao.unidade_nome} titulo="MDM corporativo" subtitulo="Patrimônio declarado da loja do turno."/>
    <Aviso tom="aviso" titulo="Inscrição ainda não verificada">Este cadastro não inscreve ou controla celulares. Eventuais leituras Apple são históricas, não prova de controle atual. Nenhuma cobrança ou locação cria vínculo MDM.</Aviso>
    {permite(sessao,"mdm.cadastrar")&&ehUuid(sessao.situacao.unidade_id)&&<Cartao titulo="Cadastrar aparelho corporativo" subtitulo="Somente patrimônio próprio autorizado, informado pelo responsável. Não inclua informações pessoais."><CadastroMdm chave={randomUUID()} unidade={sessao.situacao.unidade_id}/></Cartao>}
    <Cartao titulo="Patrimônio cadastrado" icone={Smartphone} subtitulo="Registros ordenados por código patrimonial.">
      {leituras===null&&<Aviso tom="aviso">Leitura Apple indisponível. O cadastro permanece independente.</Aviso>}
      {ativos===null?<Aviso tom="aviso" titulo="Consulta indisponível">Não foi possível confirmar o cadastro. Tente novamente.</Aviso>:!ativos.length?<EstadoVazio titulo="Nenhum aparelho declarado nesta loja" icone={Smartphone}/>:<Tabela legenda="Patrimônio MDM corporativo" colunas={["Patrimônio","Plataforma","Inscrição"]} minimo="min-w-[26rem]">
        {ativos.map(a=><tr key={a.id}><Celula className="break-words">{a.patrimonio}</Celula><Celula>{a.plataforma==="apple"?"Apple":"Android"}</Celula><Celula><Selo tom="neutro">Não verificada</Selo>{porAtivo.has(a.id)&&<p className="text-xs mt-1">Inscrição reportada em leitura histórica de {new Intl.DateTimeFormat("pt-BR",{dateStyle:"short",timeStyle:"short",timeZone:"America/Sao_Paulo"}).format(new Date(porAtivo.get(a.id)!.lidaEm))}. Não comprova gestão atual.</p>}</Celula></tr>)}
      </Tabela>}
      {(!primeira || proxima) && <nav aria-label="Páginas do patrimônio" className="mt-4 flex gap-4">
        {!primeira && <Link href="/mdm">Voltar ao início</Link>}
        {proxima && <Link href={{ pathname: "/mdm", query: { unidade: loja, apos: proxima } }}>Próxima página</Link>}
      </nav>}
    </Cartao>
  </MoldeReal>;
}
