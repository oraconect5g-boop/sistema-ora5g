import { configuracao } from "@ora5g/dominio/integracoes/google-merchant/descricao";

import { feedDoGoogle } from "../../../../lib/loja/feeds";
import { servirFeed } from "../../../../lib/loja/feeds-no-servidor";

// O feed dos produtos para o Google Merchant Center (INTEG-MG; ADR-026): buscado no horário marcado, com o usuário e a
// senha que o dono cadastra lá (a senha é GOOGLE_MERCHANT_SENHA_DO_FEED). Sem ela, 404 "aguardando chave".
export const dynamic = "force-dynamic";

export async function GET(pedido: Request) {
  return servirFeed(pedido, configuracao((nome) => process.env[nome]), feedDoGoogle, "application/xml; charset=utf-8");
}
