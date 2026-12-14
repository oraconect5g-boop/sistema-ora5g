// O que o worker dos pagamentos pelo site precisa para ligar (lote PAY-014a; ADR-025). Os nomes são os de .env.example.
// Sem algum deles, o worker fica desligado, diz o que falta (só os nomes; valores nunca aparecem) e nada sai do banco.
// 14/12/2026: o ambiente da Asaas sai do começo da chave ($aact_prod_ ou $aact_hmlg_); chave sem um deles conta como falta.
import { ambienteDaChaveDaAsaas, ehEmailDosAvisosDaAsaas } from "@ora5g/dominio/integracoes";

/** Os nomes do que falta (ou está fora do formato), na ordem em que se resolve; vazio = pode ligar. */
export function oQueFaltaParaOsPagamentos(ler: (nome: string) => string): string[] {
  return [
    !ler("NEXT_PUBLIC_SUPABASE_URL").startsWith("https://") && "NEXT_PUBLIC_SUPABASE_URL",
    !ler("SUPABASE_SECRET_KEY") && "SUPABASE_SECRET_KEY",
    !/^https:\/\/[^\s/]+$/.test(ler("NEXT_PUBLIC_APP_URL").replace(/\/+$/, "")) && "NEXT_PUBLIC_APP_URL",
    !ambienteDaChaveDaAsaas(ler("ASAAS_API_KEY")) && "ASAAS_API_KEY",
    !ehEmailDosAvisosDaAsaas(ler("ASAAS_EMAIL_DOS_AVISOS")) && "ASAAS_EMAIL_DOS_AVISOS",
  ].filter((x): x is string => typeof x === "string");
}
