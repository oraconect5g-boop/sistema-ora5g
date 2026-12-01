// As travas da varredura das telas (scripts/varrer-telas.mjs) contra o site no ar: as mesmas da ronda só de leitura de
// 01/12/2026 (ORA-VALIDAR-SITE-03DEZ, seção 9, item 6). Ficam à parte, sem navegador, para o teste
// packages/config/src/travas-da-varredura.test.ts conferir cada decisão.

// Rotas que fazem algo só de serem abertas. Nenhum pedido a elas sai do navegador da varredura, nem o do pré-carregamento:
// o GET de /vender e de /reservas-do-site expira reservas, /connect consulta a Nogle e "Dados para emitir"
// (/notas/<id>/emitir) grava auditoria. /conta, as telas da própria conta (senha, segurança e avisos), fica de fora como
// na ronda.
export const PROIBIDAS = /^\/(vender|reservas-do-site|connect|conta)(\/|$)|^\/notas\/[^/]+\/emitir(\/|$)/;

// Endereços que a varredura não visita: as rotas proibidas e os que saem da conta, mudam a loja da sessão, baixam arquivo
// ou são da demonstração.
export const FORA = [
  PROIBIDAS,
  /^\/sair/, /^\/entrar/, /^\/escolher-loja/, /\/exportar(\/|$|\?)/, /^\/demo/, /^\/api\//, /\.(csv|xlsx|pdf|xml|zip)(\?|$)/,
];

// Antes do login, só passa o envio do próprio login (a senha em /entrar e a loja em /escolher-loja).
const LOGIN = /^\/(entrar|escolher-loja)(\/|$)/;

/** Se a varredura deixa de seguir um link: o endereço relativo, com ou sem filtros (?...), sem o "#". */
export function foraDaVarredura(endereco) {
  const caminho = endereco.split("?")[0];
  return FORA.some((f) => f.test(endereco) || f.test(caminho));
}

/**
 * O que o navegador da varredura faz com um pedido.
 * - "bloquear": rota proibida, pedida de qualquer jeito (endereço, pré-carregamento ou o salto de uma navegação);
 * - "recusar": pré-carregamento (Next-Router-Prefetch) de qualquer outra tela, porque o banco de teste é pequeno;
 * - "abortar": pedido que não é GET nem HEAD, a não ser o envio do login antes de entrar. Conta como escrita, e a
 *   varredura sai com erro;
 * - "seguir": o resto.
 * @param {{ caminho: string, metodo: string, preCarga: boolean, logado: boolean }} pedido
 * @returns {"bloquear" | "recusar" | "abortar" | "seguir"}
 */
export function destinoDoPedido({ caminho, metodo, preCarga, logado }) {
  if (PROIBIDAS.test(caminho)) return "bloquear";
  if (preCarga) return "recusar";
  if (metodo !== "GET" && metodo !== "HEAD" && (logado || !LOGIN.test(caminho))) return "abortar";
  return "seguir";
}

/** O molde do endereço: sem os filtros (?...) e com os ids trocados por :id. */
export const molde = (caminho) =>
  caminho.split("?")[0].replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, ":id");
