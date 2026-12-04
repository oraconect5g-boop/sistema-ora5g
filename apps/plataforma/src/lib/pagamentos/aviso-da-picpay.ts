// O aviso da PicPay (webhook) da cobrança online (03/12/2026), lido com rigor e sem confiar nele: o site só repassa ao banco
// (public.picpay_aviso_receber) o token do cabeçalho e os campos mínimos. Pela documentação oficial lida em 03/12/2026
// (https://developers-business.picpay.com/pix/docs/webhook e /checkout/en/docs/webhook): a PicPay manda um POST a cada mudança
// da cobrança; o token que ela gera ao salvar a "URL de notificação" (Ajustes > Meu checkout) vem no cabeçalho Authorization,
// puro (o exemplo é um UUID, sem "Bearer"); o cabeçalho event-type diz TransactionUpdateMessage; o corpo traz "type"
// (PAYMENT no exemplo), "eventDate", "id" e "data" (com "merchantChargeId", a nossa cobrança, e "status"). A documentação
// não traz assinatura, reenvio nem a resposta esperada, e não diz se o "id" é do evento ou da cobrança: o banco guarda o
// aviso pela impressão do que chegou, e o aviso só faz o worker consultar a PicPay. Nada daqui vai para log.

/** O tamanho máximo do corpo (o aviso do Pix tem poucos kB). */
export const TAMANHO_MAXIMO_DO_AVISO_DA_PICPAY = 256 * 1024;

/** O token do cabeçalho Authorization: de 32 a 200 caracteres visíveis, sem espaço (o banco confere a impressão); senão, nulo. */
export function tokenDoAvisoDaPicPay(valor: string | null): string | null {
  return valor !== null && /^[!-~]{32,200}$/.test(valor) ? valor : null;
}

/** O que vai para o banco (public.picpay_aviso_receber), que confere tudo de novo. */
export type AvisoDaPicPayParaOBanco = { id: string | null; tipo: string | null; data: string | null; cobranca: string | null; situacao: string | null };

const objeto = (v: unknown): Record<string, unknown> | null => (v && typeof v === "object" && !Array.isArray(v) ? v as Record<string, unknown> : null);
const conforme = (v: unknown, forma: RegExp) => (typeof v === "string" && forma.test(v) ? v : null);

/**
 * O aviso da PicPay no formato do banco. O corpo que não é objeto é nulo (não é aviso). Cada campo que não tiver a forma
 * esperada vai nulo: o banco guarda o aviso sem cobrança e o conclui sozinho; a cobrança de verdade a conferência acha.
 */
export function avisoDaPicPay(corpo: unknown): AvisoDaPicPayParaOBanco | null {
  const c = objeto(corpo);
  if (!c) return null;
  const d = objeto(c.data);
  return {
    id: conforme(c.id, /^[!-~]{1,100}$/), tipo: conforme(c.type, /^[!-~]{1,60}$/), data: conforme(c.eventDate, /^[!-~]{1,60}$/),
    cobranca: conforme(d?.merchantChargeId, /^[A-Za-z0-9-]{1,80}$/), situacao: conforme(d?.status, /^[A-Za-z_]{1,40}$/),
  };
}
