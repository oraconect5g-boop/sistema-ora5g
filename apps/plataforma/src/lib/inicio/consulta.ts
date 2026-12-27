// Consultas dos painéis do Início (lote G1). Cada leitura devolve o próprio estado: "ok",
// "indisponivel" (o banco do ambiente ainda não tem a função) ou "falha" (a consulta não respondeu ou
// veio em forma inesperada). Falha nunca vira zero e não derruba a página: as pendências e os atalhos
// do Início continuam. O que cada perfil lê é decidido no banco (RLS e tem_permissao); a visão daqui
// só escolhe quais perguntas fazer. Os registros de erro levam só o código, nunca valor nem nome.
import { FalhaDoServico, type obterSessao } from "../acesso/sessao";
import { consultarProducao } from "../connect/consulta-producao";
import type { ProducaoDoBanco } from "../connect/producao";
import { ValorForaDoLimite } from "../dinheiro";
import { consultarEstoque } from "../estoque/consulta-painel";
import type { EstoqueDoBanco } from "../estoque/painel";
import { consultarPainel } from "../financeiro/consulta";
import type { Escopo, LojaDoFiltro } from "../financeiro/escopo";
import { janelasDoPeriodo, RespostaInesperada, resumoDoPainel, type Janela, type PeriodoFinanceiro, type ResumoFinanceiro } from "../financeiro/painel";
import { consultarMargem } from "../margem/consulta";
import { consultarMetas, consultarMetasDasLojas } from "../metas/consulta";
import { mesDeHoje, type MetasDasLojas, type MetasDoBanco } from "../metas/painel";
import type { MargemDoBanco } from "../margem/painel";
import { consultarRecebiveis, JANELA_PADRAO, type LeituraDosRecebiveis } from "../pagamentos/recebiveis";
import { depositosDoEstoque, lerMaisVendidos, MAIS_VENDIDOS_NA_TELA, type ProdutoMaisVendido } from "./gestao";
import { escopoDoInicio, lerVendas, lojasDoFiltro, type Leitura, type VendasDoBanco, type Visao } from "./painel";

type Cliente = Awaited<ReturnType<typeof obterSessao>>["supabase"];
const FUNCAO_AUSENTE = new Set(["PGRST202", "42883"]);
const FALHA = { estado: "falha" } as const;
const INDISPONIVEL = { estado: "indisponivel" } as const;

/** Vendas do período inteiro, somadas no banco (public.vendas_painel, com o RLS de quem pede). */
export async function consultarVendas(supabase: Cliente, janela: Janela, filtro: { unidade: string | null; vendedor: string | null }, porHora: boolean): Promise<Leitura<VendasDoBanco>> {
  const r = await supabase.rpc("vendas_painel", {
    p_inicio: janela.inicio.toISOString(), p_fim: janela.fim.toISOString(), p_por_hora: porHora,
    ...(filtro.unidade ? { p_unidade: filtro.unidade } : {}),
    ...(filtro.vendedor ? { p_vendedor: filtro.vendedor } : {}),
  });
  if (r.error) {
    if (FUNCAO_AUSENTE.has(r.error.code)) return INDISPONIVEL;
    console.error("inicio: falha ao consultar vendas_painel", { codigo: r.error.code || null });
    return FALHA;
  }
  try {
    return { estado: "ok", dados: lerVendas(r.data) };
  } catch (erro) {
    if (!(erro instanceof RespostaInesperada) && !(erro instanceof ValorForaDoLimite)) throw erro;
    console.error("inicio: resposta inesperada de vendas_painel");
    return FALHA;
  }
}

/** Recebimentos e gaveta do período: a mesma leitura e o mesmo cálculo do /financeiro. */
export async function consultarFinanceiro(supabase: Cliente, janela: Janela, unidade: string | null): Promise<Leitura<ResumoFinanceiro>> {
  try {
    const painel = await consultarPainel(supabase, janela, unidade, false);
    return painel === "indisponivel" ? INDISPONIVEL : { estado: "ok", dados: resumoDoPainel(painel) };
  } catch (erro) {
    const motivo = erro instanceof FalhaDoServico ? "consulta" : erro instanceof RespostaInesperada || erro instanceof ValorForaDoLimite ? "resposta" : null;
    if (!motivo) throw erro;
    console.error("inicio: falha ao ler financeiro_painel", { motivo });
    return FALHA;
  }
}

