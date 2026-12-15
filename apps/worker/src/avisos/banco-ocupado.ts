// ORA-QUAL-006 (15/12): o banco que cancela a consulta pelo tempo-limite (57014, "statement timeout") estava ocupado naquele
// instante; a leitura de 15/12 não achou consulta lenta nem índice faltando no relato dos erros do site nem na fila dos
// avisos. O worker dos avisos tenta de novo uma vez, depois de 2,5 s. A consulta cancelada volta atrás inteira no banco,
// então a nova tentativa não repete nada. Outro erro sobe na hora, sem nova tentativa.
export type Esperar = (ms: number) => Promise<void>;

export const ESPERA_DO_BANCO_OCUPADO_MS = 2_500;

const esperarDeVerdade: Esperar = (ms) => new Promise<void>((pronto) => { setTimeout(pronto, ms); });

/** O erro do banco é o tempo-limite da consulta (57014)? */
export const bancoOcupado = (erro: unknown): boolean => typeof erro === "object" && erro !== null && (erro as { code?: unknown }).code === "57014";

/** Faz; se o banco estava ocupado (57014), espera e faz de novo, uma vez só. Se cair de novo, o erro sobe como veio. */
export async function comNovaTentativaSeOcupado<T>(fazer: () => Promise<T>, esperar: Esperar = esperarDeVerdade): Promise<T> {
  try {
    return await fazer();
  } catch (erro) {
    if (!bancoOcupado(erro)) throw erro;
    await esperar(ESPERA_DO_BANCO_OCUPADO_MS);
    return fazer();
  }
}
