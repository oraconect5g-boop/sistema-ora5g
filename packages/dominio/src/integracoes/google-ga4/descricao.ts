// O Google Analytics 4 pelo Measurement Protocol (lote INTEG-MG, 03/12/2026; ADR-026): os mesmos eventos do site que vão
// à Meta (view_item, add_to_cart, begin_checkout e purchase), mandados pelo servidor e só com o consentimento registrado
// do visitante. Aqui fica o único lugar que lê as credenciais dele (o leitor `ler(nome)`: hoje o process.env; depois, o
// cofre da central). Sem as variáveis, desligado, "aguardando chave", e nada é chamado.
// Documentação oficial lida em 03/12/2026: https://developers.google.com/analytics/devguides/collection/protocol/ga4
// (o fluxo da web: o measurement_id e o api_secret na URL; o api_secret é criado em Administrador > Fluxos de dados >
// o fluxo > Measurement Protocol > Criar).
// Arquivo sem import: a central, o worker e o site o usam como está.

export type Leitor = (nome: string) => string | undefined;

export const descricao: { id: string; nome: string; variaveis: string[]; documentacao: string } = {
  id: "google-ga4",
  nome: "Google Analytics 4: Measurement Protocol (os mesmos eventos do site)",
  variaveis: ["GA4_MEASUREMENT_ID", "GA4_API_SECRET"],
  documentacao: "https://developers.google.com/analytics/devguides/collection/protocol/ga4",
};

export type ConfiguracaoDoGa4 =
  | { ligada: true; medicao: string; segredo: string }
  | { ligada: false; situacao: "aguardando chave"; faltando: string[] };

const valor = (ler: Leitor, nome: string) => (ler(nome) ?? "").trim();
/** O ID da métrica do fluxo da web: G- e letras maiúsculas e números. */
const MEDICAO = /^G-[A-Z0-9]{4,20}$/;
/** O segredo da API: sem espaço. */
const SEGREDO = /^[^\s]{8,200}$/;

export function configuracao(ler: Leitor): ConfiguracaoDoGa4 {
  const medicao = valor(ler, "GA4_MEASUREMENT_ID");
  const segredo = valor(ler, "GA4_API_SECRET");
  const faltando = [!MEDICAO.test(medicao) && "GA4_MEASUREMENT_ID", !SEGREDO.test(segredo) && "GA4_API_SECRET"].filter((x): x is string => Boolean(x));
  return faltando.length > 0 ? { ligada: false, situacao: "aguardando chave", faltando } : { ligada: true, medicao, segredo };
}

export const estaLigada = (ler: Leitor): boolean => configuracao(ler).ligada;

/** O que o site precisa saber (ele não recebe o segredo): se o ID da métrica está configurado. */
export const medicaoNoSite = (ler: Leitor): boolean => MEDICAO.test(valor(ler, "GA4_MEASUREMENT_ID"));