/** T5a: os mais vendidos do período, por produto, em quantidade (public.vendas_mais_vendidos, com o RLS de quem pede). */
export async function consultarMaisVendidos(supabase: Cliente, janela: Janela, unidade: string | null): Promise<Leitura<ProdutoMaisVendido[]>> {
  const r = await supabase.rpc("vendas_mais_vendidos", {
    p_inicio: janela.inicio.toISOString(), p_fim: janela.fim.toISOString(), p_limite: MAIS_VENDIDOS_NA_TELA, ...(unidade ? { p_unidade: unidade } : {}),
  });
  if (r.error) {
    if (FUNCAO_AUSENTE.has(r.error.code)) return INDISPONIVEL;
    console.error("inicio: falha ao consultar vendas_mais_vendidos", { codigo: r.error.code || null });
    return FALHA;
  }
  try {
    return { estado: "ok", dados: lerMaisVendidos(r.data) };
  } catch (erro) {
    if (!(erro instanceof RespostaInesperada) && !(erro instanceof ValorForaDoLimite)) throw erro;
    console.error("inicio: resposta inesperada de vendas_mais_vendidos");
    return FALHA;
  }
}

/**
 * T5a: os aparelhos disponíveis nos depósitos (o painel do estoque só soma o disponível dos locais que vendem). Conta os
 * itens no estoque, disponíveis e sem ICCID: aparelho tem IMEI e não tem ICCID; chip, o contrário (o gatilho do banco
 * confere). O RLS de quem pede vale (estoque.consultar no depósito).
 */
export async function aparelhosNoDeposito(supabase: Cliente, depositos: readonly string[]): Promise<Leitura<number>> {
  const r = await supabase.from("itens_serializados").select("id", { count: "exact", head: true })
    .in("unidade_id", [...depositos]).eq("em_estoque", true).eq("situacao", "disponivel").is("iccid", null);
  if (r.error || typeof r.count !== "number") {
    console.error("inicio: falha ao contar os aparelhos do depósito", { codigo: r.error?.code || null });
    return FALHA;
  }
  return { estado: "ok", dados: r.count };
}

/** Nome de quem aparece no ranking (public.ranking_nomes: só responde a quem tem ranking.ver na loja da venda). */
export async function nomesDoRanking(supabase: Cliente, vendedores: readonly string[]): Promise<Leitura<Map<string, string>>> {
  if (vendedores.length === 0) return { estado: "ok", dados: new Map() };
  const r = await supabase.rpc("ranking_nomes", { p_vendedores: [...vendedores] });
  if (r.error) {
    if (FUNCAO_AUSENTE.has(r.error.code)) return INDISPONIVEL;
    console.error("inicio: falha ao consultar ranking_nomes", { codigo: r.error.code || null });
    return FALHA;
  }
  const linhas: unknown = r.data;
  if (!Array.isArray(linhas)) {
    console.error("inicio: resposta inesperada de ranking_nomes");
    return FALHA;
  }
  const nomes = new Map<string, string>();
  for (const l of linhas as { id?: unknown; nome?: unknown }[]) {
    if (typeof l?.id === "string" && typeof l.nome === "string" && l.nome !== "") nomes.set(l.id, l.nome);
  }
  return { estado: "ok", dados: nomes };
}

/**
 * As lojas que vendem (físicas e online) e que a pessoa lê, em ordem alfabética; null quando a
 * leitura falha. Quem vê a rede escolhe a loja por esta lista, no Início e nos Relatórios.
 */
export async function lojasQueVendem(supabase: Cliente, origem: string): Promise<LojaDoFiltro[] | null> {
  const r = await supabase.from("unidades").select("id, nome, tipo").in("tipo", ["loja_fisica", "online"]).order("nome");
  if (r.error) {
    console.error(`${origem}: falha ao consultar as lojas`, { codigo: r.error.code || null });
    return null;
  }
  return r.data.map((l) => ({ id: l.id, nome: l.nome }));
}

/**
 * O painel da gestão (T5a): o que entrou no Início de quem gere no lugar da grade de pendências (que segue no sino). O
 * financeiro é o mesmo `financeiro` dos painéis; a meta e a loja destaque do mês saem de `metaDaGestao`.
 */
export type GestaoDoInicio = {
  /** Os mais vendidos do período, por produto, em quantidade. */
  maisVendidos: Leitura<ProdutoMaisVendido[]>;
  /** O que falta receber das maquininhas, do Pix na conta e das financeiras. null: sem pagamento.conciliar. */
  aReceber: LeituraDosRecebiveis | null;
  /** A posição de agora do estoque do recorte (e o estoque abaixo do mínimo). null: sem estoque.consultar. */
  estoque: Leitura<EstoqueDoBanco> | null;
  /** Os aparelhos disponíveis nos depósitos: só na rede inteira, quando a pessoa consulta algum depósito. */
  deposito: Leitura<number> | null;
  /** As vendas de hoje, para o vendedor destaque do dia (as mesmas do período quando ele é hoje). */
  doDia: Leitura<VendasDoBanco>;
};

