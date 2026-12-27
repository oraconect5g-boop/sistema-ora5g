// A abertura do Sinal (V6, Ora5G_Sinal_v06.zip, sinal.js "abertura" e sinal.css ".abertura"; porte de 27/12): a marca no
// escuro, o fio de progresso, e uma lente que abre do centro da tela. Só no /inicio, uma vez por aba; a tela de entrada
// apaga a marca (o próximo login vê de novo). Com "reduzir movimento", nada. Só enfeite: nunca segura o conteúdo nem o
// teclado (sem cliques, aria-hidden, e sai sozinha no tempo máximo).
export const CHAVE_DA_ABERTURA = "ora-sinal-abriu";

/** Os tempos da abertura, em ms (os do protótipo: marca ~650, saída 160, lente 1150; teto de 3200). */
export const TEMPOS_DA_ABERTURA = { marca: 650, saida: 160, lente: 1150, maximo: 3200 } as const;

export type FaseDaAbertura = "marca" | "saindo" | "lente";

/** Abre só sem "reduzir movimento" e se esta aba ainda não viu a abertura. */
export const deveAbrir = (a: { reduzido: boolean; jaAbriu: boolean }) => !a.reduzido && !a.jaAbriu;

/** O raio da lente: até passar dos cantos da tela (meia diagonal). */
export const raioDaLente = (largura: number, altura: number) => `${(Math.hypot(largura, altura) / 2).toFixed(1)}px`;
