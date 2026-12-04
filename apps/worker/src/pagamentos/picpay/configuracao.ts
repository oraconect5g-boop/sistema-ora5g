// A PicPay, cobrança online (03/12/2026): as credenciais, lidas num lugar só. O leitor `ler(nome)` é hoje o process.env do
// worker; depois da junção, será o cofre da central. Sem alguma variável (ou fora do formato), a integração fica desligada
// e diz "aguardando chave", só com os NOMES do que falta: valores nunca aparecem, e nada chama a PicPay.
//
//   PICPAY_AMBIENTE        sandbox | producao (as credenciais de um não valem no outro; sem padrão, para não misturar)
//   PICPAY_CLIENT_ID       o client_id da credencial (Painel PicPay Empresas: Integrações > "Checkout integration" >
//                          Gerar Token; no sandbox, o cartão "Teste Checkout API")
//   PICPAY_CLIENT_SECRET   o client_secret da mesma credencial (aparece uma vez só, na hora de gerar)
//   PICPAY_WEBHOOK_SECRET  o token que a PicPay gera ao salvar a "URL de notificação" (Ajustes > Meu checkout) e manda no
//                          cabeçalho Authorization de cada aviso (aparece uma vez só)
//
// Formatos (a especificação oficial, en-transactions-external.yaml 1.5.0, lida em 03/12/2026): client_id `^[\w-]+$`,
// client_secret `^\w+$`. O token do aviso: o exemplo da documentação é um UUID; aqui, de 32 a 200 caracteres visíveis
// sem espaço (o mesmo limite que o banco confere em privado.segredo_confere).
export const AMBIENTES_DA_PICPAY = ["sandbox", "producao"] as const;
export type AmbienteDaPicPay = (typeof AMBIENTES_DA_PICPAY)[number];
export const ehAmbienteDaPicPay = (v: string): v is AmbienteDaPicPay => (AMBIENTES_DA_PICPAY as readonly string[]).includes(v);

export const VARIAVEIS_DA_PICPAY = ["PICPAY_AMBIENTE", "PICPAY_CLIENT_ID", "PICPAY_CLIENT_SECRET", "PICPAY_WEBHOOK_SECRET"] as const;

const CLIENT_ID = /^[\w-]{8,100}$/;
const CLIENT_SECRET = /^\w{16,200}$/;
const TOKEN_DO_AVISO = /^[!-~]{32,200}$/;

export type ConfiguracaoDaPicPay = { ambiente: AmbienteDaPicPay; clientId: string; clientSecret: string; tokenDoAviso: string };
export type LeituraDaConfiguracao =
  | { estado: "aguardando chave"; faltam: string[] }
  | { estado: "pronta"; configuracao: ConfiguracaoDaPicPay };

/** Os nomes do que falta (ou está fora do formato), na ordem em que se resolve; vazio = pode ligar. */
export function oQueFaltaParaAPicPay(ler: (nome: string) => string): string[] {
  const v = (nome: string) => (ler(nome) ?? "").trim();
  return [
    !ehAmbienteDaPicPay(v("PICPAY_AMBIENTE")) && "PICPAY_AMBIENTE",
    !CLIENT_ID.test(v("PICPAY_CLIENT_ID")) && "PICPAY_CLIENT_ID",
    !CLIENT_SECRET.test(v("PICPAY_CLIENT_SECRET")) && "PICPAY_CLIENT_SECRET",
    !TOKEN_DO_AVISO.test(v("PICPAY_WEBHOOK_SECRET")) && "PICPAY_WEBHOOK_SECRET",
  ].filter((x): x is string => typeof x === "string");
}

/** A configuração inteira, ou "aguardando chave" com os nomes do que falta. */
export function lerConfiguracaoDaPicPay(ler: (nome: string) => string): LeituraDaConfiguracao {
  const faltam = oQueFaltaParaAPicPay(ler);
  if (faltam.length > 0) return { estado: "aguardando chave", faltam };
  const v = (nome: string) => (ler(nome) ?? "").trim();
  return {
    estado: "pronta",
    configuracao: {
      ambiente: v("PICPAY_AMBIENTE") as AmbienteDaPicPay, clientId: v("PICPAY_CLIENT_ID"), clientSecret: v("PICPAY_CLIENT_SECRET"),
      tokenDoAviso: v("PICPAY_WEBHOOK_SECRET"),
    },
  };
}
