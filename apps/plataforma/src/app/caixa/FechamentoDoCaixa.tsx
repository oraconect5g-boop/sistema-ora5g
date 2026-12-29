// O miolo do cartão "Fechar caixa", o mesmo no /caixa e no Vender (T3c, ORA-PAY-006): o aviso dos pedidos de saída que ainda
// esperam, a contagem do dinheiro (ContagemDoFechamento, com a referência do fundo de troco da loja) e a observação. Quem fecha
// é o banco (public.fechar_caixa: o caixa aberto de quem pede; com diferença, pede a explicação). "voltar" diz para qual tela
// a ação volta depois.
import { Aviso, Botao } from "../../componentes/ui";
import type { Leitura } from "../../lib/leitura-do-banco";
import { fecharCaixa } from "./acoes";
import { ContagemDoFechamento } from "./ContagemDoFechamento";
import { campo } from "./QuadrosDaSaida";

export function FormularioDoFechamento({ esperado, pendentes, voltar }: { esperado?: number; pendentes: Leitura<number> | null; voltar: "/caixa" | "/vender" }) {
  return (
    <>
      {(!pendentes || pendentes.estado === "falha") && (
        <Aviso tom="aviso" className="mb-3">Não foi possível conferir as saídas pendentes. Confira os pedidos antes de fechar o caixa.</Aviso>
      )}
      {pendentes?.estado === "indisponivel" && (
        <Aviso tom="aviso" className="mb-3">A consulta de saídas pendentes ainda não está disponível neste ambiente.</Aviso>
      )}
      {pendentes?.estado === "ok" && pendentes.dados > 0 && (
        <Aviso tom="aviso" className="mb-3">
          {pendentes.dados === 1
            ? "Há 1 pedido de saída aguardando autorização: depois de fechar o caixa, ele não pode mais ser autorizado."
            : `Há ${pendentes.dados} pedidos de saída aguardando autorização: depois de fechar o caixa, eles não podem mais ser autorizados.`}
        </Aviso>
      )}
      <form action={fecharCaixa} className="grid gap-2 sm:grid-cols-3">
        <input type="hidden" name="voltar" value={voltar} />
        <ContagemDoFechamento esperado={esperado} />
        <label className="text-xs font-medium sm:col-span-2">Observação<input name="observacao" className={campo} /></label>
        <Botao type="submit" variante="secundario" className="sm:col-span-3">Fechar caixa</Botao>
      </form>
    </>
  );
}
