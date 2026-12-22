import { AdesaoTeste } from "./AdesaoTeste";
import { avaliarPix, type CarteiraPix, type ParcelaPix } from "@ora5g/dominio";
import { brl } from "../lib/formato";
import { dataLocacao } from "../lib/locacao/consulta";

const ciclos = { WEEKLY:"semanal", MONTHLY:"mensal", QUARTERLY:"trimestral", SEMIANNUALLY:"semestral", ANNUALLY:"anual" };

const situacoes:Record<string,string>={
  pago:"Recebimento informado pela Asaas. Confira o comprovante e a baixa antes de cobrar.",
  pendente:"Pagamento pendente na Asaas.",
  estornado:"Estorno informado pela Asaas. Confira a baixa anterior.",
  duplicidade:"Mais de um pagamento para a parcela. Confira antes de registrar.",
  valor_divergente:"O valor recebido diverge do contrato.",
  revisar_parcela:"Parcela já encerrada ou divergente. Confira os recebimentos.",
  cancelado:"Pagamento cancelado na Asaas.",
};

const estadosDaInstrucao: Record<string, string> = {
  AWAITING_REQUEST: "Aguardando solicitação",
  SCHEDULED: "Débito agendado",
  CANCELLED: "Instrução cancelada",
  REFUSED: "Débito recusado",
  DONE: "Instrução concluída. Confira o recebimento da cobrança.",
};

export async function PreviaPixAutomatico({ carteira, parcelas, hoje, contrato, unidade, supabase }: {
  contrato:string; unidade:string|null;
  supabase:Awaited<ReturnType<typeof import("../lib/acesso/sessao").obterSessao>>["supabase"];
  carteira: CarteiraPix; parcelas: ParcelaPix[]; hoje: string;
}) {
  const parametros = { p_carteira: carteira, p_contrato: contrato };
  const [{ data, error }, instrucoes] = await Promise.all([
    supabase.rpc("pix_carteira_da_loja", parametros),
    unidade && process.env.APP_ENV === "homologacao"
      ? supabase.rpc("pix_instrucoes_da_loja", parametros)
      : null,
  ]);
  const numerosDasParcelas = new Map(parcelas.map(p => [p.id, p.numero]));
  const plano = avaliarPix(carteira, parcelas, hoje);
  const habilitado=process.env.APP_ENV==="homologacao"&&process.env.ORA_PIX_AUTOMATICO_TESTE==="1";
  const consulta=habilitado&&unidade&&!error ? await supabase.rpc("pix_adesao_teste",{
    p_carteira:carteira,p_contrato:contrato,p_unidade:unidade,p_asaas:null
  }):null;
  const pedido=consulta?.data;
  const teste=pedido&&typeof pedido==="object"&&!Array.isArray(pedido)?pedido:null;
  return <div className="my-2 rounded-lg border p-3 text-sm">
    <strong>Pix Automático · Homologação</strong>
    {error||!data ? <p>Conferência indisponível. Consulte a gerência antes de cobrar.</p> :
      data.map(x=><p key={x.vencimento}>{dataLocacao(x.vencimento)} · {Object.hasOwn(situacoes,x.situacao)?situacoes[x.situacao]:"Situação inconclusiva. Confira na Asaas."}</p>)}
    {data&&data.length>0&&<p>Dados de teste. Esta consulta não altera o saldo da parcela.</p>}
    {instrucoes && <section className="mt-3" aria-label="Instruções de débito">
      <h3 className="font-semibold">Instruções de débito</h3>
      {instrucoes.error || !instrucoes.data ? <p>Consulta de instruções indisponível.</p> :
        instrucoes.data.length === 0 ? <p>Nenhuma instrução registrada para este contrato.</p> :
        <ul className="space-y-1">
          {instrucoes.data.map((instrucao, indice) => {
            if (instrucao.estado === "INSTRUCAO_EM_CONFERENCIA" || instrucao.estado === "AUTORIZACAO_EM_CONFERENCIA") {
              const assunto = instrucao.estado === "INSTRUCAO_EM_CONFERENCIA" ? "instrução" : "autorização";
              return <li key={instrucao.estado}>Há aviso de {assunto} deste contrato em conferência. A consulta automática desse aviso foi suspensa após 20 tentativas. Confira o histórico na Asaas antes de cobrar.</li>;
            }
            if (!instrucao.parcela || !instrucao.vencimento || !instrucao.data_instrucao) {
              return <li key={indice}>Dados da instrução incompletos. Confira o histórico na Asaas antes de cobrar.</li>;
            }
            const numero = numerosDasParcelas.get(instrucao.parcela);
            const estado = Object.hasOwn(estadosDaInstrucao, instrucao.estado)
              ? estadosDaInstrucao[instrucao.estado] : "Situação da instrução em conferência";
            return <li key={`${instrucao.parcela}-${instrucao.data_instrucao}-${indice}`}>
              {numero === undefined ? "Parcela" : `Parcela ${numero}`} · Vencimento em {dataLocacao(instrucao.vencimento)}
              {instrucao.retentativa != null && ` · Retentativa ${instrucao.retentativa}`}
              {" · Instrução para "}{dataLocacao(instrucao.data_instrucao)} · {estado}
              {instrucao.estado === "REFUSED" && " · Consulte o motivo na Asaas."}
            </li>;
          })}
        </ul>}
    </section>}
    {consulta?.error&&<p>Adesão de teste indisponível. Confira com a gerência.</p>}
    {teste&&unidade&&typeof teste.estado==="string"&&<AdesaoTeste carteira={carteira} contrato={contrato} unidade={unidade}
      estado={teste.estado} disponivel={plano.apto&&plano.hoje} codigo={typeof teste.codigo==="string"?teste.codigo:null}/>}
    {plano.apto ? <>
      <p>{plano.abertas.length} parcelas de {brl(plano.centavos)} · ciclo {ciclos[plano.frequencia]}</p>
      <p>De {dataLocacao(plano.inicio)} até {dataLocacao(plano.fim)}.</p>
      <p>O primeiro Pix é imediato. {plano.hoje ? "A primeira parcela em aberto vence hoje." : "Aguarde o primeiro vencimento em aberto."}</p>
      <p>Esta prévia não gera cobranças.</p>
    </> : <p>{plano.motivo}</p>}
  </div>;
}
