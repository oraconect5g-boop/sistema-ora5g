// O que o WhatsApp oficial precisa para ligar (lote WHATS-a; WHATS-b, 03/12/2026). Os nomes são os de .env.example e de
// docs/integracoes/VARIAVEIS_DE_AMBIENTE.md: nada é inventado aqui. Este é o lugar único que lê as credenciais: tudo
// recebe o leitor ler(nome) (hoje o process.env; depois da junção, o cofre da central de integrações). Sem alguma chave,
// ou com ela fora do formato, a integração fica desligada, diz "aguardando chave" com os nomes e não chama nada.
// Valores nunca aparecem: só nomes.

export type Ler = (nome: string) => string;

/** As chaves da Meta, na ordem em que o Dono as resolve no painel (versão, conta, número, token, segredo, verificação). */
export const VARIAVEIS_DO_WHATSAPP = [
  "WHATSAPP_GRAPH_API_VERSION", "WHATSAPP_BUSINESS_ACCOUNT_ID", "WHATSAPP_PHONE_NUMBER_ID", "WHATSAPP_ACCESS_TOKEN", "WHATSAPP_APP_SECRET",
  "WHATSAPP_WEBHOOK_VERIFY_TOKEN",
] as const;
export type VariavelDoWhatsApp = (typeof VARIAVEIS_DO_WHATSAPP)[number];

/** O formato de cada chave: a versão da Graph API (v23.0), os ids numéricos da Meta e segredos sem espaço. */
const FORMATOS: Readonly<Record<VariavelDoWhatsApp, RegExp>> = {
  WHATSAPP_GRAPH_API_VERSION: /^v[0-9]{1,3}\.[0-9]{1,2}$/,
  WHATSAPP_BUSINESS_ACCOUNT_ID: /^[0-9]{5,30}$/,
  WHATSAPP_PHONE_NUMBER_ID: /^[0-9]{5,30}$/,
  WHATSAPP_ACCESS_TOKEN: /^[!-~]{20,2000}$/,
  WHATSAPP_APP_SECRET: /^[!-~]{16,200}$/,
  WHATSAPP_WEBHOOK_VERIFY_TOKEN: /^[!-~]{20,200}$/,
};

/** As chaves da Meta que faltam (ou estão fora do formato), na ordem; vazio = a integração está ligada. */
export function oQueFaltaNaChaveDaMeta(ler: Ler): VariavelDoWhatsApp[] {
  return VARIAVEIS_DO_WHATSAPP.filter((nome) => !FORMATOS[nome].test(ler(nome).trim()));
}

/** O que falta para o worker do WhatsApp rodar: o banco (a infraestrutura) e as chaves da Meta. Vazio = pode rodar. */
export function oQueFaltaParaOWhatsApp(ler: Ler): string[] {
  return [
    ...(!ler("NEXT_PUBLIC_SUPABASE_URL").trim().startsWith("https://") ? ["NEXT_PUBLIC_SUPABASE_URL"] : []),
    ...(!ler("SUPABASE_SECRET_KEY").trim() ? ["SUPABASE_SECRET_KEY"] : []),
    ...oQueFaltaNaChaveDaMeta(ler),
  ];
}

export type ConfiguracaoDoWhatsApp = {
  versao: string; contaId: string; numeroId: string; token: string; segredoDoApp: string; tokenDaVerificacao: string;
};

/** As chaves lidas, só quando nenhuma falta (senão, nulo: nada é chamado). */
export function configuracaoDoWhatsApp(ler: Ler): ConfiguracaoDoWhatsApp | null {
  if (oQueFaltaNaChaveDaMeta(ler).length > 0) return null;
  const valor = (nome: VariavelDoWhatsApp) => ler(nome).trim();
  return {
    versao: valor("WHATSAPP_GRAPH_API_VERSION"), contaId: valor("WHATSAPP_BUSINESS_ACCOUNT_ID"), numeroId: valor("WHATSAPP_PHONE_NUMBER_ID"),
    token: valor("WHATSAPP_ACCESS_TOKEN"), segredoDoApp: valor("WHATSAPP_APP_SECRET"), tokenDaVerificacao: valor("WHATSAPP_WEBHOOK_VERIFY_TOKEN"),
  };
}
