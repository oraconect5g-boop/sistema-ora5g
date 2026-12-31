// O adaptador do Mercado Livre (lote MKTPL-b, 03/12/2026; ORA-MKTPL-001, 002, 005 e 007; ADR-028). Só o que a
// documentação oficial mostra; o que ela não mostrou fica desligado, com o motivo.
//
// Documentação oficial lida em 03/12/2026. As páginas de developers.mercadolivre.com.br recusam a leitura automática
// direta (HTTP 403); o conteúdo delas foi lido pela busca, que cita as próprias páginas:
//   * Autenticação e autorização: https://developers.mercadolivre.com.br/pt_br/autenticacao-e-autorizacao
//     (o link de autorização em auth.mercadolivre.com.br/authorization com response_type=code, client_id, redirect_uri,
//     state, e o PKCE S256 com code_challenge e code_challenge_method; o "state" não é conferido pelo Mercado Livre: quem
//     confere somos nós);
//   * Obtenção do access token: https://developers.mercadolivre.com.br/pt_br/obtencao-do-access-token
//     (POST https://api.mercadolibre.com/oauth/token, corpo de formulário: grant_type=authorization_code, client_id,
//     client_secret, code, redirect_uri, code_verifier; a resposta: access_token, token_type, expires_in, scope, user_id,
//     refresh_token; a renovação: grant_type=refresh_token com client_id, client_secret e refresh_token; o refresh_token é
//     de uso único e o novo é o que vale; o token vai no cabeçalho Authorization: Bearer);
//   * Notificações: https://developers.mercadolivre.com.br/pt_br/produto-receba-notificacoes
//     (o tópico orders_v2, o corpo com resource "/orders/<id>", user_id, topic, application_id, attempts, sent e received;
//     responder HTTP 200 em até 500 ms, guardar numa fila e consultar a API depois; não confiar no corpo do aviso);
//   * Gerenciamento de vendas: https://developers.mercadolivre.com.br/pt_br/gerenciamento-de-vendas
//     (GET /orders/$ORDER_ID: id, status, date_created, last_updated, order_items com item.id, item.title,
//     item.variation_id, quantity, unit_price, sale_fee e currency_id, total_amount e paid_amount; GET /orders/search com
//     seller, o filtro order.date_last_updated.from/.to e a resposta results e paging {total, offset, limit}, limite 50);
//     as situações: confirmed, payment_required, payment_in_process, partially_paid, paid, partially_refunded,
//     pending_cancel e cancelled;
//   * Provisões: https://developers.mercadolivre.com.br/pt_br/gerenciamento-de-vendas/provisoes
//     (sale_fee é a tarifa da venda por unidade; money_release_date, a data de liberação do pagamento);
//   * Sincronização de publicações: https://developers.mercadolivre.com.br/pt_br/produto-sincronizacao-de-publicacoes
//     (PUT https://api.mercadolibre.com/items/$ITEM_ID com available_quantity e price; com variação, variations: [{id,
//     available_quantity}]; available_quantity 0 pausa o anúncio por falta de estoque);
//   * Reclamações e devoluções: https://developers.mercadolivre.com.br/pt_br/gerenciar-reclamacoes e
//     https://developers.mercadolivre.com.br/pt_br/gerenciar-devolucoes.
//
// O que NÃO está ligado, e por quê:
//   * criar o anúncio pela API (POST /items): a forma das fotos e os atributos obrigatórios por categoria não apareceram
//     na leitura; o anúncio é criado no painel do Mercado Livre e ligado aqui pelo id (MLB...);
//   * o preço da variação: a documentação pede o preço de TODAS as variações na mesma chamada; aqui vai só a quantidade
//     da variação ligada, e o preço dela fica o do painel;
//   * as devoluções pela API de reclamações: os campos da resposta da busca (post-purchase/v1/claims/search) não
//     apareceram; a devolução entra pela situação do pedido (partially_refunded, cancelled), sem o valor;
//   * o formato da data do filtro order.date_last_updated: a leitura mostrou o nome do filtro, não o formato; vai no
//     formato das datas das respostas da própria API (ISO 8601 em UTC) e é a primeira coisa a conferir na homologação.
import { DESCRICOES, type ConfiguracaoDoMercadoLivre } from "@ora5g/dominio/marketplaces";

