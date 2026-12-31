// A desistência do pedido pago pelo site: o direito de arrependimento (ORA-ONLINE-005; ADR-032). A Lei 8.078/1990 (o
// Código de Defesa do Consumidor), art. 49, e o Decreto 7.962/2013, art. 5º, lidos na fonte oficial em 04/12/2026 (as
// URLs estão no ADR-032 e na migration 20261204075007_devolucao_do_site). O banco decide tudo: quem pode, o prazo e a
// trava de dois cliques e duas abas. Aqui ficam a leitura rigorosa do que ele devolve e as frases da tela. O pedido
// reservado no site e pago no balcão fica fora: a troca dele segue a política da loja (D-026).
import { brl } from "../formato";
import { PROVEDORES_DO_SITE, type ProvedorDoSite } from "./carrinho";

export const SITUACOES_DA_DESISTENCIA = ["pedida", "recebida", "reembolso_aprovado", "reembolsada", "recusada"] as const;
export type SituacaoDaDesistencia = (typeof SITUACOES_DA_DESISTENCIA)[number];
/** Por que não dá para desistir (fora_do_prazo ainda deixa registrar: a desistência fica recusada, com o motivo). */
export const MOTIVOS_SEM_DESISTENCIA = ["nao_pago_pelo_site", "ja_estornado", "venda_cancelada", "devolvido_no_balcao", "fora_do_prazo"] as const;
export type MotivoSemDesistencia = (typeof MOTIVOS_SEM_DESISTENCIA)[number];
export const MOTIVOS_DA_RECUSA = ["fora_do_prazo", "unidade_divergente"] as const;
export type MotivoDaRecusa = (typeof MOTIVOS_DA_RECUSA)[number];

export const NOME_DO_PROVEDOR: Record<ProvedorDoSite, string> = { asaas: "Asaas", picpay: "PicPay" };
export const ROTULOS_DA_DESISTENCIA: Record<SituacaoDaDesistencia, string> = {
  pedida: "Pedida", recebida: "Recebida na loja", reembolso_aprovado: "Reembolso aprovado", reembolsada: "Reembolsada", recusada: "Recusada",
};

/** A desistência como o visitante a vê: o número é o protocolo; sem quem da equipe fez cada passo. */
export type Desistencia = {
  numero: number; situacao: SituacaoDaDesistencia; pedida_em: string; recebida_em: string | null; aprovada_em: string | null;
  reembolsada_em: string | null; recusada_em: string | null; motivo_recusa: MotivoDaRecusa | null; explicacao_recusa: string | null;
  valor_centavos: number; provedor: ProvedorDoSite;
  /** Pedida depois da retirada (há unidade a levar à loja); falso: antes da retirada. */
  retirado: boolean;
};
/** O que public.loja_arrependimento_consultar e public.loja_arrependimento_pedir devolvem ao visitante. */
export type Arrependimento = {
  codigo: string; pago_pelo_site: boolean; provedor: ProvedorDoSite | null; valor_centavos: number | null;
  retirado_em: string | null; prazo_ate: string | null;
  /** O último dia para desistir (AAAA-MM-DD, São Paulo), até 23:59; nulo antes da retirada. */
  ultimo_dia: string | null;
  motivo: MotivoSemDesistencia | null;
  loja: { nome: string; endereco: string | null; cidade: string | null } | null;
  /** A desistência viva ou, sem ela, a última recusada. */
  devolucao: Desistencia | null;
  /** A desistência já existia: o segundo clique ou a outra aba devolve a mesma. */
  repetida: boolean;
};

const objeto = (v: unknown): Record<string, unknown> | null => (v && typeof v === "object" && !Array.isArray(v) ? v as Record<string, unknown> : null);
const data = (v: unknown) => (typeof v === "string" && !Number.isNaN(Date.parse(v)) ? v : null);
const texto = (v: unknown) => (typeof v === "string" ? v : null);
const um = <T extends string>(lista: readonly T[], v: unknown): T | null => ((lista as readonly unknown[]).includes(v) ? v as T : null);
const centavos = (v: unknown) => (Number.isSafeInteger(v) && (v as number) > 0 ? v as number : null);

function lerDesistencia(v: unknown): Desistencia | null | undefined {
  if (v === null || v === undefined) return null;
  const d = objeto(v);
  const situacao = um(SITUACOES_DA_DESISTENCIA, d?.situacao);
  const provedor = um(PROVEDORES_DO_SITE, d?.provedor);
  const valor = centavos(d?.valor_centavos);
  const pedida = data(d?.pedida_em);
  if (!d || !Number.isSafeInteger(d.numero) || (d.numero as number) <= 0 || !situacao || !provedor || valor === null || !pedida
    || typeof d.retirado !== "boolean" || (d.motivo_recusa !== null && d.motivo_recusa !== undefined && !um(MOTIVOS_DA_RECUSA, d.motivo_recusa))) return undefined;
  return {
    numero: d.numero as number, situacao, pedida_em: pedida, recebida_em: data(d.recebida_em), aprovada_em: data(d.aprovada_em),
    reembolsada_em: data(d.reembolsada_em), recusada_em: data(d.recusada_em), motivo_recusa: um(MOTIVOS_DA_RECUSA, d.motivo_recusa),
    explicacao_recusa: texto(d.explicacao_recusa), valor_centavos: valor, provedor, retirado: d.retirado,
  };
}

