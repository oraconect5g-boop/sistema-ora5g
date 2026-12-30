// Leituras da assistência (lote L12a): a lista das OS pela regra de leitura do banco (RLS), as contagens do topo e a
// OS com a trilha e as fotos. Falha de leitura nunca vira zero nem lista vazia: cada leitura devolve o próprio estado.
import { nomesDaEquipe } from "../acesso/nomes";
import type { obterSessao } from "../acesso/sessao";
import type { Leitura } from "../leitura-do-banco";
import { lerFatoCobrancaEntrega, type FatoCobrancaEntrega, ehLocal, ehServico, ehSituacao, type Local, type PecaDoOrcamento, type ServicoDaOs, type SituacaoDaOs } from "./regras";

type Cliente = Awaited<ReturnType<typeof obterSessao>>["supabase"];
const SEM_TABELA = new Set(["PGRST205", "42P01", "PGRST202", "42883"]);
const SEM_COLUNA = new Set(["42703", "PGRST204"]);
export const POR_PAGINA = 50;

// L12c: "prontas" = conserto concluído e o aparelho de volta na loja, esperando a cobrança no PDV e a entrega.
export const VISOES = { abertas: "Abertas", na_loja: "Na loja", prontas: "Prontas para entregar", fora: "Fora da loja", tecnico: "Com o técnico", transito: "Em trânsito", encerradas: "Encerradas" } as const;
export type Visao = keyof typeof VISOES;
export const ehVisao = (v: unknown): v is Visao => typeof v === "string" && Object.hasOwn(VISOES, v);
const FORA: Local[] = ["a_caminho_do_tecnico", "com_tecnico", "a_caminho_da_loja"];

export type OsDaLista = {
  id: string; numero: number; unidadeId: string; clienteNome: string; aparelho: string; imei: string | null; numeroSerie: string | null;
  local: Local; situacao: SituacaoDaOs; prazo: string | null; abertaEm: string; atualizadaEm: string;
};
const COLUNAS_DA_LISTA = "id, numero, unidade_id, cliente_nome, aparelho, imei, numero_serie, local, situacao, prazo, aberta_em, atualizada_em";
type LinhaDaLista = { id: string; numero: number; unidade_id: string; cliente_nome: string; aparelho: string; imei: string | null; numero_serie: string | null;
  local: string; situacao: string; prazo: string | null; aberta_em: string; atualizada_em: string };

function daLista(l: LinhaDaLista): OsDaLista | null {
  if (!ehLocal(l.local) || !ehSituacao(l.situacao)) return null;
  return { id: l.id, numero: l.numero, unidadeId: l.unidade_id, clienteNome: l.cliente_nome, aparelho: l.aparelho, imei: l.imei, numeroSerie: l.numero_serie,
    local: l.local, situacao: l.situacao, prazo: l.prazo, abertaEm: l.aberta_em, atualizadaEm: l.atualizada_em };
}

/** Uma página da lista da visão escolhida, com o total contado no banco (as abertas da mais antiga para a mais nova). */
export async function listarOrdens(supabase: Cliente, visao: Visao, pagina: number, tecnico?: string): Promise<Leitura<{ ordens: OsDaLista[]; total: number }>> {
  let consulta = supabase.from("ordens_servico").select(COLUNAS_DA_LISTA, { count: "exact" });
  if (tecnico) consulta = consulta.eq("tecnico_responsavel_id", tecnico);
  if (visao === "encerradas") consulta = consulta.neq("situacao", "aberta");
  else consulta = consulta.eq("situacao", "aberta");
  if (visao === "na_loja") consulta = consulta.eq("local", "loja");
  if (visao === "prontas") consulta = consulta.eq("local", "loja").eq("servico", "concluido");
  if (visao === "tecnico") consulta = consulta.eq("local", "com_tecnico");
  if (visao === "transito") consulta = consulta.in("local", ["a_caminho_do_tecnico", "a_caminho_da_loja"]);
  if (visao === "fora") consulta = consulta.in("local", FORA);
  const ordenada = visao === "encerradas"
    ? consulta.order("encerrada_em", { ascending: false }).order("id")
    : consulta.order("aberta_em", { ascending: true }).order("id");
  const r = await ordenada.range(pagina * POR_PAGINA, pagina * POR_PAGINA + POR_PAGINA - 1);
  if (r.error) {
    if (SEM_TABELA.has(r.error.code) || (visao === "prontas" && SEM_COLUNA.has(r.error.code))) return { estado: "indisponivel" };
    console.error("assistência: falha ao listar as ordens de serviço", { codigo: r.error.code || null });
    return { estado: "falha" };
  }
  const ordens = (r.data as LinhaDaLista[]).map(daLista);
  if (ordens.some((o) => o === null) || r.count === null) return { estado: "falha" };
  return { estado: "ok", dados: { ordens: ordens as OsDaLista[], total: r.count } };
}

