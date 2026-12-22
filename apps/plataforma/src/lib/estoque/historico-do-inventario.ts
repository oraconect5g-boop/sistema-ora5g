import { LINHAS_POR_PEDIDO, type Resposta } from "../leitura-completa";

export type ContagemDoInventario = {
  numero: number; variante_id: string; contado_por: string;
  desconhecidos: string[] | null; fora_da_loja: string[] | null; outra_variacao: string[] | null;
};

/** A trilha é de inclusão. A consulta vem em ordem crescente de número e id. */
export async function lerHistoricoDoInventario(
  pedir: (de: number, ate: number) => PromiseLike<Resposta<ContagemDoInventario>>,
  usuario: string,
) {
  const porVariante = new Map<string, { vezes: number; ultima: ContagemDoInventario }>();
  let contou = false;
  let de = 0;
  for (;;) {
    const { data, error } = await pedir(de, de + LINHAS_POR_PEDIDO - 1);
    if (error?.code === "PGRST103") break;
    if (error || !data || data.length > LINHAS_POR_PEDIDO) return null;
    if (data.length === 0) break;
    for (const contagem of data) {
      const anterior = porVariante.get(contagem.variante_id);
      porVariante.set(contagem.variante_id, { vezes: (anterior?.vezes ?? 0) + 1, ultima: contagem });
      if (contagem.contado_por === usuario) contou = true;
    }
    de += data.length;
  }
  return { porVariante, contou };
}