import {
  centavosDe, diaEmBrasilia, falhaDoStatus, type AdaptadorDeMarketplace, type AnuncioParaPublicar, type ContaConectada, type ContaParaChamar,
  type EventoDoPedido, type Falha, type ItemDoCanal, type OperacoesDoAdaptador, type PedidoDoCanal, type ResultadoDoAnuncio, type Tokens,
} from "../adaptadores.ts";
import { formulario, type RespostaDoCanal, type TransporteDoCanal } from "../http.ts";

// O link de autorização (o state e o PKCE S256) é o mesmo no site, que manda o dono ao canal: mora no domínio.
export { AUTORIZACAO_DO_MERCADO_LIVRE, linkDeAutorizacaoDoMercadoLivre } from "@ora5g/dominio/marketplaces";

export const API_DO_MERCADO_LIVRE = "https://api.mercadolibre.com";
export const ENDERECOS_DO_MERCADO_LIVRE = [API_DO_MERCADO_LIVRE] as const;
export const DOCUMENTACAO_DO_MERCADO_LIVRE = DESCRICOES.mercado_livre.documentacao;

export const OPERACOES_DO_MERCADO_LIVRE: OperacoesDoAdaptador = {
  autorizar: true,
  avisos: true,
  pedidos: true,
  anuncios: true,
  devolucoes: "a busca das reclamações (post-purchase/v1/claims/search) sem os campos da resposta conferidos; a devolução entra pela situação do pedido",
  repasses: true,
};

const PREFIXO = "mercado_livre";
const ID_DA_CONTA = /^[0-9]{1,20}$/;
const ID_DO_PEDIDO = /^[0-9]{1,20}$/;
const TOKEN = /^[!-~]{8,2000}$/;
const SITUACAO = /^[a-z_]{1,60}$/;
const LIMITE_DE_PEDIDOS_POR_CONSULTA = 1_000;

type RespostaDoToken = { access_token: string; refresh_token?: string; expires_in: number; user_id: number | string };

function lerToken(corpo: unknown): RespostaDoToken | null {
  const c = corpo as Partial<RespostaDoToken> | null;
  if (!c || typeof c !== "object") return null;
  if (typeof c.access_token !== "string" || !TOKEN.test(c.access_token)) return null;
  if (typeof c.expires_in !== "number" || !Number.isInteger(c.expires_in) || c.expires_in < 60 || c.expires_in > 30 * 86_400) return null;
  if (c.refresh_token !== undefined && (typeof c.refresh_token !== "string" || !TOKEN.test(c.refresh_token))) return null;
  if (!ID_DA_CONTA.test(String(c.user_id ?? ""))) return null;
  return c as RespostaDoToken;
}

/** O erro do token: o código ou o refresh_token recusado (invalid_grant) pede para conectar de novo. */
function falhaDoToken(r: RespostaDoCanal, etapa: "codigo" | "renovacao"): Falha {
  if (r.tipo === "falha") return { tipo: "falha", motivo: r.motivo, repetir: !r.enviada };
  if (r.status === 400 || r.status === 401) {
    return { tipo: "falha", motivo: etapa === "codigo" ? `${PREFIXO}_codigo_recusado` : `${PREFIXO}_renovacao_recusada`, repetir: false, reautorizar: etapa === "renovacao" };
  }
  return falhaDoStatus(r.status, PREFIXO);
}

function tokensDe(t: RespostaDoToken, agora: Date): Tokens | Falha {
  // Sem o refresh_token a conta não se renova sozinha (o app do Mercado Livre precisa do acesso "offline").
  if (!t.refresh_token) return { tipo: "falha", motivo: `${PREFIXO}_sem_token_de_renovacao`, repetir: false };
  return {
    acesso: t.access_token, renovacao: t.refresh_token,
    acessoVenceEm: new Date(agora.getTime() + t.expires_in * 1000).toISOString(),
    // A validade do refresh_token não vem na resposta; ele é de uso único e troca a cada renovação.
    renovacaoVenceEm: null,
  };
}

