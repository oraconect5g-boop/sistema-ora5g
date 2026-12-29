import { randomUUID } from "node:crypto";
import { MoldeReal } from "../../../componentes/MoldeReal";
import { Aviso, Botao, BotaoLink, Cartao, TituloPagina } from "../../../componentes/ui";
import { permite } from "../../../lib/acesso/molde";
import { ehUuid } from "../../../lib/acesso/regras";
import { obterSessao } from "../../../lib/acesso/sessao";
import { chaveDoCatalogo, textoDoParametro, type ValorDeParametro } from "../../../lib/parametros";
import { atenderEncomenda, registrarEncomenda, encerrarEncomenda, reservarEncomenda } from "./acoes";

const avisos = {
  aberta:"Confira a venda já aberta no PDV antes de atender a encomenda.",
  retirada:"Confira a validade da reserva, o preço e o cadastro. Não foi possível confirmar a retirada.",
  anterior: "Há uma encomenda anterior para esse item. Confira a fila com a gerência.",
  fila: "Reserva confirmada. Aviso na fila do WhatsApp, ainda sem confirmação de entrega.",
  registrada: "A reserva já tem uma mensagem registrada. Confira a situação na fila.",
  consentimento: "Reserva confirmada sem envio. Confira o consentimento de serviço e o telefone.",
  modelo: "Reserva confirmada sem envio. Falta configurar o modelo aprovado encomenda_disponivel.",
  pendente: "Reserva confirmada. Não foi possível enfileirar o aviso. Confira o WhatsApp antes de tentar de novo.",
  expirada: "Esta reserva não está mais ativa.",
  criada: "Encomenda registrada. Nenhuma reserva ou cobrança foi feita.",
  encerrada: "Encomenda encerrada.", duplicada: "Já existe uma encomenda aberta desse item para este cliente.",
  saldo: "Já há saldo nesta loja. Confira o produto em Vender.",
  dados: "Confira o SKU e o cadastro ativo do cliente com WhatsApp.",
  erro: "Não foi possível confirmar a operação. Confira a fila antes de repetir.",
};

export default async function Encomendas({searchParams}: {searchParams: Promise<Record<string, ValorDeParametro>>}) {
  const params = await searchParams;
  const aviso = chaveDoCatalogo(avisos, params.aviso);
  const cliente = textoDoParametro(params.cliente);
  const pagina = Math.max(0, Math.min(10000, Number.parseInt(textoDoParametro(params.pagina) ?? "", 10) || 0));
  const contexto = ehUuid(cliente) ? "&cliente=" + cliente : "";
  const sessao = await obterSessao({ exigirLoja: true });
  if (!permite(sessao, "crm.atender") || !permite(sessao, "cliente.buscar"))
    return <MoldeReal sessao={sessao}><TituloPagina titulo="Encomendas"/><Aviso tom="aviso">Seu perfil não consulta encomendas.</Aviso></MoldeReal>;
  const { data, error } = await sessao.supabase.rpc("encomendas_da_loja", { p_pagina: pagina });
  return <MoldeReal sessao={sessao}>
    <TituloPagina titulo="Encomendas" sobretitulo={sessao.situacao.unidade_nome} subtitulo="A reposição reserva por 24 horas sem sinal, por ordem de chegada. O aviso exige consentimento e modelo aprovado." />
    {aviso && <Aviso tom={aviso === "fila" || aviso === "criada" || aviso === "encerrada" ? "sucesso" : "aviso"}>{avisos[aviso]}</Aviso>}
    {error || !data ? <Aviso tom="aviso">Consulta de encomendas indisponível nesta versão.</Aviso> : <>
      {ehUuid(cliente) ? <Cartao titulo="Produto sem estoque">
        <BotaoLink href={"/clientes/" + cliente} variante="secundario">Conferir cliente</BotaoLink>
        <form action={registrarEncomenda} className="mt-3 flex flex-wrap items-end gap-3">
          <input type="hidden" name="cliente" value={cliente}/><input type="hidden" name="chave" value={randomUUID()}/>
          <label>SKU do produto<input required maxLength={60} name="sku" className="block min-h-11 w-full rounded-xl border p-2"/></label>
          <Botao type="submit">Registrar encomenda</Botao>
        </form>
      </Cartao> : <BotaoLink href="/clientes">Escolher cliente para encomendar</BotaoLink>}
      {!data.length && <p>Nenhuma encomenda aberta nesta página.</p>}
      {data.slice(0,30).map(e => <Cartao key={e.id} titulo={e.produto} subtitulo={e.sku + " · " + e.cliente}>
        <p>{e.estado==="ativa" && e.reservada_ate ? "Reservado até "+new Date(e.reservada_ate).toLocaleString("pt-BR",{timeZone:"America/Sao_Paulo"})
          : e.estado ? "Reserva "+e.estado : e.disponivel ? "Chegou à loja. Confira o produto antes de reservar." : "Aguardando reposição"}</p>
        {e.estado==="ativa" && permite(sessao,"venda.registrar") && <form action={atenderEncomenda} className="my-3">
          <input type="hidden" name="id" value={e.id}/>
          <Botao type="submit">Levar cliente e produto ao PDV</Botao>
          <p className="text-sm">A reserva passa para o carrinho. Confira o preço e finalize o pagamento no balcão.</p>
        </form>}
        {e.aviso && <p>WhatsApp · {e.aviso.replaceAll("_"," ")}</p>}
        {(e.disponivel || (e.estado==="ativa"&&!e.aviso)) && permite(sessao,"venda.registrar") &&
          <form action={reservarEncomenda} className="my-3">
            <input type="hidden" name="id" value={e.id}/>
            <Botao type="submit">{e.estado==="ativa"?"Tentar aviso com consentimento":"Reservar 24 h e avisar com consentimento"}</Botao>
          </form>}
        <div className="my-3 flex flex-wrap gap-2">
          <BotaoLink href={"/clientes/"+e.cliente_id} variante="secundario">Ficha do cliente</BotaoLink>
          {(e.disponivel || e.estado==="ativa") && <BotaoLink href={"/atendimento?cliente="+e.cliente_id}>Consultar WhatsApp</BotaoLink>}
        </div>
        <details><summary className="cursor-pointer">Encerrar encomenda</summary>
          <form action={encerrarEncomenda} className="flex flex-wrap gap-3 py-2">
            <input type="hidden" name="id" value={e.id}/>
            <label><input type="checkbox" required name="confirmar" value="sim"/> Confirmo o encerramento e a liberação da reserva ativa</label>
            <Botao type="submit" variante="secundario">Encerrar</Botao>
          </form>
        </details>
      </Cartao>)}
      {pagina > 0 && <BotaoLink href={`/crm/encomendas?pagina=${pagina - 1}${contexto}`}>Anterior</BotaoLink>}
      {data.length > 30 && pagina < 10000 && <BotaoLink href={`/crm/encomendas?pagina=${pagina + 1}${contexto}`}>Próxima</BotaoLink>}
    </>}
  </MoldeReal>;
}
