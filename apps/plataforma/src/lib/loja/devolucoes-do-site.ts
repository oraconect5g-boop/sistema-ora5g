// A fila "Devoluções do site" da loja do turno (ORA-ONLINE-005; ADR-032): as desistências dos pedidos pagos pelo site
// (o direito de arrependimento). Quem decide é o banco: a loja do turno, quem vende nela (a fila e a conferência da
// unidade), o gerente (a recusa e a aprovação, com a senha recente) e o Dono (o estorno de novo). Aqui ficam a leitura
// rigorosa de public.loja_devolucoes_da_loja e as mensagens. Mensagem só por código de catálogo: o endereço não injeta
// texto.
import { ehUuid } from "../acesso/regras";
import { PROVEDORES_DO_SITE, type ProvedorDoSite } from "./carrinho";
import { MOTIVOS_DA_RECUSA, SITUACOES_DA_DESISTENCIA, type MotivoDaRecusa, type SituacaoDaDesistencia } from "./arrependimento";

export type UnidadeDevolvida = {
  id: string; tipo: string; quantidade: number; situacao: "aguardando" | "conferida"; condicao: string | null; conferida_em: string | null;
  produto: string | null; variacao: string | null;
  /** Os 4 últimos números do IMEI/ICCID vendido (quem confere digita o do aparelho); nulo: acessório, sem número. */
  final_do_identificador: string | null;
};
export type DevolucaoDoSite = {
  id: string; numero: number; situacao: SituacaoDaDesistencia; provedor: ProvedorDoSite; valor_centavos: number;
  pedida_em: string; retirado_em: string | null; prazo_ate: string | null; recebida_em: string | null; aprovada_em: string | null;
  reembolsada_em: string | null; recusada_em: string | null; motivo_recusa: MotivoDaRecusa | null; explicacao_recusa: string | null;
  pedido: { codigo: string; nome: string; whatsapp_mascarado: string; situacao: string };
  venda: { numero: number; situacao: string } | null;
  unidades: UnidadeDevolvida[];
  /** O estorno: a situação do pagamento, a da fila do provedor (a da Asaas ou a da PicPay), a falha e a divergência. */
  estorno: { pagamento: string | null; situacao: string | null; falha: string | null; divergencia: string | null };
  /** Os contratos acessórios vendidos junto (o chip, o serviço e a Ora Connect): a equipe cancela. */
  contratos: { tipo: string; descricao: string }[];
  pode_decidir: boolean; pode_pedir_de_novo: boolean;
};

const objeto = (v: unknown): Record<string, unknown> | null => (v && typeof v === "object" && !Array.isArray(v) ? v as Record<string, unknown> : null);
const data = (v: unknown) => (typeof v === "string" && !Number.isNaN(Date.parse(v)) ? v : null);
const texto = (v: unknown) => (typeof v === "string" ? v : null);
const um = <T extends string>(lista: readonly T[], v: unknown): T | null => ((lista as readonly unknown[]).includes(v) ? v as T : null);

function lerUnidade(v: unknown): UnidadeDevolvida | null {
  const u = objeto(v);
  if (!u || !ehUuid(u.id) || typeof u.tipo !== "string" || !Number.isSafeInteger(u.quantidade) || (u.situacao !== "aguardando" && u.situacao !== "conferida")) return null;
  const final = texto(u.final_do_identificador);
  return {
    id: u.id, tipo: u.tipo, quantidade: u.quantidade as number, situacao: u.situacao, condicao: texto(u.condicao), conferida_em: data(u.conferida_em),
    produto: texto(u.produto), variacao: texto(u.variacao), final_do_identificador: final && /^\d{1,4}$/.test(final) ? final : null,
  };
}

