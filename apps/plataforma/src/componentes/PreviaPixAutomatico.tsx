import { avaliarPix, type CarteiraPix, type ParcelaPix } from "@ora5g/dominio";
import { brl } from "../lib/formato";
import { dataLocacao } from "../lib/locacao/consulta";

const ciclos = { WEEKLY:"semanal", MONTHLY:"mensal", QUARTERLY:"trimestral", SEMIANNUALLY:"semestral", ANNUALLY:"anual" };

export function PreviaPixAutomatico({ carteira, parcelas, hoje }: {
  carteira: CarteiraPix; parcelas: ParcelaPix[]; hoje: string;
}) {
  const plano = avaliarPix(carteira, parcelas, hoje);
  return <div className="my-2 rounded-lg border p-3 text-sm">
    <strong>Pix Automático · Prévia</strong>
    {plano.apto ? <>
      <p>{plano.abertas.length} parcelas de {brl(plano.centavos)} · ciclo {ciclos[plano.frequencia]}</p>
      <p>De {dataLocacao(plano.inicio)} até {dataLocacao(plano.fim)}.</p>
      <p>O primeiro Pix é imediato. {plano.hoje ? "A primeira parcela em aberto vence hoje." : "Aguarde o primeiro vencimento em aberto."}</p>
      <p>Adesão em homologação. Nenhuma cobrança foi gerada.</p>
    </> : <p>{plano.motivo}</p>}
  </div>;
}
