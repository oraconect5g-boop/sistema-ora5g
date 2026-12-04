// A conferência da central de integrações (INTEG-CENTRAL, 03/12/2026; ADR-026): o worker abre o cofre, confere cada
// integração com o leitor ler(nome) (o cofre e, sem ele, o ambiente do worker) e relata ao banco só os nomes com valor, se
// ela liga e o código do erro. A tela do Dono mostra o relato. Nenhum provedor é chamado e nenhum valor sai daqui.
import { conferirIntegracao, nomesDaCentral, type Leitor, type RelatoDaIntegracao } from "@ora5g/dominio/integracoes";

import { abrirCofre, type BancoDoCofre, type SituacaoDoCofre } from "./cofre.ts";
import { integracoesDoWorker, type IntegracaoDoWorker } from "./registro.ts";

export type ResultadoDaConferencia =
  | { situacao: "relatado"; ligadas: number; comErro: number; aguardando: number; doCofre: number }
  | { situacao: Exclude<SituacaoDoCofre, "lido"> };

/** O relato de cada integração com o leitor dado. */
export const relatoDasIntegracoes = (ler: Leitor, integracoes: readonly IntegracaoDoWorker[] = integracoesDoWorker()): RelatoDaIntegracao[] =>
  integracoes.map(({ item, estaLigada }) => conferirIntegracao(item, ler, estaLigada));

/** Abre o cofre, confere e relata. Sem a organização ou sem a migration, nada é relatado (não há onde). */
export async function conferirAsIntegracoes(
  banco: BancoDoCofre, organizacao: string, ambiente: Leitor, integracoes: readonly IntegracaoDoWorker[] = integracoesDoWorker(),
): Promise<ResultadoDaConferencia> {
  const cofre = await abrirCofre(banco, organizacao, nomesDaCentral(integracoes.map((i) => i.item)), ambiente);
  if (cofre.situacao !== "lido") return { situacao: cofre.situacao };
  const relato = relatoDasIntegracoes(cofre.ler, integracoes);
  await banco.relatar(organizacao, { integracoes: relato });
  return {
    situacao: "relatado",
    ligadas: relato.filter((r) => r.ligada).length,
    comErro: relato.filter((r) => r.erro !== null).length,
    aguardando: relato.filter((r) => !r.ligada && r.erro === null).length,
    doCofre: cofre.doCofre.size,
  };
}

/** A linha do log: só contagens. */
export function linhaDaConferencia(r: ResultadoDaConferencia): string {
  if (r.situacao !== "relatado") {
    return r.situacao === "sem_migration"
      ? "conferência das integrações: o banco ainda não tem a central (a migration não foi aplicada); nada relatado"
      : "conferência das integrações: sem a organização (ORA_ORGANIZACAO_ID); nada relatado";
  }
  return `integrações conferidas: ${r.ligadas} ligadas, ${r.comErro} com erro, ${r.aguardando} aguardando chave; ${r.doCofre} chaves vieram do cofre`;
}