/** A resposta do banco com rigor: forma estranha (um motivo ou uma situação que a tela não conhece) é nula. */
export function lerArrependimento(v: unknown): Arrependimento | null {
  const a = objeto(v);
  if (!a || typeof a.codigo !== "string" || !/^[A-HJ-NP-Z2-9]{6}$/.test(a.codigo) || typeof a.pago_pelo_site !== "boolean") return null;
  if (a.motivo !== null && a.motivo !== undefined && !um(MOTIVOS_SEM_DESISTENCIA, a.motivo)) return null;
  const devolucao = lerDesistencia(a.devolucao);
  if (devolucao === undefined) return null;
  const loja = objeto(a.loja);
  const ultimo = typeof a.ultimo_dia === "string" && /^\d{4}-\d{2}-\d{2}$/.test(a.ultimo_dia) ? a.ultimo_dia : null;
  return {
    codigo: a.codigo, pago_pelo_site: a.pago_pelo_site, provedor: um(PROVEDORES_DO_SITE, a.provedor), valor_centavos: centavos(a.valor_centavos),
    retirado_em: data(a.retirado_em), prazo_ate: data(a.prazo_ate), ultimo_dia: ultimo, motivo: um(MOTIVOS_SEM_DESISTENCIA, a.motivo),
    loja: loja && typeof loja.nome === "string" ? { nome: loja.nome, endereco: texto(loja.endereco), cidade: texto(loja.cidade) } : null,
    devolucao, repetida: a.repetida === true,
  };
}

/** "2026-12-08" → "08/12/2026". */
export const diaLegivel = (dia: string) => `${dia.slice(8, 10)}/${dia.slice(5, 7)}/${dia.slice(0, 4)}`;

/**
 * Dá para pedir a desistência agora: pago pelo site, sem desistência viva e sem motivo que impeça. Depois do prazo ainda dá
 * para registrar (fica recusada, com o motivo), uma vez só por pedido.
 */
export function podeDesistir(a: Arrependimento): boolean {
  if (!a.pago_pelo_site || (a.motivo !== null && a.motivo !== "fora_do_prazo")) return false;
  const d = a.devolucao;
  if (d && d.situacao !== "recusada") return false;
  return !(a.motivo === "fora_do_prazo" && d?.motivo_recusa === "fora_do_prazo");
}

/** O prazo, antes do botão: até quando vale ou, passado o prazo, o que acontece se pedir mesmo assim. */
export function textoDoPrazo(a: Arrependimento): string {
  if (a.motivo === "fora_do_prazo") {
    return `O prazo de 7 dias para desistir pelo site terminou${a.ultimo_dia ? `: valia até 23:59 de ${diaLegivel(a.ultimo_dia)}` : ""}. Se pedir mesmo assim, o pedido fica registrado e recusado por estar fora do prazo; para trocar, fale com a loja.`;
  }
  const lei = "sem dar motivo (direito de arrependimento: art. 49 do Código de Defesa do Consumidor)";
  if (a.retirado_em && a.ultimo_dia) return `Você pode desistir da compra até 23:59 de ${diaLegivel(a.ultimo_dia)}, ${lei}: são 7 dias corridos depois da retirada.`;
  return `Você pode desistir da compra ${lei}. O pedido ainda não foi retirado; depois da retirada, o prazo é de 7 dias corridos.`;
}

/** Por que não há o botão (fora o prazo, que ainda deixa registrar). O pedido pago na loja segue a política da loja (D-026). */
export const TEXTOS_SEM_DESISTENCIA: Record<Exclude<MotivoSemDesistencia, "fora_do_prazo">, string> = {
  nao_pago_pelo_site: "Este pedido não foi pago pelo site: a troca e a devolução seguem a política da loja. Fale com a loja.",
  ja_estornado: "O pagamento deste pedido pelo site já foi devolvido (estornado).",
  venda_cancelada: "A venda deste pedido foi cancelada na loja. Se ainda houver algo a acertar, fale com a loja.",
  devolvido_no_balcao: "Um item deste pedido já foi devolvido na loja. Para o resto, fale com a loja.",
};

/** O que acontece agora com a desistência, para o cliente. */
export function proximoPasso(d: Desistencia, loja: string | null): string {
  const meio = `pelo mesmo meio do pagamento (${NOME_DO_PROVEDOR[d.provedor]})`;
  switch (d.situacao) {
    case "pedida":
      return d.retirado
        ? `Leve o produto à loja${loja ? ` ${loja}` : ""}: a equipe confere a unidade (o IMEI) e o gerente aprova o reembolso de ${brl(d.valor_centavos)}.`
        : "A desistência foi solicitada antes da retirada. Sua desistência está em análise pela loja. Aguarde a orientação antes de retirar. O cancelamento e o reembolso ainda não foram confirmados.";
    case "recebida":
      return `A loja recebeu e conferiu o produto: falta o gerente aprovar o reembolso de ${brl(d.valor_centavos)}.`;
    case "reembolso_aprovado":
      return `Reembolso aprovado: ${brl(d.valor_centavos)} voltam ${meio}. O estorno está a caminho.`;
    case "reembolsada":
      return `Reembolso feito: ${brl(d.valor_centavos)} devolvidos ${meio}.`;
    case "recusada":
      return d.motivo_recusa === "fora_do_prazo"
        ? `Recusada por estar fora do prazo${d.explicacao_recusa ? `: ${d.explicacao_recusa}` : ""}. Para trocar, fale com a loja.`
        : `Recusada pela loja${d.explicacao_recusa ? `: ${d.explicacao_recusa}` : ""}. Se foi um engano, fale com a loja ou peça de novo dentro do prazo.`;
  }
}
