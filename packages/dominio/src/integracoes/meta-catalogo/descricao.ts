// O catálogo do Facebook e do Instagram (o Commerce Manager da Meta; lote INTEG-MG, 03/12/2026; ADR-026): o mesmo feed
// dos produtos da loja online, só com o estoque elegível, no formato CSV que a Meta aceita, buscado pelo "feed
// programado" do catálogo (no máximo de hora em hora), com o usuário e a senha que o dono cadastra lá (a Meta usa a
// autenticação básica do HTTP). A senha é a variável daqui; sem ela, o endereço do feed não existe (404, "aguardando
// chave"). O leitor `ler(nome)` é hoje o process.env; depois, o cofre da central.
// Documentação oficial lida em 03/12/2026: os campos do catálogo (https://developers.facebook.com/docs/marketing-api/catalog/reference)
// e o feed programado (https://developers.facebook.com/docs/marketing-api/catalog/guides/scheduled-feeds).
// Arquivo sem import: a central e o site o usam como está.

export type Leitor = (nome: string) => string | undefined;

export const descricao: { id: string; nome: string; variaveis: string[]; documentacao: string } = {
  id: "meta-catalogo",
  nome: "Meta: catálogo do Facebook e do Instagram (o feed dos produtos)",
  variaveis: ["META_CATALOGO_SENHA_DO_FEED"],
  documentacao: "https://developers.facebook.com/docs/marketing-api/catalog/reference",
};

export type ConfiguracaoDoFeedDaMeta = { ligada: true; senha: string } | { ligada: false; situacao: "aguardando chave"; faltando: string[] };

/** A senha do feed: longa (24 ou mais), sem espaço e sem dois-pontos (a autenticação básica os separa). */
const SENHA = /^[^\s:]{24,200}$/;

export function configuracao(ler: Leitor): ConfiguracaoDoFeedDaMeta {
  const senha = (ler("META_CATALOGO_SENHA_DO_FEED") ?? "").trim();
  return SENHA.test(senha) ? { ligada: true, senha } : { ligada: false, situacao: "aguardando chave", faltando: ["META_CATALOGO_SENHA_DO_FEED"] };
}

export const estaLigada = (ler: Leitor): boolean => configuracao(ler).ligada;
