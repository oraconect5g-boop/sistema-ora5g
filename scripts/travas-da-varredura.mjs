// As travas da varredura das telas (scripts/varrer-telas.mjs) contra o site no ar: as da ronda só de leitura de
// 01/12/2026 (ORA-VALIDAR-SITE-03DEZ, seção 9, item 6) e, desde 02/12, as telas que gravam o acesso ao cliente. Ficam à
// parte, sem navegador, para o teste packages/config/src/travas-da-varredura.test.ts conferir cada decisão.

// O id de um registro. Vale em maiúsculas também, como no ehUuid do site.
const ID = "[0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}";

// A "Nova OS" com o cliente escolhido. Sem o cliente, ela só manda buscá-lo e continua na varredura.
const NOVA_OS_COM_CLIENTE = /^\/assistencia\/nova\/?\?(.*&)?cliente=/;

// Rotas que fazem algo só de serem abertas, pelo endereço relativo com ou sem os filtros (?...). Nenhum pedido a elas sai
// do navegador da varredura, nem o do pré-carregamento:
// - o GET de /vender e de /reservas-do-site expira reservas, /connect consulta a Nogle e "Dados para emitir"
//   (/notas/<id>/emitir) grava auditoria. /conta, as telas da própria conta (senha, segurança e avisos), fica de fora como
//   na ronda;
// - a ficha do cliente (/clientes/<id>), os dados do titular (/clientes/<id>/titular) e a "Nova OS" com o cliente
//   (/assistencia/nova?cliente=<id>) leem a ficha pelo cliente_ficha, que grava o acesso ao cliente
//   (privado.cliente_registrar_acesso).
export const PROIBIDAS = new RegExp(
  [
    "^/(vender|reservas-do-site|connect|conta)([/?]|$)",
    "^/notas/[^/?]+/emitir([/?]|$)",
    `^/clientes/${ID}([/?]|$)`,
    NOVA_OS_COM_CLIENTE.source,
  ].join("|"),
);

// Endereços que a varredura não visita: as rotas proibidas e os que saem da conta, mudam a loja da sessão, baixam arquivo
// ou são da demonstração.
export const FORA = [
  PROIBIDAS,
  /^\/sair/, /^\/entrar/, /^\/escolher-loja/, /\/exportar(\/|$|\?)/, /^\/demo/, /^\/api\//, /\.(csv|xlsx|pdf|xml|zip)(\?|$)/,
];

// Antes do login, só passa o envio do próprio login (a senha em /entrar e a loja em /escolher-loja).
const LOGIN = /^\/(entrar|escolher-loja)([/?]|$)/;

/** Se a varredura deixa de seguir um link: o endereço relativo, com ou sem filtros (?...), sem o "#". */
export function foraDaVarredura(endereco) {
  const caminho = endereco.split("?")[0];
  return FORA.some((f) => f.test(endereco) || f.test(caminho));
}

/**
 * O que o navegador da varredura faz com um pedido, pelo endereço relativo com os filtros (o caminho e o "?...").
 * - "bloquear": rota proibida, pedida de qualquer jeito (endereço, pré-carregamento ou o salto de uma navegação);
 * - "recusar": pré-carregamento (Next-Router-Prefetch) de qualquer outra tela, porque o banco de teste é pequeno;
 * - "abortar": pedido que não é GET nem HEAD, a não ser o envio do login antes de entrar. Conta como escrita, e a
 *   varredura sai com erro;
 * - "seguir": o resto.
 * @param {{ endereco: string, metodo: string, preCarga: boolean, logado: boolean }} pedido
 * @returns {"bloquear" | "recusar" | "abortar" | "seguir"}
 */
export function destinoDoPedido({ endereco, metodo, preCarga, logado }) {
  if (PROIBIDAS.test(endereco)) return "bloquear";
  if (preCarga) return "recusar";
  if (metodo !== "GET" && metodo !== "HEAD" && (logado || !LOGIN.test(endereco))) return "abortar";
  return "seguir";
}

/** O molde do endereço: sem os filtros (?...) e com os ids trocados por :id. */
export const molde = (endereco) => endereco.split("?")[0].replace(new RegExp(ID, "g"), ":id");

/** O molde de um pedido nas contas do JSON: o do endereço e, na "Nova OS", o filtro do cliente, que é o que a faz gravar. */
export const moldeDoPedido = (endereco) =>
  NOVA_OS_COM_CLIENTE.test(endereco) ? `${molde(endereco)}?cliente=:id` : molde(endereco);
