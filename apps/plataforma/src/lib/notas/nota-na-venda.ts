// NFE55-b (a NF-e modelo 55 no fluxo interno, pedido do proprietário de 27/11/2026): na própria tela da venda, o
// cadastro rápido do cliente (nome completo + WhatsApp) e, quando a nota no nome dele pede, o CPF/CNPJ e o endereço no
// MESMO cadastro, com o pedido da nota na mesma transação. DESLIGADO por padrão: só com
// ORA_NOTA_NA_VENDA=1 no ambiente do site; sem ele, a tela leva à ficha do cliente, como antes.
import { ehObjeto } from "../leitura-do-banco";

export const notaNaVendaLigada = (valor: string | undefined = process.env.ORA_NOTA_NA_VENDA) => valor === "1";

/** O que a nota no nome do cliente recusou (o código de ERROS_DAS_NOTAS), e o que a tela pede para completar. */
const FALTAS = ["cliente_sem_documento", "cliente_sem_endereco"] as const;
export type FaltaDaNota = (typeof FALTAS)[number];
export const ehFaltaDaNota = (v: unknown): v is FaltaDaNota => typeof v === "string" && (FALTAS as readonly string[]).includes(v);
export type FaltaParaANota = { documento: boolean; endereco: boolean };

/**
 * Sem o endereço, o documento já está no cadastro (o banco confere o documento antes do endereço). Sem o documento, o
 * endereço só é pedido se o cadastro não o tiver; sem saber (null), pede, e o banco confere de novo.
 */
export function faltaParaANota(falta: FaltaDaNota, enderecoInformado: boolean | null): FaltaParaANota {
  return falta === "cliente_sem_endereco" ? { documento: false, endereco: true } : { documento: true, endereco: enderecoInformado !== true };
}

/** Se a ficha diz que o endereço está guardado (a ficha não mostra o endereço, só se ele existe); null quando não diz. */
export function enderecoInformado(ficha: unknown): boolean | null {
  return ehObjeto(ficha) && typeof ficha.endereco_informado === "boolean" ? ficha.endereco_informado : null;
}
