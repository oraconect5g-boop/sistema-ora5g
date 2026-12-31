import { randomUUID } from "node:crypto";

import { RefreshCw } from "lucide-react";
import type { Metadata } from "next";
import Form from "next/form";
import Link from "next/link";

import { MoldeReal } from "../../../componentes/MoldeReal";
import { Aviso, Botao, Cartao } from "../../../componentes/ui";
import { obterSessao } from "../../../lib/acesso/sessao";
import { conferirPrecoDoPlano, modalidadesConnect as modalidades } from "../../../lib/connect/preco-da-ora";
import { brl } from "../../../lib/formato";
import { ERROS_DO_CONNECT } from "../../../lib/connect/regras";
import { chaveDoCatalogo, textoDoParametro, type ValorDeParametro } from "../../../lib/parametros";
import { cancelarPixMensal, definirCondicaoDoPlano, pedirPixMensal, registrarOperacao } from "../acoes";
import { BuscaDeCliente } from "../../clientes/BuscaDeCliente";
import { ehUuid } from "../../../lib/acesso/regras";
import { avisosPixMensal, ehInstantePix, lerCotacaoPixMensal, lerEstadoPixMensal, lerPaginaPixMensal, TERMOS_PIX_MENSAL } from "../../../lib/connect/pix-mensal";
import { CabecalhoConnect, LARGURA_DA_CONNECT, permissoesDaConnect } from "../CabecalhoConnect";
import { campo, PagamentoANogle, PlanosEmCartoes, rotulo } from "../campos";
import { lerFormulario } from "../formularios";

export const metadata: Metadata = { title: "Recarga · Ora Connect" };
export const dynamic = "force-dynamic";

const estadosComerciais = {
  salva: "Condição registrada para o plano, a modalidade e a loja informados.",
  dados: "Revise o valor, a vigência, o plano e o motivo.",
  loja: "A loja do turno mudou. Confira a loja e consulte o plano novamente.",
  permissao: "Somente o Dono desta organização pode salvar a condição.",
  falha: "Não foi possível registrar a condição. Consulte novamente antes de repetir.",
} as const;
const dataComercial = (dia: string | null) => dia?.split("-").reverse().join("/") ?? "";

