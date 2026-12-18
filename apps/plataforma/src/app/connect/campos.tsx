import { centavosDoBanco } from "../../lib/dinheiro";
import { brl } from "../../lib/formato";

// Lote CONNECT-m (25/11/2026): as peças dos formulários das abas Ativar chip, Recarga e Portabilidade, no formato da
// demonstração (os planos em cartões). CONNECT-n: num arquivo sem nada do servidor, para o assistente de ativação (que roda
// no navegador) usar as mesmas peças. O que vem do banco chega pronto: o plano e os códigos das listas oficiais da Nogle e o
// serviço pago no caixa já com o texto da opção (montado no servidor, em formularios.tsx).

export const campo = "mt-1 min-h-11 w-full rounded-botao border border-borda bg-white px-3 text-sm outline-none focus:border-acao focus:ring-2 focus:ring-acao/20";
export const rotulo = "block text-sm font-medium";

/**
 * Um plano da lista oficial da Nogle (o valor de face vem da Nogle, nunca da tela). T3f (ORA-CAT-004): na ativação, também o
 * preço de venda da Ora nesta loja (o serviço ATV-<plano> no caixa; null: sem preço no caixa). Fora da ativação, não vem.
 */
export type PlanoDaNogle = { codigo: string; nome: string; valor_centavos: number | null; preco_da_ora_centavos?: number | null };
/** Um serviço pago no caixa (o item da venda concluída, ainda livre), com o texto da opção e o plano (AUD-f; null: sem plano). */
export type OpcaoDePago = { id: string; rotulo: string; plano: string | null };

/**
 * Os planos da lista oficial da Nogle em cartões (como na demonstração). T3f: na ativação, o preço grande é o da Ora (o que a
 * loja cobra no Vender) e, menor, o da Nogle; sem preço da Ora no caixa, o da Nogle, com o aviso. Na recarga, como antes.
 */
export function PlanosEmCartoes({ planos }: { planos: readonly PlanoDaNogle[] }) {
  const comPrecoDaOra = planos.some((p) => p.preco_da_ora_centavos !== undefined);
  return (
    <fieldset>
      <legend className="text-sm font-medium">Plano (lista da Nogle)</legend>
      <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-3">
        {planos.map((p) => {
          const nogle = p.valor_centavos == null ? "Valor não informado" : brl(centavosDoBanco(p.valor_centavos));
          return (
            <label key={p.codigo} className="flex min-h-16 cursor-pointer flex-col justify-center rounded-xl border border-borda bg-white p-3 text-sm has-[:checked]:border-acao has-[:checked]:bg-acao/5 has-[:checked]:ring-2 has-[:checked]:ring-acao/20 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-acao/40">
              <input type="radio" name="plano" value={p.codigo} required className="sr-only" />
              <span className="font-semibold">{p.nome}</span>
              {typeof p.preco_da_ora_centavos === "number" ? (
                <>
                  <span className="numeros font-semibold text-acao">{brl(centavosDoBanco(p.preco_da_ora_centavos))}</span>
                  <span className="numeros text-xs text-suave">{`Nogle ${nogle}`}</span>
                </>
              ) : (
                <>
                  <span className="numeros font-semibold text-acao">{nogle}</span>
                  {p.preco_da_ora_centavos === null && <span className="text-xs text-suave">Sem preço da Ora no caixa</span>}
                </>
              )}
            </label>
          );
        })}
      </div>
      {comPrecoDaOra && (
        <p className="mt-2 text-xs text-suave">O preço grande é o da Ora, cobrado no Vender; o menor é o da Nogle. No Pix da Nogle pago direto pelo cliente, vale o da Nogle.</p>
      )}
    </fieldset>
  );
}

// O pagamento à Nogle (o Pix da Nogle ou a carteira) fica em PagamentoANogle.tsx: desde o AUD-f ele acompanha o plano escolhido.
export { PagamentoANogle } from "./PagamentoANogle";

/**
 * O serviço pago no caixa da portabilidade (opcional: a portabilidade não tem pagamento à Nogle). T3e (ORA-CONNECT-005): a tela
 * diz onde fica a cobrança, se houver (no Vender).
 */
export function ServicoPagoOpcional({ pagos }: { pagos: readonly OpcaoDePago[] }) {
  return (
    <div>
      <label className={rotulo}>Serviço pago no caixa (se houver)
        <select name="venda_item" className={campo} defaultValue=""><option value="">—</option>{pagos.map((p) => <option key={p.id} value={p.id}>{p.rotulo}</option>)}</select>
      </label>
      <p className="mt-1 text-xs text-suave">A Nogle não cobra a portabilidade: se a loja cobrar, a cobrança é feita no Vender, e a venda aparece nesta lista.</p>
    </div>
  );
}
