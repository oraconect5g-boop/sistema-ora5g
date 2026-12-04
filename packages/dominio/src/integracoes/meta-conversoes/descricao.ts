// A API de conversões da Meta (lote INTEG-MG, 03/12/2026; ORA-META-005; ADR-027): os eventos do site (visita ao produto,
// carrinho, início de compra e compra) mandados pelo servidor, cada um com o event_id, e só com o consentimento
// registrado do visitante. Aqui fica o único lugar que lê as credenciais dela: o worker (o envio), o site (o aviso do
// consentimento e o registro dos eventos) e a central das integrações recebem o leitor `ler(nome)` (hoje o process.env;
// depois, o cofre da central). Sem as variáveis, a integração fica desligada, diz "aguardando chave" e nada é chamado.
// Documentação oficial lida em 03/12/2026: https://developers.facebook.com/docs/marketing-api/conversions-api (o token
// gerado no Gerenciador de Eventos, o identificador do pixel, que a Meta também chama de conjunto de dados, e o código
// do evento de teste, opcional, que manda os eventos à aba "Eventos de teste").
// Arquivo sem import: a central, o worker e o site o usam como está.

export type Leitor = (nome: string) => string | undefined;

export const descricao: { id: string; nome: string; variaveis: string[]; documentacao: string } = {
  id: "meta-conversoes",
  nome: "Meta: API de conversões (visita ao produto, carrinho, início de compra e compra)",
  variaveis: ["META_PIXEL_ID", "META_SYSTEM_USER_TOKEN"],
  documentacao: "https://developers.facebook.com/docs/marketing-api/conversions-api",
};

/** O que a integração precisa, lido e conferido; sem tudo, desligada e com os nomes do que falta (nunca os valores). */
export type ConfiguracaoDaMetaConversoes =
  | { ligada: true; pixel: string; token: string; codigoDeTeste: string | null }
  | { ligada: false; situacao: "aguardando chave"; faltando: string[] };

const valor = (ler: Leitor, nome: string) => (ler(nome) ?? "").trim();
/** O identificador do pixel (o conjunto de dados): só números. */
const PIXEL = /^[0-9]{5,25}$/;
/** O token: sem espaço, do tamanho de um token de acesso. */
const TOKEN = /^[^\s]{20,1000}$/;
/** O código do evento de teste (opcional): o Gerenciador de Eventos mostra algo como TEST12345. */
const CODIGO_DE_TESTE = /^[A-Za-z0-9_-]{1,40}$/;

export function configuracao(ler: Leitor): ConfiguracaoDaMetaConversoes {
  const pixel = valor(ler, "META_PIXEL_ID");
  const token = valor(ler, "META_SYSTEM_USER_TOKEN");
  const faltando = [!PIXEL.test(pixel) && "META_PIXEL_ID", !TOKEN.test(token) && "META_SYSTEM_USER_TOKEN"].filter((x): x is string => Boolean(x));
  if (faltando.length > 0) return { ligada: false, situacao: "aguardando chave", faltando };
  const teste = valor(ler, "META_TEST_EVENT_CODE");
  return { ligada: true, pixel, token, codigoDeTeste: CODIGO_DE_TESTE.test(teste) ? teste : null };
}

export const estaLigada = (ler: Leitor): boolean => configuracao(ler).ligada;

/**
 * O que o site precisa saber (ele não recebe o token): se o pixel está configurado. Com ele, a loja mostra o aviso do
 * consentimento e registra os eventos de quem aceitou; quem manda à Meta é o worker, com o token.
 */
export const medicaoNoSite = (ler: Leitor): boolean => PIXEL.test(valor(ler, "META_PIXEL_ID"));
