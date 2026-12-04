// Os ganchos DESLIGADOS do WhatsApp (lote WHATS-b, 03/12/2026): ORA-WHATS-007 (a IA sugere a resposta a quem atende;
// nunca responde sozinha nem decide desconto, pagamento, nota ou crédito) e ORA-WHATS-008 (o pós-venda automático e a
// recuperação do carrinho). O lugar existe para ligar depois, com a decisão do Dono, o consentimento da finalidade e os
// testes; hoje nada roda: a conversa nasce no modo "humano" e nenhuma função do banco a põe no "automatico". Ligar um
// deles é mudar o valor aqui E escrever o que ele faz, com teste: o worker só chama o que estiver ligado.

export type GanchoDoWhatsApp = "sugestao_da_ia" | "pos_venda_automatico" | "recuperacao_do_carrinho";

/** O que cada gancho faria; nenhum existe ainda. */
export type AcoesDosGanchos = Partial<Record<GanchoDoWhatsApp, () => Promise<number>>>;

/** Todos desligados (ORA-WHATS-007 e ORA-WHATS-008 ficam para depois). */
export const GANCHOS_LIGADOS: Readonly<Record<GanchoDoWhatsApp, boolean>> = {
  sugestao_da_ia: false,
  pos_venda_automatico: false,
  recuperacao_do_carrinho: false,
};

/** Roda só os ganchos ligados que têm ação; devolve quantos rodaram (hoje, sempre 0). */
export async function rodarGanchos(acoes: AcoesDosGanchos = {}, ligados: Readonly<Record<GanchoDoWhatsApp, boolean>> = GANCHOS_LIGADOS): Promise<number> {
  let rodaram = 0;
  for (const gancho of Object.keys(ligados) as GanchoDoWhatsApp[]) {
    const acao = acoes[gancho];
    if (ligados[gancho] && acao) {
      await acao();
      rodaram += 1;
    }
  }
  return rodaram;
}
