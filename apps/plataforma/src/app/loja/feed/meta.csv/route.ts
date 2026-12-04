import { configuracao } from "@ora5g/dominio/integracoes/meta-catalogo/descricao";

import { feedDaMeta } from "../../../../lib/loja/feeds";
import { servirFeed } from "../../../../lib/loja/feeds-no-servidor";

// O feed dos produtos para o catálogo do Facebook e do Instagram (INTEG-MG; ADR-026): o feed programado do catálogo, com
// o usuário e a senha que o dono cadastra no Commerce Manager (a senha é META_CATALOGO_SENHA_DO_FEED). Sem ela, 404
// "aguardando chave".
export const dynamic = "force-dynamic";

export async function GET(pedido: Request) {
  return servirFeed(pedido, configuracao((nome) => process.env[nome]), feedDaMeta, "text/csv; charset=utf-8");
}
