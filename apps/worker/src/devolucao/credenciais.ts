// A devolução pelo site (ORA-ONLINE-005; ADR-032): as credenciais do estorno pela Asaas, lidas num lugar só. O leitor
// `ler(nome)` é o do worker: o cofre da central (ADR-026) e, sem ele, o process.env. São as MESMAS chaves do pagamento pelo
// site (o estorno sai da conta que recebeu): nada novo a pedir ao Dono. Sem alguma (ou fora do formato), o estorno fica
// desligado e diz "aguardando chave", só com os NOMES do que falta: valores nunca aparecem, e nada chama a Asaas.
//
//   ASAAS_AMBIENTE  sandbox | producao (a chave de um não vale no outro)
//   ASAAS_API_KEY   a chave da API da conta, criada por um administrador da conta na web, na área "Integrações >
//                   Chaves de API" (não pelo aplicativo; a do sandbox não vale na produção): https://docs.asaas.com/docs/chaves-de-api,
//                   lida em 04/12/2026. Começa com $aact_prod_ na produção e $aact_hmlg_ no sandbox (o asaas.ts)
// O estorno da PicPay não passa por aqui: é a fila do worker da PicPay (executar-picpay.ts), com as chaves dela.
import { chaveDoAmbiente, ehAmbienteDaAsaas, type AmbienteDaAsaas } from "../pagamentos/asaas.ts";

export const VARIAVEIS_DA_DEVOLUCAO = ["ASAAS_AMBIENTE", "ASAAS_API_KEY"] as const;

export type CredenciaisDaDevolucao =
  | { estado: "aguardando chave"; faltam: string[] }
  | { estado: "pronta"; ambiente: AmbienteDaAsaas; chave: string };

/** Os nomes do que falta (ou está fora do formato), na ordem em que se resolve; vazio = pode ligar. */
export function oQueFaltaParaADevolucao(ler: (nome: string) => string): string[] {
  const v = (nome: string) => (ler(nome) ?? "").trim();
  const ambiente = v("ASAAS_AMBIENTE");
  return [
    !ehAmbienteDaAsaas(ambiente) && "ASAAS_AMBIENTE",
    !(ehAmbienteDaAsaas(ambiente) && chaveDoAmbiente(v("ASAAS_API_KEY"), ambiente)) && "ASAAS_API_KEY",
  ].filter((x): x is string => typeof x === "string");
}

/** As credenciais, ou "aguardando chave" com os nomes do que falta. */
export function lerCredenciaisDaDevolucao(ler: (nome: string) => string): CredenciaisDaDevolucao {
  const faltam = oQueFaltaParaADevolucao(ler);
  if (faltam.length > 0) return { estado: "aguardando chave", faltam };
  return { estado: "pronta", ambiente: (ler("ASAAS_AMBIENTE") ?? "").trim() as AmbienteDaAsaas, chave: (ler("ASAAS_API_KEY") ?? "").trim() };
}
