// O leitor ler(nome) dos executáveis do worker (INTEG-CENTRAL, 03/12/2026; ADR-026): o cofre da central (o que o Dono
// colou, lido com a chave secreta do ambiente) e, sem ele, o ambiente. Sem o endereço, a chave secreta ou a organização no
// ambiente, só o ambiente: o executável diz o que falta, como antes.
//
// Os workers em uso (a Ora Connect, a cada minuto, e os pagamentos) não param por causa do cofre (pedido da sessão
// principal, 03/12 21:05): se ele não abrir (banco fora, demora, resposta fora da forma), o aviso vai ao log, sem segredo,
// e o worker segue com as chaves do ambiente, como antes da central.
import type { Leitor } from "@ora5g/dominio/integracoes";

import { mensagemSegura } from "../identidade.ts";
import { bancoDoCofre, clienteAdministrativo } from "../supabase.ts";
import { abrirCofre, type BancoDoCofre, type Cofre } from "./cofre.ts";

/** O banco do cofre com a chave secreta do ambiente; nulo sem o endereço (https) ou sem a chave. */
export function bancoDoCofreNoAmbiente(ambiente: Leitor): BancoDoCofre | null {
  const url = ambiente("NEXT_PUBLIC_SUPABASE_URL");
  const chave = ambiente("SUPABASE_SECRET_KEY");
  return url.startsWith("https://") && chave !== "" ? bancoDoCofre(clienteAdministrativo(url, chave)) : null;
}

/** Abre o cofre para os nomes da integração; a organização é a do worker (ORA_ORGANIZACAO_ID). Erro do banco: lança. */
export const leitorDoWorker = (ambiente: Leitor, nomes: readonly string[]): Promise<Cofre> =>
  abrirCofre(bancoDoCofreNoAmbiente(ambiente), ambiente("ORA_ORGANIZACAO_ID"), nomes, ambiente);

/**
 * O leitor dos workers em uso: o do cofre ou, se o cofre não abrir, o do ambiente, como antes, com uma linha de aviso
 * (só o código e a mensagem segura do erro: nenhum valor). Nunca lança.
 */
export async function leitorOuAmbiente(
  ambiente: Leitor,
  nomes: readonly string[],
  avisar: (linha: string) => void,
  abrir: (ambiente: Leitor, nomes: readonly string[]) => Promise<Cofre> = leitorDoWorker,
): Promise<Leitor> {
  try {
    return (await abrir(ambiente, nomes)).ler;
  } catch (erro) {
    // Sem código (a falha de rede do cliente do Supabase), a mensagem segura começa com ": ": fica só a mensagem.
    avisar(`aviso: o cofre das integrações não abriu (${mensagemSegura(erro).replace(/^: /, "")}); seguindo com as chaves do ambiente`);
    return ambiente;
  }
}

/** Consulta a configuração dos canais. Gravar uma chave na Central não libera sua fila. */
export async function configurarFilasDaCentral(
  ambiente: Leitor,
  canais: Readonly<Record<string, readonly string[]>>,
  argumentos: readonly string[],
  abrir: typeof leitorDoWorker = leitorDoWorker,
) {
  let cofre: Cofre;
  try {
    cofre = await abrir(ambiente, [...new Set(Object.values(canais).flat())]);
  } catch {
    console.error("Cofre das integrações indisponível. A fila não foi processada.");
    return null;
  }
  const canaisSolicitados = argumentos.filter(valor => valor.startsWith("--processar="));
  return {
    ler: cofre.ler,
    podeProcessar(canal: string) {
      const nomes = canais[canal];
      if (!Object.hasOwn(canais, canal) || !nomes || argumentos.includes("--conferir")) return false;
      if (canaisSolicitados.length > 0) return canaisSolicitados.includes(`--processar=${canal}`);
      if (nomes.some(nome => cofre.doCofre.has(nome))) {
        console.warn(`FILA_PAUSADA_CENTRAL canal=${canal} motivo=processamento_sem_liberacao`);
        return false;
      }
      return true;
    },
  };
}
