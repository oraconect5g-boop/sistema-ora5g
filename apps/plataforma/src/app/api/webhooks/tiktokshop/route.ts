// O aviso (webhook) do TikTok Shop (lote MKTPL-b; ADR-028): confere a assinatura do cabeçalho Authorization sobre o corpo
// cru e põe na fila (integracoes/tiktok-shop/aviso.ts e lib/marketplaces/fila-dos-avisos.ts). O endereço cadastrado no
// app do Partner Center é este caminho (caminhoDoAviso, em @ora5g/dominio/marketplaces).
import { avisoDoTikTokShop } from "../../../../integracoes/tiktok-shop/aviso";
import { receberAvisoDoCanal } from "../../../../lib/marketplaces/fila-dos-avisos";
import { lerDoAmbiente } from "../../../../lib/marketplaces/pela-api";

export const dynamic = "force-dynamic";

export async function POST(requisicao: Request) {
  return receberAvisoDoCanal("tiktok_shop", requisicao, lerDoAmbiente, (bruto, cabecalhos) => avisoDoTikTokShop(bruto, cabecalhos.get("authorization"), lerDoAmbiente));
}
