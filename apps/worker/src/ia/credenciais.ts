// A credencial da IA pela API da Claude num lugar só (04/12/2026; ADR-031): recebe o leitor ler(nome), que no worker é o
// cofre da central e, sem ele, o ambiente (ADR-026). Sem a chave: "aguardando chave", e nada é chamado. O site nunca lê
// esta variável nem recebe a chave (ADR-002 §2.5): ele pede pelo banco, e só o worker fala com a Anthropic.
import type { Leitor } from "@ora5g/dominio/integracoes";

/** A chave da API, criada pelo Dono no Claude Console (platform.claude.com, API keys). */
export const VARIAVEIS_DA_IA = ["ANTHROPIC_API_KEY"] as const;

/**
 * A chave como o Console entrega: só caracteres visíveis, sem espaço nem aspas, de 20 a 400. O resto do formato é da
 * Anthropic: quem diz se a chave vale é a própria API (401), e o worker para e avisa no log.
 */
export const chaveNoFormato = (valor: string) => /^[\x21-\x7e]{20,400}$/.test(valor) && !/["'`\\]/.test(valor);

export type CredenciaisDaIa =
  | { estado: "pronta"; chave: string }
  | { estado: "aguardando_chave"; faltam: string[] }
  | { estado: "fora_do_formato"; nomes: string[] };

export function credenciaisDaIa(ler: Leitor): CredenciaisDaIa {
  const chave = ler("ANTHROPIC_API_KEY").trim();
  if (chave === "") return { estado: "aguardando_chave", faltam: ["ANTHROPIC_API_KEY"] };
  if (!chaveNoFormato(chave)) return { estado: "fora_do_formato", nomes: ["ANTHROPIC_API_KEY"] };
  return { estado: "pronta", chave };
}