export type PaineisComDados = {
  visao: Exclude<Visao, "nenhuma">;
  periodo: PeriodoFinanceiro;
  escopo: Escopo;
  janelas: ReturnType<typeof janelasDoPeriodo>;
  /** Opções do filtro de loja; vazio para quem não escolhe loja. */
  filtroDeLojas: LojaDoFiltro[];
  /** Lojas do cadastro que a pessoa lê: entram com zero no desempenho da rede quando não venderam. */
  cadastro: LojaDoFiltro[];
  vendas: Leitura<VendasDoBanco>;
  /** A mesma janela, deslocada em dias inteiros, com o mesmo grão (hora ou dia). */
  anterior: Leitura<VendasDoBanco>;
  /** null: a visão do vendedor não lê recebimentos nem gaveta. */
  financeiro: Leitura<ResumoFinanceiro> | null;
  /** null: não se aplica (visão do vendedor, ou as vendas não foram lidas). */
  nomes: Leitura<Map<string, string>> | "sem_permissao" | null;
  /**
   * Margem bruta do período (lote G2a). "sem_permissao": quem pede não tem custo.ver, e o banco não
   * foi perguntado. null: a visão do vendedor não lê a margem.
   */
  margem: Leitura<MargemDoBanco> | "sem_permissao" | null;
  /** Chips vendidos e operações do Ora Connect confirmadas (lote G4a). null: a visão do vendedor não lê aqui. */
  producao: Leitura<ProducaoDoBanco> | null;
  /**
   * A meta do mês da loja do recorte, ou de cada loja da rede (lote G4c). null: quem pede não
   * acompanha metas (metas.gerir ou metas.ver_unidade), ou é a visão do vendedor.
   */
  metaDaGestao: Leitura<MetasDasLojas> | null;
  /** A própria meta do mês na loja do turno (G4c). null: fora da visão do vendedor, ou sem metas.ver_propria. */
  minhaMeta: Leitura<MetasDoBanco> | null;
  /** O painel da gestão (T5a). null: a visão do vendedor. */
  gestao: GestaoDoInicio | null;
};
export type PaineisDoInicio = { visao: "nenhuma" } | PaineisComDados;

export type PedidoDosPaineis = {
  visao: Visao;
  periodo: PeriodoFinanceiro;
  /** Parâmetro ?loja do endereço (só vale para quem vê a rede). */
  loja: string | undefined;
  turno: LojaDoFiltro;
  usuario: string;
  /** Tem ranking.ver na loja do turno. */
  ranking: boolean;
  /** Tem custo.ver na loja do turno. */
  custo: boolean;
  /** Acompanha as metas da loja (metas.gerir ou metas.ver_unidade) e as próprias (metas.ver_propria). */
  metas: { gestao: boolean; propria: boolean };
  /** T5a: concilia pagamentos (pagamento.conciliar: o a receber) e consulta o estoque (estoque.consultar). */
  conciliar: boolean;
  estoque: boolean;
  agora?: Date;
};

/**
 * Lê tudo o que os painéis do Início mostram, na visão de quem pede:
 *   rede      vendas da rede (ou da loja escolhida), recebimentos, ranking e, com custo.ver, a margem; e o painel da
 *             gestão (T5a): os mais vendidos, o vendedor destaque do dia e, com a permissão de cada um, o a receber e
 *             os aparelhos disponíveis;
 *   loja      o mesmo, só da loja do turno;
 *   vendedor  só as próprias vendas (p_vendedor) da loja do turno (p_unidade), sem recebimentos, gaveta, margem nem
 *             colegas;
 *   nenhuma   não pergunta nada ao banco.
 */
