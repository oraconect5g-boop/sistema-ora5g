import { randomUUID } from "node:crypto";
import { MoldeReal } from "../../../componentes/MoldeReal";
import { Aviso, Botao, BotaoLink, Cartao, TituloPagina } from "../../../componentes/ui";
import { permite } from "../../../lib/acesso/molde";
import { ehUuid } from "../../../lib/acesso/regras";
import { obterSessao } from "../../../lib/acesso/sessao";
import { chaveDoCatalogo, textoDoParametro, type ValorDeParametro } from "../../../lib/parametros";
import { registrarEncomenda, encerrarEncomenda } from "./acoes";

const avisos = {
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
  const sessao = await obterSessao({ exigirLoja: true });
  if (!permite(sessao, "crm.atender") || !permite(sessao, "cliente.buscar"))
    return <MoldeReal sessao={sessao}><TituloPagina titulo="Encomendas"/><Aviso tom="aviso">Seu perfil não consulta encomendas.</Aviso></MoldeReal>;
  const { data, error } = await sessao.supabase.rpc("encomendas_da_loja", { p_pagina: pagina });
  return <MoldeReal sessao={sessao}>
    <TituloPagina titulo="Encomendas" sobretitulo={sessao.situacao.unidade_nome} subtitulo="O saldo é consultado ao abrir a fila. Uma encomenda não reserva estoque." />
    {aviso && <Aviso tom={aviso === "criada" || aviso === "encerrada" ? "sucesso" : "aviso"}>{avisos[aviso]}</Aviso>}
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
        <p>{e.disponivel ? "Chegou à loja. Confira o saldo antes de avisar o cliente." : "Aguardando reposição"}</p>
        <div className="my-3 flex flex-wrap gap-2">
          <BotaoLink href={"/clientes/"+e.cliente_id} variante="secundario">Ficha do cliente</BotaoLink>
          {e.disponivel && <BotaoLink href={"/atendimento?cliente="+e.cliente_id}>Consultar WhatsApp</BotaoLink>}
        </div>
        <details><summary className="cursor-pointer">Encerrar encomenda</summary>
          <form action={encerrarEncomenda} className="flex flex-wrap gap-3 py-2">
            <input type="hidden" name="id" value={e.id}/>
            <label><input type="checkbox" required name="confirmar" value="sim"/> Confirmo o encerramento</label>
            <Botao type="submit" variante="secundario">Encerrar</Botao>
          </form>
        </details>
      </Cartao>)}
      {pagina > 0 && <BotaoLink href={"/crm/encomendas?pagina="+(pagina-1)}>Anterior</BotaoLink>}
      {data.length > 30 && pagina < 10000 && <BotaoLink href={"/crm/encomendas?pagina="+(pagina+1)}>Próxima</BotaoLink>}
    </>}
  </MoldeReal>;
}