type ItemDoPedido = {
  item: { id: string; title?: string | null; variation_id?: number | string | null; seller_sku?: string | null };
  quantity: number; unit_price: number; sale_fee?: number | null; currency_id: string;
};
type PedidoNoCanal = {
  id: number | string; status: string; date_created: string; total_amount: number; order_items: ItemDoPedido[];
  payments?: { money_release_date?: string | null }[] | null;
};

const textoCurto = (v: unknown, max: number) => (typeof v === "string" && v.trim() ? v.trim().replace(/\s+/g, " ").slice(0, max) : undefined);
const idDoCanal = (v: unknown) => (typeof v === "number" && Number.isSafeInteger(v) && v >= 0) || (typeof v === "string" && /^[A-Za-z0-9_-]{1,80}$/.test(v))
  ? String(v) : undefined;

/**
 * O pedido do Mercado Livre no formato comum. Recusa (nulo) o que sai do que a documentação mostrou: moeda diferente de
 * BRL, valor com fração de centavo, ou a soma dos itens diferente do total_amount (nada é gravado pela metade).
 */
export function pedidoDoMercadoLivre(corpo: unknown): PedidoDoCanal | null {
  const p = corpo as Partial<PedidoNoCanal> | null;
  if (!p || typeof p !== "object" || !Array.isArray(p.order_items) || p.order_items.length < 1 || p.order_items.length > 500) return null;
  const id = String(p.id ?? "");
  if (!ID_DO_PEDIDO.test(id) || typeof p.status !== "string" || !SITUACAO.test(p.status) || typeof p.date_created !== "string") return null;
  const data = diaEmBrasilia(p.date_created);
  const total = centavosDe(p.total_amount);
  if (!data || total === null) return null;
  const itens: ItemDoCanal[] = [];
  let tarifas: number | undefined = 0;
  for (const [n, i] of p.order_items.entries()) {
    if (!i || typeof i !== "object" || !i.item || typeof i.item !== "object" || i.currency_id !== "BRL") return null;
    const anuncio = idDoCanal(i.item.id);
    const unitario = centavosDe(i.unit_price);
    if (!anuncio || unitario === null || !Number.isInteger(i.quantity) || i.quantity < 1 || i.quantity > 100_000) return null;
    const tarifa = i.sale_fee === undefined || i.sale_fee === null ? null : centavosDe(i.sale_fee);
    if (i.sale_fee !== undefined && i.sale_fee !== null && tarifa === null) return null;
    tarifas = tarifa === null || tarifas === undefined ? undefined : tarifas + tarifa * i.quantity;
    const variacao = idDoCanal(i.item.variation_id);
    itens.push({
      numero: n + 1, codigo: anuncio, titulo: textoCurto(i.item.title, 200), quantidade: i.quantity, valor: unitario * i.quantity, anuncio,
      ...(variacao ? { variacao } : {}), ...(textoCurto(i.item.seller_sku, 80) ? { sku: textoCurto(i.item.seller_sku, 80) } : {}),
    });
  }
  const bruto = itens.reduce((s, i) => s + i.valor, 0);
  if (bruto !== total) return null;
  // O repasse: a data de liberação do pagamento (a mais tarde, se o pedido tem mais de um).
  const liberacoes = (Array.isArray(p.payments) ? p.payments : [])
    .map((x) => (x && typeof x.money_release_date === "string" ? diaEmBrasilia(x.money_release_date) : null))
    .filter((d): d is string => d !== null).sort();
  const efeito = p.status === "paid" || p.status === "partially_refunded" ? "pago" : p.status === "cancelled" ? "cancelado" : "nenhum";
  const eventos: EventoDoPedido[] = [{ evento: `situacao:${p.status}` }];
  const dataRepasse = liberacoes.at(-1);
  if (dataRepasse) eventos.push({ evento: `repasse:${dataRepasse}` });
  return {
    id_externo: id, data, situacao: p.status, bruto, ...(tarifas !== undefined ? { tarifas } : {}),
    ...(dataRepasse ? { data_repasse: dataRepasse } : {}), itens, efeito, eventos,
  };
}

