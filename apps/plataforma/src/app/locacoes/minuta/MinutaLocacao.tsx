import { BotaoImprimir } from "../../../componentes/BotaoImprimir";
import { brl } from "../../../lib/formato";
import { calcularMinuta, EXEMPLO_MINUTA, MARCA_MINUTA, VERSAO_MODELO_MINUTA } from "../../../lib/locacao/minuta";

export function MinutaLocacao() {
  const c = EXEMPLO_MINUTA, t = calcularMinuta(c);
  const percentual = (bp: number | null) => bp === null ? "Não definido" : `${(bp / 100).toFixed(2).replace(".", ",")}%`;
  return <article className="minuta-documento space-y-4 rounded-cartao border border-borda bg-white p-5 text-sm">
    <style>{`@media print { @page { size: A4; margin: 20mm 12mm 16mm; } .minuta-documento { border: 0; padding: 0; } .minuta-marca { text-align: center; color: #9f1239; } .minuta-documento::before { content: "MINUTA FICTÍCIA"; position: fixed; top: 45%; left: 0; right: 0; text-align: center; font-size: 36pt; font-weight: bold; color: rgba(159,18,57,.09); transform: rotate(-26deg); pointer-events: none; } }`}</style>
    <p className="minuta-marca font-bold text-red-800">{MARCA_MINUTA}</p>
    <div className="nao-imprimir"><BotaoImprimir rotulo="Imprimir ou salvar minuta em PDF" /></div>
    <h2 className="text-lg font-semibold">Minuta de locação de bem móvel com opção de compra</h2>
    <p>Modelo {VERSAO_MODELO_MINUTA} · Versão contratual {c.versao}. Exemplo exclusivamente fictício. Não autoriza contratação, pagamento, retirada, entrega ou assinatura.</p>
    <section className="space-y-1 break-inside-avoid">
      <h3 className="font-semibold">Partes e aparelho</h3>
      <p>Locador: Empresa fictícia (sem CNPJ real). Unidade: Loja fictícia.</p>
      <p>Locatário: Cliente fictício (sem documento ou endereço real).</p>
      <p>Modelo/variante: Aparelho de exemplo (iPhone ou Android), 128 GB. IMEI principal e segundo IMEI: campos a conferir, sem números reais nesta minuta.</p>
    </section>
    <section className="space-y-1 break-inside-avoid">
      <h3 className="font-semibold">Condições comerciais de exemplo</h3>
      <p>Preço de referência do balcão: {brl(c.referenciaBalcao)}. Entrada sugerida aproximada (30%): {brl(t.entradaSugerida)}; não integra o total sem condição aprovada.</p>
      <p>Mensalidade: {brl(c.mensalidade)} · Prazo: {c.prazo} meses · Dia de vencimento escolhido: {c.diaVencimento}.</p>
      <p>Primeira mensalidade na entrega; segunda no dia escolhido, pelo menos 20 dias depois. Datas exatas dependem da entrega.</p>
      <p>Caução separada: {brl(c.caucao)}. Primeira mensalidade + caução (regra de locação existente, exemplo): {brl(t.primeiraMaisCaucao)}.</p>
      <p>Total das mensalidades: {brl(t.mensalidades)}. Multa de mora: {percentual(c.multa)}. Juros mensais de mora: {percentual(c.juros)}. Outros encargos e eventual financiamento: não definidos; sem cálculo presumido.</p>
      <p>Caução não incluída nos totais abaixo; condições de restituição e eventual compensação a revisar.</p>
    </section>
    <section className="space-y-1 break-inside-avoid">
      <h3 className="font-semibold">Devolução ou exercício da opção de compra</h3>
      <p>Total das mensalidades no retorno ao fim do prazo: {brl(t.totalDevolver)}.</p>
      <p>Valor do exercício: {c.preco === null ? "Não contratado" : brl(c.preco)} {c.modalidade === "incluido_na_ultima" ? "(incluído na última mensalidade; não somar novamente)" : c.modalidade === "residual_separado" ? "(residual separado)" : ""}.</p>
      <p>Total das mensalidades com exercício: {t.totalExercer === null ? "Não contratado" : brl(t.totalExercer)}.</p>
      <p>A opção exige manifestação expressa e conferência; não transfere propriedade automaticamente, nem autoriza liberação MDM. Condições de devolução, vistoria, acessórios, desgaste e restituição dependem de revisão jurídica e comercial.</p>
    </section>
    <section className="space-y-1 break-inside-avoid">
      <h3 className="font-semibold">Conferência na retirada (etapas ainda não implementadas nesta minuta)</h3>
      <ul className="list-disc pl-5"><li>Decisão humana de crédito e condições exatas aprovadas.</li><li>Contrato revisado juridicamente e assinatura válida da versão correspondente.</li><li>Segunda verificação de identidade autorizada; alternativa de conferência presencial.</li><li>Vistoria do aparelho e acessórios, IMEI(s) da variante escolhida, entrada efetivamente recebida conforme plano.</li></ul>
      <p>Sem coleta de RG, selfie, GPS, biometria ou assinatura nesta tela. Não é termo de entrega nem comprovação de vida.</p>
    </section>
    <p className="font-semibold">{MARCA_MINUTA}</p>
  </article>;
}
