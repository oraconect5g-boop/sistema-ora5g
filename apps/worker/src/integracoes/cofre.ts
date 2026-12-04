// O cofre das integrações no worker (INTEG-CENTRAL, 03/12/2026; ADR-026): o leitor ler(nome) que cada integração recebe.
// Devolve o valor que o Dono colou na central (no Supabase Vault, lido pela chave secreta, que só o worker tem; ADR-002
// §2.5) e, sem ele, o do ambiente do worker (o .env.local de antes). Sem a organização (ORA_ORGANIZACAO_ID) ou com o banco
// ainda sem a migration da central, o leitor é só o ambiente, como antes. Outro erro do banco para a rodada: com o cofre
// fora do ar, a chave trocada pelo Dono não pode ser trocada em silêncio pela antiga do ambiente.
// Valores nunca vão para o log: só os nomes e as contagens.
import { ehNomeDaCentral, type Leitor } from "@ora5g/dominio/integracoes";

/** O que o cofre usa do banco (supabase.ts: bancoDoCofre), com a chave secreta. */
export interface BancoDoCofre {
  /** public.integracoes_cofre_ler: os valores dos nomes pedidos; nulo quando o banco ainda não tem a função (PGRST202). */
  ler(organizacao: string, nomes: readonly string[]): Promise<unknown>;
  /** public.integracoes_relatar: o que o worker conferiu (só nomes e códigos). */
  relatar(organizacao: string, relato: { integracoes: readonly unknown[] }): Promise<void>;
}

export type SituacaoDoCofre = "lido" | "sem_migration" | "sem_organizacao";
export type Cofre = { ler: Leitor; situacao: SituacaoDoCofre; doCofre: ReadonlySet<string> };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** O leitor: o valor do cofre (sem espaços nas pontas) e, sem ele, o do ambiente. */
export function leitorComCofre(cofre: Readonly<Record<string, string>>, ambiente: Leitor): Leitor {
  return (nome) => {
    const doCofre = Object.hasOwn(cofre, nome) ? (cofre[nome] ?? "").trim() : "";
    return doCofre !== "" ? doCofre : ambiente(nome);
  };
}

/**
 * Abre o cofre para os nomes pedidos (só os da central: a infraestrutura nunca vem do cofre). Uma ida ao banco por rodada.
 * Lança Error só com o código do erro do banco (o executável escreve a mensagem segura e para).
 */
export async function abrirCofre(banco: BancoDoCofre | null, organizacao: string, nomes: readonly string[], ambiente: Leitor): Promise<Cofre> {
  if (banco === null || !UUID.test(organizacao)) return { ler: ambiente, situacao: "sem_organizacao", doCofre: new Set() };
  const pedidos = [...new Set(nomes.filter((n) => ehNomeDaCentral(n)))];
  if (pedidos.length === 0) return { ler: ambiente, situacao: "lido", doCofre: new Set() };
  const resposta = await banco.ler(organizacao, pedidos);
  if (resposta === null) return { ler: ambiente, situacao: "sem_migration", doCofre: new Set() };
  if (typeof resposta !== "object" || Array.isArray(resposta)) throw new Error("o cofre das integrações respondeu fora da forma");
  const valores: Record<string, string> = {};
  for (const [nome, valor] of Object.entries(resposta as Record<string, unknown>)) {
    if (typeof valor !== "string") throw new Error("o cofre das integrações respondeu fora da forma");
    if (pedidos.includes(nome) && valor.trim() !== "") valores[nome] = valor;
  }
  return { ler: leitorComCofre(valores, ambiente), situacao: "lido", doCofre: new Set(Object.keys(valores)) };
}