/** As contagens do topo (na loja, prontas, com o técnico, atrasadas). Sem número do banco, fica nulo: nunca zero. */
export async function contarOrdens(supabase: Cliente, hoje: string, tecnico?: string): Promise<{ naLoja: number; fora: number; atrasadas: number; prontas: number | null } | null> {
  const base = () => {
    const consulta = supabase.from("ordens_servico").select("id", { count: "exact", head: true }).eq("situacao", "aberta");
    return tecnico ? consulta.eq("tecnico_responsavel_id", tecnico) : consulta;
  };
  const [naLoja, fora, atrasadas, prontas] = await Promise.all([
    base().eq("local", "loja"), base().in("local", FORA), base().lt("prazo", hoje), base().eq("local", "loja").eq("servico", "concluido"),
  ]);
  if (naLoja.error || fora.error || atrasadas.error || naLoja.count === null || fora.count === null || atrasadas.count === null) return null;
  // As prontas dependem do andamento do serviço (L12b): sem ele, só esse número fica nulo.
  return { naLoja: naLoja.count, fora: fora.count, atrasadas: atrasadas.count, prontas: prontas.error ? null : prontas.count };
}

// ---------------------------------------------------------------------------------------------
// A OS com a trilha e as fotos
// ---------------------------------------------------------------------------------------------
export type OrdemDeServico = {
  id: string; numero: number; organizacao_id: string; unidade_id: string; cliente_id: string; cliente_nome: string; contato_mascarado: string;
  aparelho: string; imei: string | null; numero_serie: string | null; defeito: string; estado_entrada: string; acessorios: string[]; acessorios_obs: string | null;
  prazo: string | null; local: Local; situacao: SituacaoDaOs; assistencia_id: string | null; tecnico_responsavel_id: string | null; aberta_por: string; aberta_em: string; atualizada_em: string;
  encerrada_em: string | null; motivo_encerramento: string | null;
};
export type EventoDaOs = { id: number; tipo: string; local_de: string | null; local_para: string | null; observacao: string | null; em_nome_do_tecnico: boolean; usuario_id: string; ocorrido_em: string };
export type FotoDaOs = { id: string; caminho: string; url: string | null; enviada_em: string; lado:"frente"|"verso"|"outro"|null;fase:"entrada"|"retorno"|null;custodia_evento_id:number|null };
export type OrcamentoDaOs = {
  id: string; numero: number; diagnostico: string; pecas: PecaDoOrcamento[]; mao_de_obra_centavos: number; pecas_centavos: number; total_centavos: number;
  prazo_dias: number | null; situacao: "aguardando_cliente" | "aprovado" | "recusado" | "substituido"; em_nome_do_tecnico: boolean; observacao: string | null;
  registrado_por: string; registrado_em: string; resposta_canal: string | null; resposta_observacao: string | null; respondido_por: string | null; respondido_em: string | null;
};
/** Peça do estoque usada na OS (L12d), com o nome e o SKU da variação. */
export type PecaDaOs = {
  id: string; unidade_id: string; variante_id: string; nome: string; sku: string; quantidade: number; em_nome_do_tecnico: boolean; observacao: string | null;
  registrado_por: string; registrado_em: string; devolvida_em: string | null; devolvida_por: string | null; motivo_devolucao: string | null;
};
/** A venda que cobrou o conserto (L12c). O número vem da venda, quando quem vê pode lê-la, ou da trilha da OS. */
export type CobrancaDaOs = { vendaId: string | null; cobradaEm: string | null; vendaNumero: number | null; vendaVisivel: boolean; fatoEntrega: FatoCobrancaEntrega | null };
export type LeituraDaOs =
  | { estado: "ok"; os: OrdemDeServico; eventos: EventoDaOs[]; fotos: FotoDaOs[]; nomes: Record<string, string>;
      /** L12b: nulo quando o banco ainda não tem o orçamento (migration orcamento_da_os): a tela esconde o cartão, sem inventar. */
      servico: ServicoDaOs | null; orcamentoDoResponsavel: boolean | null; orcamentos: OrcamentoDaOs[] | null;
      /** L12c: nulo quando o banco ainda não tem a cobrança (migration entrega_da_os): a tela esconde o cartão, sem inventar. */
      cobranca: CobrancaDaOs | null;
      /** L12d: nulo quando o banco ainda não tem as peças (migration pecas_da_os): a tela esconde o cartão. */
      pecas: PecaDaOs[] | null }
  | { estado: "nao_encontrada" } | { estado: "indisponivel" } | { estado: "falha" };

const COLUNAS_DA_OS = "id, numero, organizacao_id, unidade_id, cliente_id, cliente_nome, contato_mascarado, aparelho, imei, numero_serie, defeito, estado_entrada, "
  + "acessorios, acessorios_obs, prazo, local, situacao, assistencia_id, tecnico_responsavel_id, aberta_por, aberta_em, atualizada_em, encerrada_em, motivo_encerramento";

