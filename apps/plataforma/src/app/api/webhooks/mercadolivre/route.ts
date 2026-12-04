// O aviso (webhook) do Mercado Livre (lote MKTPL-b; ADR-028): confere que é do nosso app e do tópico dos pedidos e põe
// na fila (integracoes/mercado-livre/aviso.ts e lib/marketplaces/fila-dos-avisos.ts). O endereço cadastrado no app do
// Mercado Livre é este caminho (caminhoDoAviso, em @ora5g/dominio/marketplaces).
import { avisoDoMercadoLivre } from "../../../../integracoes/mercado-livre/aviso";
import { receberAvisoDoCanal } from "../../../../lib/marketplaces/fila-dos-avisos";
import { lerDoAmbiente } from "../../../../lib/marketplaces/pela-api";

export const dynamic = "force-dynamic";

export async function POST(requisicao: Request) {
  return receberAvisoDoCanal("mercado_livre", requisicao, lerDoAmbiente, (bruto) => avisoDoMercadoLivre(bruto, lerDoAmbiente));
}
