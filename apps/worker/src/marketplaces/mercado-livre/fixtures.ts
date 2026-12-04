// Fixtures do Mercado Livre (lote MKTPL-b), montadas a partir dos exemplos da documentação oficial, lida em 03/12/2026
// (pela busca: as páginas recusam a leitura automática direta). Os valores que o exemplo da página mostra estão aqui
// como lá (os campos, o formato, os números do exemplo); o que a página deixa de fora ou em branco foi completado com
// valores FICTÍCIOS, marcados. Nenhum dado de conta, pedido ou token de verdade.

/** https://developers.mercadolivre.com.br/pt_br/obtencao-do-access-token — a resposta da troca do código (expires_in 21600 = 6 horas). */
export const TOKEN_DO_EXEMPLO = {
  access_token: "APP_USR-0000000000000000-000000-ficticio00000000000000000000-000000001", // fictício
  token_type: "bearer",
  expires_in: 21600,
  scope: "offline_access read write",
  user_id: 207035636, // o vendedor do exemplo da busca de pedidos
  refresh_token: "TG-ficticio000000000000000000000-207035636", // fictício
};

/** https://developers.mercadolivre.com.br/pt_br/produto-receba-notificacoes — o aviso do tópico orders_v2. */
export const AVISO_DO_EXEMPLO = {
  resource: "/orders/2195160686",
  user_id: 207035636,
  topic: "orders_v2",
  application_id: 1234567890123456, // fictício (o do app que recebe)
  attempts: 1,
  sent: "2026-12-03T14:00:00.000Z", // fictício
  received: "2026-12-03T14:00:00.000Z", // fictício
};

/**
 * https://developers.mercadolivre.com.br/pt_br/gerenciamento-de-vendas — o pedido (GET /orders/$ORDER_ID): o item do
 * exemplo ("MLB12345678", "Samsung Galaxy", variation_id null) e o total do exemplo (total_amount e paid_amount 125.92).
 * A tarifa por unidade (sale_fee) e a data de liberação (money_release_date) são as da página de Provisões
 * (https://developers.mercadolivre.com.br/pt_br/gerenciamento-de-vendas/provisoes), com valores fictícios.
 */
export const PEDIDO_DO_EXEMPLO = {
  id: 2195160686,
  status: "paid",
  date_created: "2026-12-03T10:15:30.000-04:00",
  last_updated: "2026-12-03T10:16:02.000-04:00",
  order_items: [
    {
      item: { id: "MLB12345678", title: "Samsung Galaxy", variation_id: null, variation_attributes: [] },
      quantity: 1,
      unit_price: 125.92,
      sale_fee: 15.11, // fictício
      currency_id: "BRL",
    },
  ],
  total_amount: 125.92,
  paid_amount: 125.92,
  currency_id: "BRL",
  payments: [{ id: 1000000001, money_release_date: "2026-12-20T00:00:00.000-04:00" }], // fictícios
};

/** https://developers.mercadolivre.com.br/pt_br/gerenciamento-de-vendas — a busca dos pedidos do vendedor (limite 50). */
export const BUSCA_DO_EXEMPLO = {
  query: "",
  results: [{ id: 2195160686 }, { id: 2195160687 }],
  paging: { total: 2, offset: 0, limit: 50 },
};
