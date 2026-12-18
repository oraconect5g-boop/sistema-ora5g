// T3a (ORA-INV-001) e T5d (ORA-INV-007): o livre no resto da rede, ao lado do livre da loja do turno, na busca do Vender e na
// lista do Estoque. Quem decide é o banco (public.disponibilidade_na_rede_em_lote, migration 20261218101630: a mesma regra de
// public.disponibilidade_na_rede, as lojas físicas e o depósito ativos da rede, sem o DEFEITOS; testes em
// packages/banco/src/rede-em-lote.test.ts). Aqui: o pedido em partes de até 40 variações, todas ao mesmo tempo (uma rodada
// só), a loja do turno fora da soma e a leitura estrita da resposta. Falha nunca vira zero: a tela segue sem a parte da rede.
import { ehUuid } from "../acesso/regras";
import type { obterSessao } from "../acesso/sessao";
import { contagem, ehObjeto, texto } from "../leitura-do-banco";

type Cliente = Awaited<ReturnType<typeof obterSessao>>["supabase"];

/** Uma loja (ou o depósito) da rede com o livre (quantidade − reservado) de uma variação. */
export type LojaDaRede = { unidadeId: string; unidade: string; disponivel: number };
/** O resto da rede de uma variação: as outras lojas, em ordem de nome, e quanto somam. */
export type RestoDaRede = { lojas: LojaDaRede[]; total: number };

/** No máximo 40 variações por chamada (o limite da função do banco). */
export const VARIANTES_POR_LEITURA_DA_REDE = 40;
/** A função ainda não existe (migration do T3a não aplicada) ou quem pede não pode: a tela segue sem a rede, sem registro. */
const SEM_REGISTRO = new Set(["PGRST202", "42883", "42501"]);

/** O resto da rede (sem a loja do turno) de cada variação pedida; null quando não deu para ler (a tela mostra sem a rede). */
export async function lerRestoDaRede(supabase: Cliente, variantes: readonly string[], lojaDoTurno: string): Promise<Map<string, RestoDaRede> | null> {
  const pedidas = [...new Set(variantes)].filter(ehUuid);
  if (pedidas.length === 0) return new Map();
  const partes: string[][] = [];
  for (let i = 0; i < pedidas.length; i += VARIANTES_POR_LEITURA_DA_REDE) partes.push(pedidas.slice(i, i + VARIANTES_POR_LEITURA_DA_REDE));
  const respostas = await Promise.all(partes.map(async (parte) => await supabase.rpc("disponibilidade_na_rede_em_lote", { p_variantes: parte })));
  // Uma busca individual continua atendida no banco anterior. Não multiplicar chamadas
  // na lista, nem repetir uma leitura que teve permissão negada.
  const primeira = respostas[0];
  const unica = pedidas[0];
  if (pedidas.length === 1 && unica && primeira?.error && ["PGRST202", "42883"].includes(primeira.error.code)) {
    const antiga = await supabase.rpc("disponibilidade_na_rede", { p_variante: unica });
    if (antiga.error || !Array.isArray(antiga.data) || !antiga.data.length) return null;
    if (antiga.data.some((l) => !ehObjeto(l))) return null;
    respostas[0] = { ...antiga, data: antiga.data.map((l) => ({ ...l, variante_id: unica })) };
  }
  const erro = respostas.find((r) => r.error)?.error;
  if (erro) {
    if (!SEM_REGISTRO.has(erro.code)) console.error("estoque: falha ao ler o livre na rede", { codigo: erro.code || null });
    return null;
  }
  const rede = new Map<string, RestoDaRede>(pedidas.map((v) => [v, { lojas: [], total: 0 }]));
  try {
    const vistas = new Set<string>();
    const locais = new Set<string>();
    for (const linha of respostas.flatMap((r) => (Array.isArray(r.data) ? r.data : [null])) as unknown[]) {
      if (!ehObjeto(linha) || !ehUuid(linha.variante_id) || !ehUuid(linha.unidade_id)) throw new Error("forma");
      const daVariante = rede.get(linha.variante_id);
      if (!daVariante) throw new Error("variação não pedida");
      const loja = { unidadeId: linha.unidade_id, unidade: texto(linha, "unidade"), disponivel: contagem(linha, "disponivel") };
      const chave = linha.variante_id + ":" + loja.unidadeId;
      if (vistas.has(chave)) throw new Error("saldo duplicado");
      vistas.add(chave);
      locais.add(loja.unidadeId);
      if (loja.unidadeId === lojaDoTurno) continue;
      daVariante.lojas.push(loja);
      daVariante.total += loja.disponivel;
    }
    // A RPC inclui até as lojas sem saldo. Uma resposta truncada não prova saldo zero.
    if (!locais.size || vistas.size !== locais.size * pedidas.length) throw new Error("rede incompleta");
  } catch {
    console.error("estoque: o livre na rede veio em forma inesperada");
    return null;
  }
  return rede;
}
