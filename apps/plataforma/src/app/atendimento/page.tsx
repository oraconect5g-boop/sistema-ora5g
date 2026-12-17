import { AlarmClock, Hand, Inbox, MessagesSquare, Settings, UserRound } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";

import { MoldeReal } from "../../componentes/MoldeReal";
import { Aviso, Avatar, Botao, BotaoLink, Cartao, EstadoVazio, FiltroSegmentado, Indicador, Selo, TituloPagina } from "../../componentes/ui";
import { permite } from "../../lib/acesso/molde";
import { ehUuid } from "../../lib/acesso/regras";
import { FalhaDoServico, obterSessao } from "../../lib/acesso/sessao";
import { CORES, ehCor, ehFiltro, ERROS_DO_ATENDIMENTO, FILTROS, FINALIDADES_DOS_MODELOS, haQuanto, TIPOS_DA_MENSAGEM, type Filtro } from "../../lib/atendimento/regras";
import { agora } from "../../lib/formato";
import { chaveDoCatalogo, textoDoParametro, type ValorDeParametro } from "../../lib/parametros";
import { randomUUID } from "node:crypto";
import { iniciarConversa, responderRede } from "./acoes";
import { CamposDoModelo, consentiu, type Caixa, type ConversaDaCaixa } from "./componentes";

export const metadata: Metadata = { title: "Conversas do WhatsApp" };
export const dynamic = "force-dynamic";

const OK = { respondida:"Resposta na fila do WhatsApp. A entrega depende do provedor.", encerrada: "Conversa encerrada. Ela fica na história do cliente." } as const;

function Linha({ c, gerencia, instante }: { c: ConversaDaCaixa; gerencia: boolean; instante: number }) {
  const ultima = c.ultima ? `${c.ultima.direcao === "saida" ? "Loja: " : ""}${c.ultima.texto ?? TIPOS_DA_MENSAGEM[c.ultima.tipo] ?? "Mensagem"}` : "Sem mensagens";
  return (
    <li>
      <Link href={`/atendimento/${c.id}`} className={`flex gap-3 rounded-xl border bg-white p-3 shadow-sm hover:border-acao ${c.atrasada ? "border-red-200" : "border-borda"}`}>
        <Avatar nome={c.nome} />
        <span className="min-w-0 flex-1">
          <span className="flex items-baseline justify-between gap-2">
            <span className="truncate font-semibold">{c.nome}</span>
            <span className="shrink-0 text-xs text-suave">{haQuanto(c.ultima_mensagem_em, instante)}</span>
          </span>
          <span className="block truncate text-sm text-suave">{ultima}</span>
          <span className="mt-1.5 flex flex-wrap gap-1">
            {c.pede_humano && <Selo tom="aviso" ponto>Pediu uma pessoa</Selo>}
            {c.atrasada && <Selo tom="perigo" ponto>Aguardando {haQuanto(c.aguardando_desde, instante).replace("há ", "")}</Selo>}
            {c.origem === "anuncio" && <Selo tom="info">Veio de anúncio</Selo>}
            {c.situacao === "aberta" && !c.janela_aberta && <Selo tom="neutro">Janela fechada</Selo>}
            {c.situacao === "aberta" && !c.atendente_id && <Selo tom="marca">Sem dono</Selo>}
            {gerencia && c.atendente && <Selo tom="neutro">{c.minha ? "Com você" : c.atendente}</Selo>}
            {!c.loja && <Selo tom="aviso">Sem loja</Selo>}
            {c.etiquetas.map((e) => <Selo key={e.nome} tom={ehCor(e.cor) ? CORES[e.cor] : "neutro"}>{e.nome}</Selo>)}
          </span>
        </span>
      </Link>
    </li>
  );
}