async function lerAndamento(supabase: Cliente, id: string) {
  const atual = await supabase.from("ordens_servico").select("servico, orcamento_do_responsavel").eq("id", id).maybeSingle();
  if (!atual.error || !SEM_COLUNA.has(atual.error.code)) return atual;
  // Banco anterior ao indicador: mantém o andamento visível e deixa a autorização sem confirmação.
  return supabase.from("ordens_servico").select("servico").eq("id", id).maybeSingle();
}

export async function lerOrdem(supabase: Cliente, id: string, tecnico?: string): Promise<LeituraDaOs> {
  let consulta = supabase.from("ordens_servico").select(COLUNAS_DA_OS).eq("id", id);
  if (tecnico) consulta = consulta.eq("tecnico_responsavel_id", tecnico);
  const os = await consulta.maybeSingle();
  if (os.error) {
    if (SEM_TABELA.has(os.error.code) || SEM_COLUNA.has(os.error.code)) return { estado: "indisponivel" };
    console.error("assistência: falha ao ler a ordem de serviço", { codigo: os.error.code || null });
    return { estado: "falha" };
  }
  if (!os.data) return { estado: "nao_encontrada" };
  const linha = os.data as unknown as OrdemDeServico;
  if (tecnico && linha.tecnico_responsavel_id !== tecnico) return { estado: "nao_encontrada" };
  if (!ehLocal(linha.local) || !ehSituacao(linha.situacao)) return { estado: "falha" };
  const [eventos, fotos, servico, orcamentos, cobranca, pecas] = await Promise.all([
    supabase.from("os_eventos").select("id, tipo, local_de, local_para, observacao, em_nome_do_tecnico, usuario_id, ocorrido_em").eq("os_id", id).order("id"),
    supabase.from("os_fotos").select("id, caminho, enviada_em, lado, fase, custodia_evento_id").eq("os_id", id).order("enviada_em").order("id"),
    // L12b, lidos à parte: num banco sem o orçamento, a coluna e a tabela faltam e a OS continua aparecendo.
    lerAndamento(supabase, id),
    supabase.from("os_orcamentos").select("id, numero, diagnostico, pecas, mao_de_obra_centavos, pecas_centavos, total_centavos, prazo_dias, situacao, em_nome_do_tecnico, "
      + "observacao, registrado_por, registrado_em, resposta_canal, resposta_observacao, respondido_por, respondido_em").eq("os_id", id).order("numero", { ascending: false }),
    // L12c, lida à parte do mesmo jeito: num banco sem a cobrança, a OS continua aparecendo.
    supabase.from("ordens_servico").select("venda_id, cobrada_em").eq("id", id).maybeSingle(),
    // L12d, lida à parte do mesmo jeito.
    supabase.from("os_pecas").select("id, unidade_id, variante_id, quantidade, em_nome_do_tecnico, observacao, registrado_por, registrado_em, devolvida_em, devolvida_por, motivo_devolucao")
      .eq("os_id", id).order("registrado_em"),
  ]);
  if (eventos.error || fotos.error) {
    console.error("assistência: falha ao ler a trilha ou as fotos", { codigo: eventos.error?.code ?? fotos.error?.code ?? null });
    return { estado: "falha" };
  }
  const caminhos = fotos.data.map((f) => f.caminho);
  const assinadas = caminhos.length ? await supabase.storage.from("os").createSignedUrls(caminhos, 600) : { data: [], error: null };
  const urlDe = (caminho: string) => (assinadas.error ? null : assinadas.data?.find((a) => a.path === caminho && !a.error)?.signedUrl ?? null);
  const andamento = servico.error ? null : (servico.data as { servico?: unknown; orcamento_do_responsavel?: unknown } | null);
  const daServico = andamento?.servico;
  const listaDeOrcamentos = orcamentos.error ? null : (orcamentos.data as unknown as OrcamentoDaOs[]);
  if ((servico.error && !SEM_COLUNA.has(servico.error.code)) || (orcamentos.error && !SEM_TABELA.has(orcamentos.error.code))) {
    console.error("assistência: falha ao ler o orçamento", { codigo: servico.error?.code ?? orcamentos.error?.code ?? null });
    return { estado: "falha" };
  }
  if (cobranca.error && !SEM_COLUNA.has(cobranca.error.code)) {
    console.error("assistência: falha ao ler a cobrança", { codigo: cobranca.error.code || null });
    return { estado: "falha" };
  }
  if (pecas.error && !SEM_TABELA.has(pecas.error.code)) {
    console.error("assistência: falha ao ler as peças", { codigo: pecas.error.code || null });
    return { estado: "falha" };
  }
  type LinhaDaPeca = Omit<PecaDaOs, "nome" | "sku">;
  const linhasDasPecas = pecas.error ? null : (pecas.data as unknown as LinhaDaPeca[]);
  let listaDePecas: PecaDaOs[] | null = null;
  if (linhasDasPecas) {
    const idsDasVariantes = [...new Set(linhasDasPecas.map((p) => p.variante_id))];
    const variantes = idsDasVariantes.length ? await supabase.from("variantes").select("id, sku, nome").in("id", idsDasVariantes) : { data: [], error: null };
    const daVariante = (v: string) => (variantes.error ? undefined : variantes.data?.find((x) => x.id === v));
    listaDePecas = linhasDasPecas.map((p) => ({ ...p, nome: daVariante(p.variante_id)?.nome ?? "Peça", sku: daVariante(p.variante_id)?.sku ?? "" }));
  }
  const daCobranca = cobranca.error ? null : (cobranca.data as { venda_id: string | null; cobrada_em: string | null } | null);
  let vendaNumero: number | null = null;
  let vendaVisivel = false;
  if (daCobranca?.venda_id) {
    const venda = await supabase.from("vendas").select("numero").eq("id", daCobranca.venda_id).maybeSingle();
    if (!venda.error && venda.data) {
      vendaNumero = venda.data.numero;
      vendaVisivel = true;
    } else {
      // Quem não lê a venda (o vendedor que não cobrou) vê o número pela trilha da OS.
      const cobrada = [...eventos.data].reverse().find((e) => e.tipo === "cobrada");
      const numero = /nº (\d+)/.exec(cobrada?.observacao ?? "")?.[1];
      vendaNumero = numero ? Number(numero) : null;
    }
  }
  const leituraEntrega = (linha.situacao === "entregue" || (linha.situacao === "aberta" && daCobranca?.venda_id)) ? await supabase.rpc("os_cobranca_entrega", { p_os: id }) : null;
  const fatoEntrega = leituraEntrega && !leituraEntrega.error ? lerFatoCobrancaEntrega(leituraEntrega.data) : null;
  const pessoas = [...new Set([linha.aberta_por, ...(linha.tecnico_responsavel_id ? [linha.tecnico_responsavel_id] : []), ...eventos.data.map((e) => e.usuario_id), ...(listaDeOrcamentos ?? []).flatMap((o) => [o.registrado_por, o.respondido_por]).filter((x): x is string => Boolean(x)),
    ...(listaDePecas ?? []).flatMap((p) => [p.registrado_por, p.devolvida_por]).filter((x): x is string => Boolean(x))])];
  // Achado 18 (06/12): o gerente lê o nome da equipe da loja pela nomes_da_equipe; quem ele não pode ver fica sem nome ("—").
  const perfis = await nomesDaEquipe(supabase, pessoas);
  const nomes: Record<string, string> = {};
  for (const p of perfis.data ?? []) nomes[p.id] = p.nome;
  return {
    estado: "ok", os: linha, eventos: eventos.data as EventoDaOs[],
    fotos: fotos.data.map((f) => ({ id: f.id, caminho: f.caminho, url: urlDe(f.caminho), enviada_em: f.enviada_em, lado:f.lado==="frente"||f.lado==="verso"||f.lado==="outro"?f.lado:null, fase:f.fase==="entrada"||f.fase==="retorno"?f.fase:null, custodia_evento_id:Number.isSafeInteger(f.custodia_evento_id)?f.custodia_evento_id:null })), nomes,
    servico: ehServico(daServico) ? daServico : null, orcamentos: listaDeOrcamentos,
    orcamentoDoResponsavel: typeof andamento?.orcamento_do_responsavel === "boolean" ? andamento.orcamento_do_responsavel : null,
    cobranca: daCobranca ? { vendaId: daCobranca.venda_id, cobradaEm: daCobranca.cobrada_em, vendaNumero, vendaVisivel, fatoEntrega } : null,
    pecas: listaDePecas,
  };
}

/** As assistências ativas da rede (para escolher para onde o aparelho vai). Nulo: banco sem a leitura ou falha. */
export async function assistenciasDaRede(supabase: Cliente): Promise<{ id: string; nome: string }[] | null> {
  const r = await supabase.rpc("os_assistencias");
  if (r.error || !Array.isArray(r.data)) return null;
  return (r.data as { id?: unknown; nome?: unknown }[]).filter((a): a is { id: string; nome: string } => typeof a.id === "string" && typeof a.nome === "string");
}

export type TecnicoDisponivel = { assistencia_id: string; tecnico_id: string; nome: string };

export async function tecnicosDisponiveis(supabase: Cliente): Promise<TecnicoDisponivel[] | null> {
  const r = await supabase.rpc("os_tecnicos_disponiveis");
  return r.error ? null : r.data;
}