function lerDevolucao(v: unknown): DevolucaoDoSite | null {
  const d = objeto(v);
  const situacao = um(SITUACOES_DA_DESISTENCIA, d?.situacao);
  const provedor = um(PROVEDORES_DO_SITE, d?.provedor);
  const pedido = objeto(d?.pedido);
  const pedida = data(d?.pedida_em);
  if (!d || !ehUuid(d.id) || !Number.isSafeInteger(d.numero) || !situacao || !provedor || !Number.isSafeInteger(d.valor_centavos) || !pedida
    || !pedido || typeof pedido.codigo !== "string" || !Array.isArray(d.unidades) || !Array.isArray(d.contratos)) return null;
  const unidades = d.unidades.map(lerUnidade);
  if (unidades.some((u) => u === null)) return null;
  const venda = objeto(d.venda);
  const estorno = objeto(d.estorno);
  return {
    id: d.id, numero: d.numero as number, situacao, provedor, valor_centavos: d.valor_centavos as number, pedida_em: pedida,
    retirado_em: data(d.retirado_em), prazo_ate: data(d.prazo_ate), recebida_em: data(d.recebida_em), aprovada_em: data(d.aprovada_em),
    reembolsada_em: data(d.reembolsada_em), recusada_em: data(d.recusada_em), motivo_recusa: um(MOTIVOS_DA_RECUSA, d.motivo_recusa),
    explicacao_recusa: texto(d.explicacao_recusa),
    pedido: { codigo: pedido.codigo, nome: texto(pedido.nome) ?? "", whatsapp_mascarado: texto(pedido.whatsapp_mascarado) ?? "", situacao: texto(pedido.situacao) ?? "" },
    venda: venda && Number.isSafeInteger(venda.numero) ? { numero: venda.numero as number, situacao: texto(venda.situacao) ?? "" } : null,
    unidades: unidades as UnidadeDevolvida[],
    estorno: { pagamento: texto(estorno?.pagamento), situacao: texto(estorno?.situacao), falha: texto(estorno?.falha), divergencia: texto(estorno?.divergencia) },
    contratos: d.contratos.flatMap((c) => {
      const x = objeto(c);
      return x && typeof x.tipo === "string" && typeof x.descricao === "string" ? [{ tipo: x.tipo, descricao: x.descricao }] : [];
    }),
    pode_decidir: d.pode_decidir === true, pode_pedir_de_novo: d.pode_pedir_de_novo === true,
  };
}

/**
 * A fila com rigor. Uma desistência que a tela não sabe ler não some em silêncio: a leitura inteira volta nula e a tela
 * mostra a falha (nada some, nem da tela).
 */
export function lerDevolucoesDoSite(v: unknown): DevolucaoDoSite[] | null {
  if (!Array.isArray(v)) return null;
  const lidas = v.map(lerDevolucao);
  return lidas.some((d) => d === null) ? null : lidas as DevolucaoDoSite[];
}

/** Viva: ainda espera a loja, o gerente ou o estorno. */
export const ehViva = (d: DevolucaoDoSite) => d.situacao === "pedida" || d.situacao === "recebida" || d.situacao === "reembolso_aprovado";
/** O gerente decide agora: retirada, com todas as unidades conferidas; antes da retirada, já na pedida. */
export const prontaParaAprovar = (d: DevolucaoDoSite) => (d.retirado_em ? d.situacao === "recebida" : d.situacao === "pedida");

