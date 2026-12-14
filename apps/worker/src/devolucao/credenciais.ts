// A devolução pelo site (ORA-ONLINE-005; ADR-032): as credenciais do estorno pela Asaas, lidas num lugar só. O leitor
// `ler(nome)` é o do worker: o cofre da central (ADR-026) e, sem ele, o process.env. É a MESMA chave do pagamento pelo
// site (o estorno sai da conta que recebeu): nada novo a pedir ao Dono. Sem ela (ou fora do formato), o estorno fica
// desligado e diz "aguardando chave", só com o NOME do que falta: valores nunca aparecem, e nada chama a Asaas.
//
//   ASAAS_API_KEY   a chave da API da conta, criada por um administrador da conta na web, na área "Integrações >
//                   Chaves de API" (não pelo aplicativo; a do sandbox não vale na produção): https://docs.asaas.com/docs/chaves-de-api,
//                   lida em 04/12/2026. Começa com $aact_prod_ na produção e $aact_hmlg_ no sandbox: o ambiente sai daí
//                   (14/12/2026; ambienteDaChaveDaAsaas, em @ora5g/dominio/integracoes). Outro começo: aguardando chave.
// O estorno da PicPay não passa por aqui: é a fila do worker da PicPay (executar-picpay.ts), com as chaves dela.
import { ambienteDaChaveDaAsaas } from "@ora5g/dominio/integracoes";

import type { AmbienteDaAsaas } from "../pagamentos/asaas.ts";

export const VARIAVEIS_DA_DEVOLUCAO = ["ASAAS_API_KEY"] as const;

export type CredenciaisDaDevolucao =
  | { estado: "aguardando chave"; faltam: string[] }
  | { estado: "pronta"; ambiente: AmbienteDaAsaas; chave: string };

const chaveDe = (ler: (nome: string) => string) => (ler("ASAAS_API_KEY") ?? "").trim();

/** Os nomes do que falta (ou está fora do formato); vazio = pode ligar. */
export function oQueFaltaParaADevolucao(ler: (nome: string) => string): string[] {
  return ambienteDaChaveDaAsaas(chaveDe(ler)) ? [] : ["ASAAS_API_KEY"];
}

/** As credenciais, ou "aguardando chave" com os nomes do que falta. */
export function lerCredenciaisDaDevolucao(ler: (nome: string) => string): CredenciaisDaDevolucao {
  const chave = chaveDe(ler);
  const ambiente = ambienteDaChaveDaAsaas(chave);
  return ambiente ? { estado: "pronta", ambiente, chave } : { estado: "aguardando chave", faltam: ["ASAAS_API_KEY"] };
}
