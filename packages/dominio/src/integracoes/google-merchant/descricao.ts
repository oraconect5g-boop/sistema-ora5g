// O feed dos produtos para o Google Merchant Center (lote INTEG-MG, 03/12/2026; ORA-ONLINE-001; ADR-027): o catálogo da
// loja online, só com o estoque elegível, num arquivo RSS 2.0 que o Merchant Center busca no horário marcado (a "busca
// programada"), com o usuário e a senha que o dono cadastra lá ("Adicionar informações de autenticação"). A senha é a
// variável daqui; sem ela, o endereço do feed não existe (404, "aguardando chave"). O leitor `ler(nome)` é hoje o
// process.env; depois, o cofre da central.
// Documentação oficial lida em 03/12/2026: a especificação dos dados do produto (https://support.google.com/merchants/answer/7052112),
// o formato RSS 2.0 (https://support.google.com/merchants/answer/160589) e a busca programada
// (https://support.google.com/merchants/answer/14991445).
// Arquivo sem import: a central e o site o usam como está.

export type Leitor = (nome: string) => string | undefined;

export const descricao: { id: string; nome: string; variaveis: string[]; documentacao: string } = {
  id: "google-merchant",
  nome: "Google Merchant Center: o feed dos produtos da loja online",
  variaveis: ["GOOGLE_MERCHANT_SENHA_DO_FEED"],
  documentacao: "https://support.google.com/merchants/answer/7052112",
};

export type ConfiguracaoDoFeedDoGoogle = { ligada: true; senha: string } | { ligada: false; situacao: "aguardando chave"; faltando: string[] };

/** A senha do feed: longa (24 ou mais), sem espaço; é ela que o dono põe no Merchant Center. */
const SENHA = /^[^\s:]{24,200}$/;

export function configuracao(ler: Leitor): ConfiguracaoDoFeedDoGoogle {
  const senha = (ler("GOOGLE_MERCHANT_SENHA_DO_FEED") ?? "").trim();
  return SENHA.test(senha) ? { ligada: true, senha } : { ligada: false, situacao: "aguardando chave", faltando: ["GOOGLE_MERCHANT_SENHA_DO_FEED"] };
}

export const estaLigada = (ler: Leitor): boolean => configuracao(ler).ligada;
