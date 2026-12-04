import { Globe } from "lucide-react";

import { TabelaDoGrafico } from "../../componentes/graficos";
import { EstadoDoPainel, plural } from "../../componentes/paineis-de-vendas";
import { Cartao, EstadoVazio, ListaDados } from "../../componentes/ui";
import { PROVEDORES_DO_SITE, type RecebidoPeloSite } from "../../lib/financeiro/pagamentos-do-site";
import { brl, numero } from "../../lib/formato";
import type { Leitura } from "../../lib/leitura-do-banco";

// PicPay (03/12/2026; ORA-REPORT-005, ORA-PAY-008): o recebido pelos pedidos do site, cada provedor à parte (a Asaas e a
// PicPay nunca se somam aqui): os pagos pela data do pagamento, o líquido quando o provedor informa (a PicPay não informa
// na consulta: confira no extrato dela), os estornados e o que está em conferência (a divergência ou o estorno sem
// resposta: só o Dono pede de novo). Os números vêm somados do banco, com o RLS de quem pede.
export function PainelDoSite({ leitura, aqui }: { leitura: Leitura<RecebidoPeloSite[]>; aqui: string }) {
  const cartao = {
    titulo: "Recebido pelo site", icone: Globe,
    subtitulo: "Os pedidos da loja online pagos pelo site, cada provedor à parte, pela data do pagamento",
  };
  if (leitura.estado !== "ok") return <Cartao {...cartao}><EstadoDoPainel estado={leitura.estado} tentarDeNovo={aqui} /></Cartao>;
  const lista = leitura.dados;
  if (lista.length === 0) {
    return (
      <Cartao {...cartao}>
        <EstadoVazio titulo="Nenhum pagamento pelo site" icone={Globe}>A leitura está funcionando; nenhum pedido do site foi pago pela Asaas nem pela PicPay.</EstadoVazio>
      </Cartao>
    );
  }
  const liquido = (p: RecebidoPeloSite) => (p.comLiquido === 0 ? `não informado pela ${PROVEDORES_DO_SITE[p.provedor]}` : `${brl(p.liquido)}${p.comLiquido < p.pagos ? ` (de ${plural(p.comLiquido, "pagamento", "pagamentos")})` : ""}`);
  return (
    <Cartao {...cartao}>
      <div className="grid gap-4 sm:grid-cols-2">
        {lista.map((p) => (
          <div key={p.provedor} className="rounded-cartao border border-borda p-3">
            <p className="text-sm font-semibold">{PROVEDORES_DO_SITE[p.provedor]}</p>
            <ListaDados
              itens={[
                [`Recebido (${plural(p.pagos, "pagamento", "pagamentos")})`, brl(p.recebido)],
                ["Líquido informado", liquido(p)],
                ["Estornado", p.estornados > 0 ? `${brl(p.estornado)} (${plural(p.estornados, "estorno", "estornos")})` : "—"],
                ["Esperando o cliente pagar", numero(p.aguardando)],
                ["Em conferência", p.emConferencia > 0 ? `${numero(p.emConferencia)}: veja em Reservas do site` : "nenhum"],
              ]}
            />
          </div>
        ))}
      </div>
      <TabelaDoGrafico
        titulo="Ver o recebido pelo site em tabela"
        colunas={["Provedor", "Pagos", "Recebido", "Líquido informado", "Estornados", "Estornado", "Esperando", "Em conferência"]}
        linhas={lista.map((p) => [
          PROVEDORES_DO_SITE[p.provedor], numero(p.pagos), brl(p.recebido), p.comLiquido === 0 ? "—" : brl(p.liquido), numero(p.estornados), brl(p.estornado),
          numero(p.aguardando), numero(p.emConferencia),
        ])}
      />
    </Cartao>
  );
}