// A caixa de entrada do WhatsApp oficial (lote WHATS-b; ORA-WHATS-001 a 006), na loja do turno: quem atende vê as
// conversas sem dono e as suas; a gerência, as da loja; o Dono, também as que chegaram sem loja. Com ?cliente=, a
// história do cliente e o começo de uma conversa por modelo (um cliente de cada vez).
export default async function Atendimento({ searchParams }: { searchParams: Promise<{ ver?: ValorDeParametro; pagina?: ValorDeParametro; conversa?: ValorDeParametro; cliente?: ValorDeParametro; ok?: ValorDeParametro; erro?: ValorDeParametro }> }) {
  const parametros = await searchParams;
  const ok = chaveDoCatalogo(OK, parametros.ok);
  const erro = chaveDoCatalogo(ERROS_DO_ATENDIMENTO, parametros.erro);
  const ver = textoDoParametro(parametros.ver);
  const filtro: Filtro = ehFiltro(ver) ? ver : "padrao";
  const clienteId = textoDoParametro(parametros.cliente);
  const doCliente = ehUuid(clienteId) ? clienteId : null;
  const sessao = await obterSessao({ exigirLoja: true });
  const { supabase, situacao } = sessao;
  if (!permite(sessao, "crm.atender")) return <MoldeReal sessao={sessao}><TituloPagina titulo="Conversas do WhatsApp" /><Aviso tom="aviso">Seu papel não atende clientes nesta loja.</Aviso></MoldeReal>;
  const lida = await supabase.rpc("atendimento_caixa", { p_filtro: doCliente ? "cliente" : filtro === "padrao" ? (null as unknown as string) : filtro, p_cliente: doCliente as string });
  if (lida.error?.code === "PGRST202") {
    return <MoldeReal sessao={sessao}><TituloPagina sobretitulo={situacao.unidade_nome} titulo="Conversas do WhatsApp" /><Aviso tom="aviso" className="mt-4">{ERROS_DO_ATENDIMENTO.desligada}</Aviso></MoldeReal>;
  }
  if (lida.error?.code === "42501") return <MoldeReal sessao={sessao}><TituloPagina titulo="Conversas do WhatsApp" /><Aviso tom="aviso">Seu papel não atende clientes nesta loja.</Aviso></MoldeReal>;
  if (lida.error) throw new FalhaDoServico("atendimento_caixa");
  const caixa = lida.data as unknown as Caixa;
  const instante = agora().getTime();
  if (ver === "rede" && caixa.rede && !doCliente) {
    const pagina = Math.min(10000, Math.max(0, Number.parseInt(textoDoParametro(parametros.pagina) ?? "0", 10) || 0));
    const id = textoDoParametro(parametros.conversa);
    const lista = "/atendimento?ver=rede&pagina=";
    const r = id !== undefined && !ehUuid(id) ? null : await supabase.rpc("atendimento_rede", { p_pagina: pagina, ...(id ? { p_conversa: id } : {}) });
    type Registro = { unidade_resposta:string|null; janela:boolean; id: string; numero: number; loja: string; atendente: string | null; turno: boolean | null; aberta: boolean; humano: boolean;
      mensagens: { id: number; direcao: string; texto: string | null; tipo: string; criado_em: string; situacao: string }[] };
    const linhas = r && !r.error && Array.isArray(r.data) ? r.data as unknown as Registro[] : null;
    return <MoldeReal sessao={sessao}>
      <TituloPagina titulo="WhatsApp da rede" subtitulo="Responda pela loja indicada na conversa, sem alterar o turno." />
      <BotaoLink href={id ? lista + pagina : "/atendimento"} variante="secundario">{id ? "Voltar à rede" : "Caixa da loja"}</BotaoLink>
      {erro && <Aviso tom="aviso">{ERROS_DO_ATENDIMENTO[erro]}</Aviso>}
      {ok && <Aviso tom="sucesso">{OK[ok]}</Aviso>}
      {!linhas ? <Aviso tom="aviso">Consulta da rede indisponível ou sem acesso.</Aviso>
        : !linhas.length ? <p>Nenhuma conversa nesta página.</p> : linhas.slice(0, 30).map(c =>
          <Cartao key={c.id} titulo={`${c.loja} · nº ${c.numero}`} subtitulo={`${c.aberta ? "Aberta" : "Encerrada"} · ${c.atendente ?? "Sem atendente"}${c.humano ? " · Pede atendimento humano" : ""}`}>
            {id && <p className="text-xs text-suave">Até 200 mensagens mais recentes.</p>}
            {c.mensagens.map(m => <div key={m.id} className="border-b border-borda py-2">
              <p className="text-xs text-suave">{m.direcao === "entrada" ? "Cliente" : "Loja"} · {new Date(m.criado_em).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" })} · {m.situacao}</p>
              <p className="whitespace-pre-wrap break-words">{m.texto ?? m.tipo}</p>
            </div>)}
            {id && c.aberta && c.unidade_resposta && (c.janela ?
              <form action={responderRede} className="my-3 space-y-2">
                <input type="hidden" name="unidade" value={c.unidade_resposta}/>
                <input type="hidden" name="conversa" value={c.id}/>
                <input type="hidden" name="chave" value={`form:${randomUUID()}`}/>
                <label>Resposta pela loja {c.loja}<textarea className="block w-full rounded-xl border p-2" required name="texto" maxLength={4096}/></label>
                <Botao type="submit">Enviar por {c.loja}</Botao>
              </form> : <Aviso tom="aviso">Janela de resposta encerrada. Use um modelo aprovado na caixa da loja.</Aviso>)}
            {!id ? <BotaoLink tamanho="sm" href={lista + pagina + "&conversa=" + c.id}>Ler histórico</BotaoLink>
              : c.turno && <BotaoLink href={"/atendimento/" + c.id}>Abrir na loja do turno</BotaoLink>}
          </Cartao>)}
      {!id && pagina > 0 && <BotaoLink href={lista + (pagina - 1)}>Anterior</BotaoLink>}
      {!id && linhas && linhas.length > 30 && pagina < 10000 && <BotaoLink href={lista + (pagina + 1)}>Próxima</BotaoLink>}
    </MoldeReal>;
  }
  const { contagens } = caixa;
  const modelosDoCliente = caixa.cliente ? caixa.modelos.filter((m) => caixa.cliente !== null && consentiu(caixa.cliente, m)) : [];
  const opcoes = (Object.keys(FILTROS) as Filtro[])
    .filter((f) => (f !== "loja" || caixa.gerencia) && (f !== "sem_loja" || caixa.rede))
    .map((f) => ({
      href: f === "padrao" ? "/atendimento" : `/atendimento?ver=${f}`, rotulo: FILTROS[f], ativo: !doCliente && filtro === f,
      contagem: f === "minhas" ? contagens.minhas : f === "sem_dono" ? contagens.sem_dono : f === "loja" ? contagens.loja : f === "sem_loja" ? contagens.sem_loja : undefined,
    }));

  return (
    <MoldeReal sessao={sessao}>
      <TituloPagina sobretitulo={situacao.unidade_nome} titulo={caixa.cliente ? `Conversas de ${caixa.cliente.nome}` : "Conversas do WhatsApp"}
        subtitulo={`SLA de ${caixa.sla_minutos} min para a primeira resposta. Resposta livre só com a janela de 24 horas aberta; fora dela, um modelo aprovado. Nada de envio em massa.`}
        acao={caixa.gerencia ? <BotaoLink href="/atendimento/ajustes" tamanho="sm" variante="secundario"><Settings aria-hidden className="size-4" /> Ajustes</BotaoLink> : undefined} />
      {caixa.rede && !doCliente && <BotaoLink href="/atendimento?ver=rede" variante="secundario">WhatsApp da rede</BotaoLink>}
      {ok && <Aviso tom="sucesso" className="mt-4">{OK[ok]}</Aviso>}
      {erro && <Aviso tom="perigo" className="mt-4">{ERROS_DO_ATENDIMENTO[erro]}</Aviso>}
      {!caixa.ligado && (
        <Aviso tom="aviso" titulo="WhatsApp oficial desligado" className="mt-4">
          Aguardando as chaves da Meta no servidor e o Dono ligar o número em Ajustes. Até lá nada é enviado nem recebido; o que já existe continua aqui.
        </Aviso>
      )}

      {!caixa.cliente && (
        <div className="mt-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Indicador rotulo="Minhas" valor={contagens.minhas} icone={UserRound} />
          <Indicador rotulo="Sem dono" valor={contagens.sem_dono} icone={Inbox} />
          <Indicador rotulo="Fora do SLA" valor={contagens.atrasadas} icone={AlarmClock} tom={contagens.atrasadas ? "ruim" : "neutro"}
            detalhe={contagens.atrasadas ? `esperando mais de ${caixa.sla_minutos} min` : "nenhuma esperando demais"} />
          <Indicador rotulo="Pedem uma pessoa" valor={contagens.pedem_humano} icone={Hand} tom={contagens.pedem_humano ? "atencao" : "neutro"}
            detalhe={contagens.pedem_humano ? "sobem para o topo da lista" : undefined} />
        </div>
      )}

      {caixa.cliente && (
        <Cartao className="mt-4" titulo={`Cliente nº ${caixa.cliente.numero}`} subtitulo={caixa.cliente.telefone ?? "Sem telefone no cadastro"} icone={UserRound}
          acao={<BotaoLink href={`/clientes/${caixa.cliente.id}`} tamanho="sm" variante="secundario">Abrir a ficha</BotaoLink>}>
          <p className="flex flex-wrap gap-1 text-sm">
            <Selo tom={caixa.cliente.servico ? "sucesso" : "neutro"}>{caixa.cliente.servico ? "Autorizou os avisos do pedido e da nota" : "Sem consentimento para os avisos"}</Selo>
            <Selo tom={caixa.cliente.pos_venda ? "sucesso" : "neutro"}>{caixa.cliente.pos_venda ? "Autorizou o pós-venda" : "Sem consentimento para o pós-venda"}</Selo>
          </p>
          {caixa.ligado && caixa.cliente.ativo && !caixa.cliente.telefone && (
            <p className="mt-3 text-sm text-aviso">Confirme o WhatsApp na ficha antes de iniciar uma conversa.</p>
          )}
          {caixa.ligado && caixa.cliente.ativo && caixa.cliente.telefone && modelosDoCliente.length > 0 && (
            <div className="mt-3 space-y-2">
              <p className="text-sm font-semibold">Começar uma conversa (um modelo aprovado, só para este cliente)</p>
              {modelosDoCliente.map((m) => (
                <details key={m.id} className="rounded-xl border border-borda bg-white px-3 py-2">
                  <summary className="flex min-h-10 cursor-pointer items-center gap-2 text-sm font-semibold text-acao">
                    <MessagesSquare aria-hidden className="size-4" /> {FINALIDADES_DOS_MODELOS[m.finalidade] ?? m.finalidade}: {m.nome}
                  </summary>
                  <form action={iniciarConversa} className="mt-2 space-y-2">
                    <input type="hidden" name="cliente" value={caixa.cliente?.id} />
                    <CamposDoModelo modelo={m} />
                    <Botao type="submit">Enviar o modelo</Botao>
                  </form>
                </details>
              ))}
            </div>
          )}
          {caixa.ligado && caixa.modelos.length === 0 && <p className="mt-3 text-sm text-suave">Nenhum modelo aprovado com finalidade escolhida pelo Dono.</p>}
          {caixa.ligado && caixa.cliente.ativo && caixa.cliente.telefone && caixa.modelos.length > 0 && modelosDoCliente.length === 0 && (
            <p className="mt-3 text-sm text-suave">Sem o consentimento do cliente para os modelos aprovados: registre na ficha dele antes de começar uma conversa.</p>
          )}
        </Cartao>
      )}

      {!doCliente && <div className="mt-4"><FiltroSegmentado rotulo="Mostrar" opcoes={opcoes} /></div>}

      <ul className="mt-4 space-y-2">
        {caixa.conversas.map((c) => <Linha key={c.id} c={c} gerencia={caixa.gerencia} instante={instante} />)}
      </ul>
      {caixa.conversas.length === 0 && (
        <div className="mt-4">
          <EstadoVazio titulo={doCliente ? "Nenhuma conversa com este cliente que você possa ver" : "Nenhuma conversa aqui"} icone={MessagesSquare}>
            {doCliente ? "As conversas de outras lojas não aparecem." : "As conversas chegam pelo WhatsApp oficial da rede e aparecem na loja do turno."}
          </EstadoVazio>
        </div>
      )}
    </MoldeReal>
  );
}