export async function lerPaineisDoInicio(supabase: Cliente, pedido: PedidoDosPaineis): Promise<PaineisDoInicio> {
  const { visao, periodo, turno } = pedido;
  if (visao === "nenhuma") return { visao };
  const janelas = janelasDoPeriodo(periodo, pedido.agora);
  const daRede = visao === "rede";

  const lido = daRede ? await lojasQueVendem(supabase, "inicio") : [];
  const cadastroLido = lido !== null;
  const cadastro = lido ?? [];
  const escopo = escopoDoInicio(pedido.loja, cadastro, turno, daRede);
  const base = { visao, periodo, escopo, janelas, cadastro, filtroDeLojas: daRede && cadastroLido ? lojasDoFiltro(cadastro, turno) : [] };
  // Sem a lista de lojas não dá para conferir a loja pedida no endereço: nenhum número é mostrado.
  if (!cadastroLido) {
    return {
      ...base, vendas: FALHA, anterior: FALHA, financeiro: FALHA, nomes: null, margem: pedido.custo ? FALHA : "sem_permissao", producao: FALHA, metaDaGestao: pedido.metas.gestao ? FALHA : null, minhaMeta: null,
      gestao: { maisVendidos: FALHA, aReceber: pedido.conciliar ? FALHA : null, estoque: pedido.estoque ? FALHA : null, deposito: null, doDia: FALHA },
    };
  }

  // J14 (decisão de 24/12): o vendedor vê só as próprias vendas da loja do turno, no período e na comparação; o ?loja do
  // endereço não muda isso. A rede e a loja seguem como estavam.
  const filtro = visao === "vendedor" ? { unidade: turno.id, vendedor: pedido.usuario } : { unidade: escopo.unidade, vendedor: null };
  // A margem só é pedida para quem tem custo.ver: sem a permissão, o banco nem é perguntado.
  // A meta é sempre a do mês de hoje (São Paulo), qualquer que seja o período escolhido.
  const mes = mesDeHoje(pedido.agora);
  const daGestao = visao !== "vendedor";
  const [vendas, anterior, financeiro, margem, producao, metaDaGestao, minhaMeta, maisVendidos, aReceber, estoque, vendasDeOutroPeriodo] = await Promise.all([
    consultarVendas(supabase, janelas.atual, filtro, janelas.porHora),
    consultarVendas(supabase, janelas.anterior, filtro, janelas.porHora),
    visao === "vendedor" ? null : consultarFinanceiro(supabase, janelas.atual, escopo.unidade),
    visao === "vendedor" ? null : pedido.custo ? consultarMargem(supabase, janelas.atual, escopo.unidade) : "sem_permissao" as const,
    visao === "vendedor" ? null : consultarProducao(supabase, janelas.atual, { unidade: escopo.unidade, vendedor: null }),
    visao !== "vendedor" && pedido.metas.gestao ? consultarMetasDasLojas(supabase, mes, escopo.unidade) : null,
    visao === "vendedor" && pedido.metas.propria ? consultarMetas(supabase, mes, turno.id) : null,
    // T5a: o painel da gestão. O a receber e o estoque só para quem tem a permissão (sem ela, o banco nem é perguntado);
    // as vendas de hoje, para o vendedor destaque do dia, só quando o período escolhido não é hoje.
    daGestao ? consultarMaisVendidos(supabase, janelas.atual, escopo.unidade) : null,
    daGestao && pedido.conciliar ? consultarRecebiveis(supabase, { loja: escopo.unidade, dias: JANELA_PADRAO }) : null,
    daGestao && pedido.estoque ? consultarEstoque(supabase, escopo.unidade) : null,
    daGestao && periodo !== "hoje" ? consultarVendas(supabase, janelasDoPeriodo("hoje", pedido.agora).atual, filtro, false) : null,
  ]);
  // Os depósitos só entram na rede inteira (o filtro de loja do Início só oferece as lojas que vendem).
  const depositos = escopo.unidade === null && estoque?.estado === "ok" ? depositosDoEstoque(estoque.dados) : [];
  // As vendas de hoje, para o vendedor destaque do dia: as do período, quando ele é hoje.
  const doDia = vendasDeOutroPeriodo ?? vendas;
  const vendedores = [...(vendas.estado === "ok" ? vendas.dados.vendedores : []), ...(daGestao && doDia.estado === "ok" ? doDia.dados.vendedores : [])];
  // A permissão vem antes do estado da leitura: quem não tem ranking.ver lê "sem permissão" mesmo
  // quando as vendas falharam, e o banco nem é perguntado pelos nomes.
  // Os nomes do ranking e os do vendedor destaque do dia numa ida só, junto com a contagem do depósito (T5a).
  const [deposito, nomes] = await Promise.all([
    depositos.length > 0 ? aparelhosNoDeposito(supabase, depositos) : null,
    visao === "vendedor" ? null
      : !pedido.ranking ? "sem_permissao" as const
      : vendas.estado !== "ok" && vendedores.length === 0 ? null
      : nomesDoRanking(supabase, [...new Set(vendedores.map((v) => v.vendedorId))]),
  ]);
  const gestao: GestaoDoInicio | null = !daGestao || maisVendidos === null ? null : { maisVendidos, aReceber, estoque, deposito, doDia };
  return { ...base, vendas, anterior, financeiro, nomes, margem, producao, metaDaGestao, minhaMeta, gestao };
}
