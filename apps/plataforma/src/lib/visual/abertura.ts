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

/** O que a abertura usa do navegador; nos testes, um relógio e um armazenamento falsos. */
export type AmbienteDaAbertura = {
  reduzido: () => boolean;
  armazenamento: () => { getItem: (chave: string) => string | null; setItem: (chave: string, valor: string) => void };
  depois: (ms: number, f: () => void) => number;
  cancelar: (relogio: number) => void;
  tela: () => { largura: number; altura: number };
};

/**
 * Programa as fases e devolve a limpeza. A aba só fica marcada como "já viu" quando a camada aparece de fato (no primeiro
 * temporizador), não ao montar: no StrictMode a primeira montagem é desfeita antes dele, e a segunda ainda abre. Falha
 * fechada na preparação: sem armazenamento ou sem matchMedia, nada abre; se só a gravação falhar, a camada já apareceu e
 * pode repetir nesta aba.
 */
export function programarAbertura(ambiente: AmbienteDaAbertura, mudar: (fase: FaseDaAbertura | null, raio?: string) => void): () => void {
  let reduzido: boolean;
  let jaAbriu: boolean;
  let armazenamento: ReturnType<AmbienteDaAbertura["armazenamento"]>;
  try {
    reduzido = ambiente.reduzido();
    armazenamento = ambiente.armazenamento();
    jaAbriu = armazenamento.getItem(CHAVE_DA_ABERTURA) === "1";
  } catch {
    return () => undefined;
  }
  if (!deveAbrir({ reduzido, jaAbriu })) return () => undefined;
  const { marca, saida, lente, maximo } = TEMPOS_DA_ABERTURA;
  const relogios: number[] = [];
  const depois = (ms: number, f: () => void) => relogios.push(ambiente.depois(ms, f));
  depois(0, () => {
    const { largura, altura } = ambiente.tela();
    mudar("marca", raioDaLente(largura, altura));
    try {
      armazenamento.setItem(CHAVE_DA_ABERTURA, "1");
    } catch {
      // a camada já apareceu; sem gravar, pode repetir nesta aba
    }
  });
  depois(marca, () => mudar("saindo"));
  depois(marca + saida, () => mudar("lente"));
  depois(Math.min(maximo, marca + saida + lente + 100), () => mudar(null));
  return () => relogios.forEach((r) => ambiente.cancelar(r));
}