// Lote CONNECT-m (25/11/2026): a aba "Recarga" da demonstração, com o formulário real: a linha, o plano em cartões (a lista
// oficial da Nogle, com o valor de face) e o pagamento à Nogle. As recargas programadas e a recarga automática ficam em
// Bloqueio e atendimento (as ações do dono e dos gerentes, D-061).
export default async function Recarga({ searchParams }: { searchParams: Promise<{ erro?: ValorDeParametro; planoConsulta?: ValorDeParametro; modalidade?: ValorDeParametro; condicao?: ValorDeParametro; pix?: ValorDeParametro; pixAdesao?: ValorDeParametro; pixAntesEm?: ValorDeParametro; pixAntesId?: ValorDeParametro }> }) {
  const consulta = await searchParams;
  const erro = chaveDoCatalogo(ERROS_DO_CONNECT, consulta.erro);
  const sessao = await obterSessao({ exigirLoja: true });
  const { opera, gere } = permissoesDaConnect(sessao);
  if (!opera) {
    return <MoldeReal sessao={sessao} largura={LARGURA_DA_CONNECT}><CabecalhoConnect sessao={sessao} aba="recarga" /><Aviso tom="aviso" className="mt-4">Seu papel não faz recargas nesta loja.</Aviso></MoldeReal>;
  }
  const loja = sessao.situacao.unidade_id as string;
  const cursorEm=textoDoParametro(consulta.pixAntesEm),cursorId=textoDoParametro(consulta.pixAntesId);
  const cursorInformado=consulta.pixAntesEm!==undefined||consulta.pixAntesId!==undefined;
  const cursorValido=!cursorInformado||(ehInstantePix(cursorEm)&&ehUuid(cursorId));
  const tentouPix=consulta.pixAdesao!==undefined;
  const pixId=ehUuid(consulta.pixAdesao)?consulta.pixAdesao:null;
  const hrefAdesao=(id:string)=>{
    const p=new URLSearchParams({pixAdesao:id});
    if(ehInstantePix(cursorEm)&&ehUuid(cursorId)){p.set("pixAntesEm",cursorEm);p.set("pixAntesId",cursorId);}
    return "/connect/recarga?"+p+"#minhas-adesoes";
  };
  const [f,listaPix] = await Promise.all([
    lerFormulario(sessao,"recarga").catch(()=>null),
    cursorValido?Promise.resolve(sessao.supabase.rpc("connect_pix_mensal_minhas",{p_unidade:loja,p_antes_em:cursorEm??null,p_antes_id:cursorId??null,p_detalhe:pixId})).catch(()=>null):null,
  ]);
  const minhas=lerPaginaPixMensal(listaPix?.error?null:listaPix?.data);
  const identidade=minhas?.detalhe?.id===pixId?minhas.detalhe:null;
  const planos = f?.lista("plano")??[];
  const modo = chaveDoCatalogo(modalidades, consulta.modalidade);
  const codigo = textoDoParametro(consulta.planoConsulta);
  const mensagem = chaveDoCatalogo(estadosComerciais, consulta.condicao);
  const tentou = consulta.modalidade !== undefined || consulta.planoConsulta !== undefined;
  const codigoValido = codigo && planos.some(p => p.codigo === codigo);
  const [cotacao, contrato] = modo && codigoValido ? await Promise.all([
    conferirPrecoDoPlano(sessao.supabase, loja, codigo),
    sessao.supabase.rpc("connect_condicao_do_plano", { p_unidade: loja, p_plano: codigo, p_modalidade: modo }),
  ]) : [null, null];
  const condicao = contrato?.data?.[0];

  const pixCotacao=modo==="mensal"&&codigoValido?await Promise.resolve(sessao.supabase.rpc("connect_pix_mensal_cotacao",{p_unidade:loja,p_plano:codigo})).catch(()=>null):null;
  const pix=lerCotacaoPixMensal(pixCotacao?.error?null:pixCotacao?.data);
  const pixEstadoLido=pixId&&identidade?await Promise.resolve(sessao.supabase.rpc("connect_pix_mensal_estado",{p_id:pixId})).catch(()=>null):null;
  const pixEstado=lerEstadoPixMensal(pixEstadoLido?.error?null:pixEstadoLido?.data);
  const pixLigado=process.env.ORA_CONNECT_PIX_AUTOMATICO_HOMOLOGADO==="1"&&pix?.habilitada===true;

  return (
    <MoldeReal sessao={sessao} largura={LARGURA_DA_CONNECT}>
      <CabecalhoConnect sessao={sessao} aba="recarga" />
      {erro && <Aviso tom="perigo" className="mt-4">{ERROS_DO_CONNECT[erro]}</Aviso>}
      <Cartao className="mt-4" titulo="Minhas adesões Pix mensal" subtitulo="Solicitações que você registrou nesta loja, inclusive planos antigos.">
        <div id="minhas-adesoes" className="space-y-3 text-sm">
          {!minhas?<Aviso tom="aviso">Não foi possível consultar suas adesões. Confira antes de solicitar outra.</Aviso>:minhas.itens.length===0?<p>Nenhuma adesão nesta página.</p>:(
            <ul className="divide-y divide-borda">{minhas.itens.map(a=><li key={a.id} className="py-2" aria-current={a.id===pixId?"true":undefined}>
              <p><strong>Plano {a.plano} · final {a.linhaFinal}</strong> · {brl(a.valor)} ao mês</p>
              <p>Registrada em {new Date(a.em).toLocaleDateString("pt-BR",{timeZone:"America/Sao_Paulo"})} · Início {dataComercial(a.inicio)} · {a.rotulo}{a.cancelando?" · Cancelamento solicitado":""}</p>
              <Link id={`pix-adesao-${a.id}`} href={hrefAdesao(a.id)} className="font-semibold underline">{a.id===pixId?"Adesão selecionada":"Conferir adesão"}</Link>
            </li>)}</ul>
          )}
          {minhas?.proximo&&<Link href={"/connect/recarga?"+new URLSearchParams({pixAntesEm:minhas.proximo.em,pixAntesId:minhas.proximo.id})+"#minhas-adesoes"} className="font-semibold underline">Próxima página</Link>}
          {cursorInformado&&<Link href="/connect/recarga#minhas-adesoes" className="block underline">Voltar à primeira página</Link>}
          {consulta.pix&&<Aviso tom="aviso">Não foi possível registrar a solicitação. Confira o estado antes de repetir.</Aviso>}
          {pixEstado&&pixId&&identidade&&<div className="mt-3 space-y-2 text-sm" aria-live="polite">
            <p><strong>Adesão selecionada: plano {identidade.plano} · linha final {identidade.linhaFinal}</strong></p>
            <p>Valor contratado: {brl(pixEstado.valor)} ao mês · início {dataComercial(pixEstado.inicio)}</p>
            <p><strong>{pixEstado.rotulo}</strong>{pixEstado.cancelando?" · Cancelamento solicitado, aguardando confirmação":""}</p>
            {pixEstado.codigo&&<><p>Código Pix para o cliente autorizar no banco:</p><code className="break-all select-all">{pixEstado.codigo}</code></>}
            {pixEstado.pagamentos.map(p=><p key={p.ciclo}>{dataComercial(p.ciclo)}: {brl(p.valor)} · {p.situacao}</p>)}
            {!pixEstado.pagamentos.length&&<p>Nenhum pagamento confirmado nesta adesão.</p>}
            {!pixEstado.cancelando&&!['CANCELLED','REFUSED','EXPIRED','recusada'].includes(pixEstado.estado)&&<form action={cancelarPixMensal}>
              <input type="hidden" name="adesao" value={pixId}/><input type="hidden" name="plano" value={identidade.plano}/>{ehInstantePix(cursorEm)&&ehUuid(cursorId)&&<><input type="hidden" name="pixAntesEm" value={cursorEm}/><input type="hidden" name="pixAntesId" value={cursorId}/></>}<Botao type="submit" variante="secundario">Solicitar cancelamento da recorrência</Botao>
            </form>}
            <p>Estado terminal não confirma liberação da linha para nova adesão; aguarde a conciliação.</p>
            <Link href={hrefAdesao(pixId)} className="underline">Atualizar situação</Link>
          </div>}
          {tentouPix&&!pixEstado&&<Aviso tom="aviso">Não foi possível conferir a adesão. Não solicite outra até verificar o estado.</Aviso>}
        </div>
      </Cartao>
      <Cartao className="mt-4" titulo="Recarga do plano" subtitulo="Renova o plano de uma linha da Ora Connect" icone={RefreshCw}>
        {!f ? <Aviso tom="aviso">Não foi possível carregar os dados da recarga. Confira a conexão antes de repetir.</Aviso> : !f.liberada ? (
          <Aviso tom="aviso">A recarga ainda não foi liberada nesta rede (aba Integração Nogle).</Aviso>
        ) : planos.length === 0 ? (
          <Aviso tom="aviso">Os planos da Nogle ainda não foram carregados pelo servidor.</Aviso>
        ) : (
          <form action={registrarOperacao} className="grid gap-4">
            <input type="hidden" name="tipo" value="recarga" /><input type="hidden" name="chave" value={randomUUID()} />
            <label className={`${rotulo} max-w-sm`}>Número da linha (com DDD)<input name="linha" required inputMode="tel" autoComplete="off" placeholder="(41) 99999-9999" className={campo} /></label>
            <PlanosEmCartoes planos={planos} />
            <PagamentoANogle pagos={f.pagosLivres} />
            <div><Botao type="submit" enquanto="Registrando…">Solicitar recarga</Botao></div>
          </form>
        )}
        {gere && (
          <p className="mt-4 text-xs text-suave">As recargas programadas e a recarga automática de uma linha ficam em <Link href="/connect/acoes-na-nogle" className="font-semibold text-acao underline">Bloqueio e atendimento</Link>.</p>
        )}
      </Cartao>
      <Cartao className="mt-4" titulo="Conferir a modalidade do plano">
        <Form action="/connect/recarga#conferencia-plano" prefetch={false} id="conferencia-plano" className="grid gap-3">
          <label className={rotulo}>Plano da operadora
            <select name="planoConsulta" className={campo} defaultValue={codigoValido ? codigo : ""} required>
              <option value="">Selecione o plano</option>
              {planos.map(p => <option key={p.codigo} value={p.codigo}>{p.nome}</option>)}
            </select>
          </label>
          <label className={rotulo}>Forma de contratação
            <select name="modalidade" className={campo} defaultValue={modo ?? ""} required>
              <option value="">Selecione a modalidade</option>
              {Object.entries(modalidades).map(([valor, item]) => <option key={valor} value={valor}>{item.nome}</option>)}
            </select>
          </label>
          <div><Botao type="submit" variante="secundario" enquanto="Conferindo…" disabled={planos.length === 0}>Conferir plano</Botao></div>
        </Form>
        {mensagem && <Aviso tom={mensagem === "salva" ? "sucesso" : "aviso"}>{estadosComerciais[mensagem]}</Aviso>}
        {tentou && (!modo || !codigoValido || cotacao?.estado === "sem_plano") &&
          <Aviso tom="aviso">Selecione uma modalidade e um plano vigente desta loja.</Aviso>}
        {cotacao?.estado === "indisponivel" && <Aviso tom="aviso">Consulta indisponível. Confira a conexão antes de consultar novamente.</Aviso>}
        {modo && (cotacao?.estado === "cotado" || cotacao?.estado === "sem_preco") && <div className="mt-3 space-y-1 text-sm" aria-live="polite">
          <p><strong>{cotacao.nome} · {modalidades[modo].nome}</strong></p>
          <p>{cotacao.estado === "cotado" ? "Recarga avulsa no balcão desta loja: " + brl(cotacao.preco) : "O serviço está sem preço de balcão vigente nesta loja."}</p>
          <p>{modalidades[modo].condicao}</p>

        </div>}
        {modo==="mensal"&&codigoValido&&<Cartao className="mt-4" titulo="Pix Automático Asaas · mensal">
          <p className="text-sm">{pix?<>{pixEstado?"Cotação atual para nova adesão: ":"Mensalidade de "}<strong>{brl(pix.valor)}</strong>, sem prazo final ou fidelidade.</>:"Preço mensal indisponível."} O cliente autoriza o débito mensal no Pix; a autorização não comprova pagamento. Pode cancelar a recorrência.</p>
          {(!pixLigado||!minhas)&&<Aviso tom="aviso">{avisosPixMensal(process.env.ORA_CONNECT_PIX_AUTOMATICO_HOMOLOGADO==="1",pixCotacao!==null,Boolean(pixCotacao?.error),pix,minhas!==null).join(" ")} Nenhuma cobrança será criada aqui.</Aviso>}
          {pixLigado&&pix&&minhas&&!tentouPix&&!pixEstado&&<form action={pedirPixMensal} className="mt-3 grid gap-3">
            <input type="hidden" name="plano" value={codigo}/><input type="hidden" name="unidade" value={loja}/><input type="hidden" name="chave" value={randomUUID()}/><input type="hidden" name="valor_centavos" value={pix.valor}/>
            <BuscaDeCliente modo="escolher"/>
            <label className={rotulo}>Linha da Ora Connect<input name="linha" required inputMode="tel" className={campo}/></label>
            <label className="flex gap-2 text-sm"><input type="checkbox" name="termos" value={TERMOS_PIX_MENSAL} required/>O cliente pediu a autorização para {brl(pix.valor)} por mês, sem prazo final e cancelável. Ele ainda precisa autorizar no banco.</label>
            <Botao type="submit" enquanto="Registrando…">Solicitar autorização Pix Automático</Botao>
          </form>}
        </Cartao>}
        {modo && codigoValido && <div className="mt-3 space-y-2 text-sm" aria-live="polite">
          {contrato?.error && <Aviso tom="aviso">Não foi possível consultar a condição comercial desta loja.</Aviso>}
          {condicao && <>
            <p>{condicao.valor_centavos != null
              ? "Preço desta modalidade na loja: " + brl(condicao.valor_centavos) + ". Vigente desde " + dataComercial(condicao.inicio) + (condicao.fim ? " até " + dataComercial(condicao.fim) : "") + "."
              : "Ainda não há preço comercial vigente desta modalidade na loja."}</p>
            {condicao.proximo_inicio && condicao.proximo_valor_centavos != null && <p>Próxima condição: {brl(condicao.proximo_valor_centavos)}, a partir de {dataComercial(condicao.proximo_inicio)}{condicao.proximo_fim && " até " + dataComercial(condicao.proximo_fim)}.</p>}
            <p>A adesão exige o contrato do cliente e a definição da conta recebedora. Esta consulta não inicia uma cobrança.</p>
            {condicao.pode_definir && <details className="mt-3">
              <summary className="cursor-pointer font-semibold">Definir condição comercial nesta loja</summary>
              <form action={definirCondicaoDoPlano} className="mt-2 grid gap-3 sm:grid-cols-2">
                <input type="hidden" name="plano" value={codigo} /><input type="hidden" name="modalidade" value={modo} />
                <input type="hidden" name="chave" value={randomUUID()} /><input type="hidden" name="unidade" value={sessao.situacao.unidade_id ?? ""} />
                <label className={rotulo}>Valor desta modalidade (R$)<input name="valor" required className={campo} inputMode="decimal" placeholder="0,00" /></label>
                <label className={rotulo}>Primeiro dia de vigência<input name="inicio" type="date" required className={campo} /></label>
                <label className={rotulo}>Último dia de vigência (opcional)<input name="fim" type="date" className={campo} /></label>
                <label className={rotulo}>Motivo da alteração<input name="motivo" className={campo} required minLength={5} maxLength={300} /></label>
                <p className="text-sm sm:col-span-2">Uma nova condição para a mesma data substitui a anterior e preserva seu histórico. A vigência segue o horário de São Paulo.</p>
                <Botao type="submit" enquanto="Salvando…">Salvar condição comercial</Botao>
              </form>
            </details>}
          </>}
        </div>}
      </Cartao>
    </MoldeReal>
  );
}