const FILA_DA_ASAAS: Record<string, string> = {
  a_enviar: "Estorno na fila do servidor, para a Asaas.",
  enviando: "Enviando o estorno à Asaas.",
  enviado: "A Asaas aceitou o estorno: falta a consulta confirmar.",
  incerto: "Estorno sem resposta da Asaas: confira no painel da Asaas antes de pedir de novo (só o Dono).",
  recusado: "A Asaas não fez o estorno",
  feito: "Estorno feito pela Asaas.",
};
const FILA_DA_PICPAY: Record<string, string> = {
  pedido: "Estorno pedido à PicPay: o servidor envia em instantes.",
  enviando: "Enviando o estorno à PicPay.",
  incerto: "Estorno sem resposta da PicPay: confira no painel da PicPay antes de pedir de novo (só o Dono).",
  recusado: "A PicPay não fez o estorno",
};
/** Onde está o estorno, em uma frase (nula: ainda não pedido, antes da aprovação). */
export function textoDoEstorno(d: DevolucaoDoSite): string | null {
  if (d.estorno.pagamento === "estornado") return `Pagamento estornado pela ${d.provedor === "picpay" ? "PicPay" : "Asaas"}.`;
  const situacao = d.estorno.situacao;
  if (!situacao) return null;
  const frase = (d.provedor === "picpay" ? FILA_DA_PICPAY : FILA_DA_ASAAS)[situacao];
  if (!frase) return null;
  return situacao === "recusado" ? `${frase}${d.estorno.falha ? `: ${d.estorno.falha}` : ""}.` : frase;
}

export const ERROS_DA_DEVOLUCAO_DO_SITE = {
  nao_encontrada: "Devolução não encontrada nesta loja (talvez seja de outra loja ou já tenha mudado).",
  sem_permissao: "Você não tem permissão para isso: o gerente da loja decide a devolução, e só o Dono pede o estorno de novo.",
  identificador: "Confira o IMEI/ICCID: a unidade trazida precisa ser a que foi vendida. Se não for, o gerente recusa a devolução, com o motivo.",
  condicao: "Escolha a condição em que a unidade voltou: novo, seminovo ou avariado.",
  motivo: "Informe o motivo (de 3 a 200 letras): ele fica na auditoria, e o cliente vê o da recusa.",
  conferir_antes: "Confira todas as unidades antes de aprovar o reembolso.",
  sem_conferencia: "Esta devolução não espera mais conferência: ela mudou. Veja a situação na lista.",
  nao_retirado: "O pedido não foi retirado: não há unidade a recusar. O gerente aprova o reembolso, e o pedido se cancela.",
  recusada: "Esta devolução foi recusada: nada mais muda nela.",
  aprovada: "O reembolso desta devolução já foi aprovado: ela não se recusa mais.",
  nao_pago: "O pagamento pelo site deste pedido não está pago: confira a conciliação antes de aprovar.",
  pdv: "A venda deste pedido não está concluída, ou um item já foi devolvido no balcão: resolva pelo PDV.",
  estorno: "Este estorno não espera uma nova tentativa: só o incerto ou o recusado se pede de novo.",
  falha: "Não deu para concluir agora. Tente de novo em instantes.",
} as const;
export type ErroDaDevolucaoDoSite = keyof typeof ERROS_DA_DEVOLUCAO_DO_SITE;

/** A recusa do banco → a mensagem do catálogo (pela mensagem da função, só nas recusas de dado: 22023). */
export function erroDaDevolucaoDoSite(erro: { code?: string; message?: string } | null | undefined): ErroDaDevolucaoDoSite {
  if (erro?.code === "P0002") return "nao_encontrada";
  if (erro?.code === "42501") return "sem_permissao";
  if (erro?.code !== "22023") return "falha";
  const m = erro.message ?? "";
  if (/IMEI|ICCID/.test(m)) return "identificador";
  if (/condição/i.test(m)) return "condicao";
  if (/motivo/i.test(m)) return "motivo";
  if (/Confira todas as unidades/i.test(m)) return "conferir_antes";
  if (/não espera conferência/i.test(m)) return "sem_conferencia";
  if (/não foi retirado/i.test(m)) return "nao_retirado";
  if (/foi recusada/i.test(m)) return "recusada";
  if (/já foi aprovado/i.test(m)) return "aprovada";
  if (/não está pago/i.test(m)) return "nao_pago";
  if (/PDV/.test(m)) return "pdv";
  if (/nova tentativa|se pede de novo|PicPay|Asaas/i.test(m)) return "estorno";
  return "falha";
}
