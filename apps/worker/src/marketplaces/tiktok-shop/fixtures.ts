// Fixtures do TikTok Shop (lote MKTPL-b), montadas a partir dos exemplos e das tabelas da documentação oficial do Partner
// Center, lida em 03/12/2026 (pela busca: as páginas são montadas no navegador). Os nomes dos campos são os da
// documentação; os valores são FICTÍCIOS. Nenhum dado de conta, pedido ou token de verdade.

/** https://partner.tiktokshop.com/docv2/page/tts-api-concepts-overview — a resposta de /api/v2/token/get (data.*). */
export const TOKEN_DO_EXEMPLO = {
  code: 0,
  message: "success",
  data: {
    access_token: "ROW_ficticio_access_token_0000000000000000000000", // fictício
    access_token_expire_in: 1_796_914_800, // instante Unix (fictício; 7 dias depois do "agora" dos testes)
    refresh_token: "ROW_ficticio_refresh_token_000000000000000000000", // fictício
    refresh_token_expire_in: 1_811_808_000, // fictício
    open_id: "ficticio-open-id-0001",
    seller_name: "Loja de teste",
    seller_base_region: "BR",
    user_type: 0,
    granted_scopes: ["seller.authorization.info"],
  },
  request_id: "ficticio-0001",
};

/** https://partner.tiktokshop.com/docv2/page/get-authorized-shops — data.shops[].cipher (o shop_cipher das chamadas). */
export const LOJAS_DO_EXEMPLO = { code: 0, message: "Success", data: { shops: [{ cipher: "ROW_ficticio_cipher_0001" }] }, request_id: "ficticio-0002" };

/** https://partner.tiktokshop.com/docv2/page/tts-webhooks-overview — o aviso ORDER_STATUS_CHANGE (tipo 1). */
export const AVISO_DE_PEDIDO_DO_EXEMPLO = {
  type: 1,
  tts_notification_id: "7300000000000000001", // fictício
  shop_id: "7490000000000000001", // fictício
  timestamp: 1_796_306_400,
  data: { is_on_hold_order: false, order_id: "576000000000000001", order_status: "AWAITING_SHIPMENT", update_time: 1_796_306_390 },
};

/** https://partner.tiktokshop.com/docv2/page/12-return-status-change — o aviso RETURN_STATUS_CHANGE (tipo 12). */
export const AVISO_DE_DEVOLUCAO_DO_EXEMPLO = {
  type: 12,
  tts_notification_id: "7300000000000000002", // fictício
  shop_id: "7490000000000000001", // fictício
  timestamp: 1_796_306_500,
  data: {
    order_id: "576000000000000001", return_role: "BUYER", return_type: "RETURN_AND_REFUND", return_status: "RETURN_OR_REFUND_REQUEST_PENDING",
    return_id: "4035000000000000001", create_time: 1_796_306_480, update_time: 1_796_306_490,
  },
};