/** O pedido de que o aviso fala: só o tópico orders_v2, com o recurso "/orders/<id>". */
export function pedidoDoAvisoDoMercadoLivre(aviso: { topico: string; recurso: string | null }): string | null {
  if (aviso.topico !== "orders_v2" || !aviso.recurso) return null;
  const m = /^\/orders\/([0-9]{1,20})$/.exec(aviso.recurso);
  return m ? (m[1] as string) : null;
}

export function criarAdaptadorDoMercadoLivre(config: ConfiguracaoDoMercadoLivre, transporte: TransporteDoCanal, agora: () => Date = () => new Date()): AdaptadorDeMarketplace {
  const comToken = (conta: ContaParaChamar) => ({ Authorization: `Bearer ${conta.acesso}` });
  const pedirToken = (campos: Record<string, string>) =>
    transporte({ metodo: "POST", url: `${API_DO_MERCADO_LIVRE}/oauth/token`, corpo: { tipo: "formulario", texto: formulario(campos) } });

  return {
    canal: "mercado_livre",
    operacoes: OPERACOES_DO_MERCADO_LIVRE,

    async trocarCodigo(autorizacao) {
      const r = await pedirToken({
        grant_type: "authorization_code", client_id: config.appId, client_secret: config.segredo, code: autorizacao.codigo, redirect_uri: config.retorno,
        ...(autorizacao.verificador ? { code_verifier: autorizacao.verificador } : {}),
      });
      if (r.tipo === "falha" || r.status !== 200) return falhaDoToken(r, "codigo");
      const t = lerToken(r.corpo);
      if (!t) return { tipo: "falha", motivo: `${PREFIXO}_resposta_fora_do_formato`, repetir: false };
      const tokens = tokensDe(t, agora());
      if ("tipo" in tokens) return tokens;
      const conta: ContaConectada = { contaExterna: String(t.user_id), nome: null, cifraDaLoja: null, tokens };
      return { tipo: "conectada", contas: [conta] };
    },

    async renovar(conta) {
      const r = await pedirToken({ grant_type: "refresh_token", client_id: config.appId, client_secret: config.segredo, refresh_token: conta.renovacao });
      if (r.tipo === "falha" || r.status !== 200) return falhaDoToken(r, "renovacao");
      const t = lerToken(r.corpo);
      if (!t || String(t.user_id) !== conta.contaExterna) return { tipo: "falha", motivo: `${PREFIXO}_resposta_fora_do_formato`, repetir: false };
      const tokens = tokensDe(t, agora());
      return "tipo" in tokens ? tokens : { tipo: "renovada", tokens };
    },

    pedidoDoAviso: pedidoDoAvisoDoMercadoLivre,

    async pedido(conta, idExterno) {
      if (!ID_DO_PEDIDO.test(idExterno)) return { tipo: "nao_encontrado" };
      const r = await transporte({ metodo: "GET", url: `${API_DO_MERCADO_LIVRE}/orders/${idExterno}`, cabecalhos: comToken(conta) });
      if (r.tipo === "falha") return { tipo: "falha", motivo: r.motivo, repetir: true };
      if (r.status === 404) return { tipo: "nao_encontrado" };
      if (r.status !== 200) return falhaDoStatus(r.status, PREFIXO);
      const pedido = pedidoDoMercadoLivre(r.corpo);
      if (!pedido || pedido.id_externo !== idExterno) return { tipo: "falha", motivo: `${PREFIXO}_pedido_fora_do_formato`, repetir: false };
      return { tipo: "pedido", pedido };
    },

    async pedidosMudados(conta, desde, ate) {
      if (!ID_DA_CONTA.test(conta.contaExterna)) return { tipo: "falha", motivo: `${PREFIXO}_conta_fora_do_formato`, repetir: false };
      const ids = new Set<string>();
      let totalEsperado: number | null = null;
      const incompleta = () => ({ tipo: "falha" as const, motivo: `${PREFIXO}_busca_incompleta`, repetir: false });
      for (let offset = 0; offset < LIMITE_DE_PEDIDOS_POR_CONSULTA;) {
        const consulta = new URLSearchParams({
          seller: conta.contaExterna, "order.date_last_updated.from": desde.toISOString(), "order.date_last_updated.to": ate.toISOString(), offset: String(offset),
        });
        const r = await transporte({ metodo: "GET", url: `${API_DO_MERCADO_LIVRE}/orders/search?${consulta.toString()}`, cabecalhos: comToken(conta) });
        if (r.tipo === "falha") return { tipo: "falha", motivo: r.motivo, repetir: true };
        if (r.status !== 200) return falhaDoStatus(r.status, PREFIXO);
        const corpo = r.corpo as { results?: unknown; paging?: { total?: unknown; limit?: unknown; offset?: unknown } } | null;
        const total = corpo?.paging?.total;
        const limite = corpo?.paging?.limit;
        if (!corpo || !Array.isArray(corpo.results) || typeof total !== "number" || !Number.isSafeInteger(total) || total < 0
            || typeof limite !== "number" || !Number.isSafeInteger(limite) || limite < 1 || corpo.paging?.offset !== offset) {
          return { tipo: "falha", motivo: `${PREFIXO}_resposta_fora_do_formato`, repetir: false };
        }
        if (total > LIMITE_DE_PEDIDOS_POR_CONSULTA || (totalEsperado !== null && totalEsperado !== total)
            || corpo.results.length !== Math.min(limite, total - offset)) return incompleta();
        totalEsperado = total;
        for (const p of corpo.results as { id?: unknown }[]) {
          const bruto = p?.id;
          if (typeof bruto !== "string" && !(typeof bruto === "number" && Number.isSafeInteger(bruto) && bruto > 0)) return incompleta();
          const id = String(bruto);
          if (!ID_DO_PEDIDO.test(id) || ids.has(id)) return incompleta();
          ids.add(id);
        }
        offset += limite;
        if (offset >= total) break;
      }
      if (ids.size !== totalEsperado) return incompleta();
      return { tipo: "ids", ids: [...ids] };
    },

    async sincronizarAnuncio(conta, anuncio: AnuncioParaPublicar): Promise<ResultadoDoAnuncio> {
      if (!/^[A-Za-z0-9_-]{1,80}$/.test(anuncio.idExterno)) return { tipo: "recusado", motivo: `${PREFIXO}_anuncio_fora_do_formato` };
      const preco = anuncio.precoCentavos / 100;
      const variacao = anuncio.variacaoExterna;
      const corpo = variacao
        ? { variations: [{ id: /^[0-9]{1,20}$/.test(variacao) ? Number(variacao) : variacao, available_quantity: anuncio.quantidade }] }
        : { available_quantity: anuncio.quantidade, price: preco };
      const r = await transporte({
        metodo: "PUT", url: `${API_DO_MERCADO_LIVRE}/items/${anuncio.idExterno}`, cabecalhos: comToken(conta),
        corpo: { tipo: "json", texto: JSON.stringify(corpo) },
      });
      // O PUT põe valores absolutos: repetir é seguro mesmo quando a resposta se perdeu.
      if (r.tipo === "falha") return { tipo: "falha", motivo: r.motivo };
      if (r.status === 200) {
        return { tipo: "sincronizado", idExterno: anuncio.idExterno, variacaoExterna: variacao, quantidade: anuncio.quantidade, precoCentavos: variacao ? null : anuncio.precoCentavos };
      }
      const falha = falhaDoStatus(r.status, PREFIXO);
      return falha.repetir || falha.reautorizar ? { tipo: "falha", motivo: falha.motivo } : { tipo: "recusado", motivo: falha.motivo };
    },
  };
}
