# ADR-032 — A devolução pelo site: o direito de arrependimento do pedido pago pelo site

- **Data:** 04/12/2026 · **Situação:** proposta (no ar desde 04/12/2026 às 10:01 no `df3efcc` (lote 4), com a migration aplicada no `ora5g-dev` às 09:40; o estorno automático pela Asaas desligado até as chaves e o sim do proprietário para o worker das devoluções no crontab) · **Requisitos:** ORA-ONLINE-005; apoio ao ORA-ONLINE-002 (o pedido do site com a situação), ao ORA-PAY-014 (o estorno do pagamento pelo site) e ao ORA-PAY-008 (o estorno uma vez só, mesmo com nova tentativa)
- **Decisão do proprietário (03/12, por volta das 21h10):** enquanto a política de troca da loja (D-026) não vem, o sistema cumpre o mínimo da lei para o pedido do site.
- **A regra, lida na fonte oficial em 04/12/2026:**
  - Lei 8.078/1990 (Código de Defesa do Consumidor), art. 49 — `https://www.planalto.gov.br/ccivil_03/leis/l8078compilado.htm`: "O consumidor pode desistir do contrato, no prazo de 7 dias a contar de sua assinatura ou do ato de recebimento do produto ou serviço, sempre que a contratação de fornecimento de produtos e serviços ocorrer fora do estabelecimento comercial, especialmente por telefone ou a domicílio." Parágrafo único: "Se o consumidor exercitar o direito de arrependimento previsto neste artigo, os valores eventualmente pagos, a qualquer título, durante o prazo de reflexão, serão devolvidos, de imediato, monetariamente atualizados."
  - Decreto 7.962/2013, art. 5º — `https://www.planalto.gov.br/ccivil_03/_ato2011-2014/2013/decreto/d7962.htm`: o fornecedor informa os meios para o arrependimento; o consumidor pode desistir "pela mesma ferramenta utilizada para a contratação" (§ 1º); o arrependimento "implica a rescisão dos contratos acessórios, sem qualquer ônus para o consumidor" (§ 2º); o fornecedor comunica de imediato a instituição financeira ou a administradora do cartão para o estorno (§ 3º); e "deve enviar ao consumidor confirmação imediata do recebimento da manifestação de arrependimento" (§ 4º).
  - Lei 10.406/2002 (Código Civil), art. 132 — `https://www.planalto.gov.br/ccivil_03/leis/2002/l10406compilada.htm`: "computam-se os prazos, excluído o dia do começo, e incluído o do vencimento". O § 1º (o vencimento em feriado prorrogado até o dia útil seguinte) não está aplicado (ver "O que fica de fora").

## Contexto

O pedido do site (ADR-023) é reservado no site e retirado na loja. Ele pode ser pago pelo site, pela Asaas (ADR-025) ou pela PicPay (ADR-030), ou no balcão, na retirada. Até aqui, o pedido pago pelo site não se cancelava antes do estorno (OR048), e o estorno era feito à mão: no painel da Asaas, ou pedido pelo Dono em Reservas do site, se o pagamento foi pela PicPay. Não havia o pedido do cliente, o prazo, a conferência da unidade nem o registro da desistência. A devolução do PDV (`public.devolver_itens`, com as correções REV-047 a REV-049) já mostra o caminho: nada volta ao estoque sem a conferência, e o estorno só é marcado quando acontece.

## Decisões

1. **Quem tem o direito:** o pedido do site **pago pelo site** (o pagamento dele pago na Asaas ou na PicPay), contratado fora da loja. **O pedido reservado no site e pago no balcão fica fora:** a troca e a devolução dele seguem a política da loja (D-026). A página do pedido e a fila da loja dizem isso.
2. **O prazo:** 7 dias corridos a contar do recebimento. Hoje, o recebimento é a retirada na loja, isto é, a venda do pedido concluída. A entrega ainda não existe: quando existir, o recebimento será a entrega. O dia da retirada não conta (Código Civil, art. 132), e o prazo vale até 23:59:59 (São Paulo) do 7º dia. `privado.arrependimento_prazo_ate` devolve o fim, exclusivo: 0h do 8º dia. Retirado em 01/12 às 15h, o prazo vai até 08/12 às 23:59:59. Antes da retirada não há prazo, porque o produto ainda não foi recebido.
3. **O canal é o mesmo da compra:** a página do pedido ("Meu pedido"), com o código e o WhatsApp do pedido, sem conta e sem motivo. Sem o par certo, o banco responde como se o pedido não existisse. A confirmação aparece **na hora**, na tela, com o número da desistência, que é o protocolo (§ 4º). O cliente acompanha a situação na mesma página: pedida, recebida na loja, reembolso aprovado, reembolsada ou recusada (com o motivo).
   - Dois cliques ou duas abas dão uma desistência só: a trava do pedido segura a segunda, que volta a mesma ("repetida").
   - Pedida depois do prazo, a desistência **fica registrada e recusada** (fora do prazo), com o motivo e o último dia, uma vez só por pedido. Nada some.
   - Um limite por aparelho (30 por hora), além do par.
   - **O aviso pelo WhatsApp oficial é um gancho desligado:** `loja_devolucoes.whatsapp_avisado_em` fica nulo. O aviso pede o consentimento do cliente e um modelo aprovado (ADR-029).
4. **A loja: a fila "Devoluções do site"** (`/reservas-do-site/devolucoes`), da loja do turno, para quem vende nela (`venda.registrar`). Cada desistência mostra o pedido, o cliente (o WhatsApp mascarado), o valor e o provedor, as unidades (do IMEI, só os 4 últimos números), o estorno e **os contratos acessórios vendidos junto**: o chip, o serviço e as operações da Ora Connect, para a equipe cancelar (§ 2º).
   - **Conferir:** quem vende digita o IMEI ou ICCID da unidade trazida, que precisa ser a vendida, e a condição (novo, seminovo ou avariado). O acessório é conferido pela quantidade. Conferir não devolve nada ao estoque.
   - **O gerente** (`venda.cancelar`) recusa a desistência, com o motivo, quando a unidade trazida não é a vendida (o cliente vê o motivo e pode pedir de novo dentro do prazo). Ele também **aprova o reembolso**, com a senha digitada há pouco (OR033). A aprovação exige todas as unidades conferidas. Nela, as unidades voltam ao estoque com a condição conferida, e a venda ganha a devolução, como no `public.devolver_itens`:
     - os itens;
     - o reembolso pelo meio `link_pagamento` (`venda_devolucao_reembolsos` passa a aceitá-lo; o `devolver_itens` do balcão segue recusando);
     - o estorno externo, "pendente" até o provedor confirmar;
     - o devolvido da venda;
     - a nota de devolução, quando a nota já foi emitida.
   - Antes da retirada, a aprovação cancela o pedido reservado e solta as reservas. Aprovar duas vezes (dois cliques, duas abas) dá uma aprovação só, "repetida".
   - Nada se apaga: um gatilho recusa a remoção, e cada mudança vai para a auditoria só de inserção, com o motivo da função.
5. **O reembolso é integral e pelo mesmo meio:** o pagamento inteiro do pedido. Hoje não há frete; quando houver, o frete pago entra no pagamento e, portanto, no reembolso.
   - **Asaas:** a aprovação põe o estorno na fila dela (`privado.devolucao_estornos_asaas`). O worker `apps/worker/src/executar-devolucoes.ts` faz quatro passos:
     1. consulta a cobrança antes de pedir (o que já foi estornado não sai de novo; o que não está pago e inteiro é recusado, com o motivo);
     2. marca "enviando";
     3. pede o estorno (`POST /v3/payments/{id}/refund`, com o valor e a descrição, `https://docs.asaas.com/reference/estornar-cobranca`, lida em 04/12/2026);
     4. confere depois pela consulta: só a consulta confirma.

     Sem resposta, o estorno fica **incerto**. Ele vira a divergência do pagamento, que a conciliação e o financeiro mostram, e **só o Dono pede de novo** (`public.loja_devolucao_estorno_de_novo`, com a senha recente). O "enviando" esquecido além da reserva (o worker caiu no meio) também vira incerto. As credenciais são as mesmas do pagamento pelo site (`ASAAS_API_KEY`; desde 14/12/2026 o ambiente sai do começo da chave, adendo do ADR-025), lidas num lugar só (`devolucao/credenciais.ts`, pelo leitor do cofre da central, ADR-026). Sem elas, o worker diz "aguardando chave" e não chama nada. **O worker não está no crontab.**
   - **PicPay:** a aprovação liga o estorno ao que já existe, sem fila nova. Ela grava as colunas do estorno em `public.loja_pagamentos` (`estorno_situacao = 'pedido'`, como o `public.picpay_estorno_pedir`), e o worker da PicPay consulta, envia e confere. Se um estorno já estava em curso, fica como está. A nova tentativa do Dono passa pelo `public.picpay_estorno_pedir`.
   - **O estorno feito fecha a desistência:** o pagamento "estornado", por qualquer caminho (o worker daqui, o da PicPay, o aviso da Asaas ou o estorno feito no painel), deixa a desistência "reembolsada", confirma o estorno externo da devolução e conclui a fila da Asaas. É o gatilho `privado.devolucao_do_site_estornada`.
6. **A conclusão da venda espera:** a desistência pedida antes da retirada segura a conclusão da venda do pedido (OR075, gatilho `privado.venda_sem_desistencia_do_site`). Sem isso, o cliente levaria o aparelho e o reembolso sairia do mesmo jeito. A conclusão (`public.concluir_venda`) e a desistência pegam a mesma trava, a do pagamento pelo site, e uma fica depois da outra: a venda concluída antes leva a desistência à conferência da unidade. O PDV mostra a mensagem e manda para a fila. Depois do estorno, a venda aberta se cancela no PDV.
7. **Auditoria e financeiro:** as desistências e as unidades passam por `privado.auditar_mudanca` em cada mudança, com quem pediu (o visitante, sem usuário), quem conferiu, quem recebeu, quem aprovou ou recusou, quando e o valor. A fila da Asaas vai para a auditoria no pedido do estorno e na nova tentativa do Dono; as reservas do worker ficam fora, para não encher a auditoria. O financeiro mostra o reembolso (`financeiro_painel`: reembolsos e estornos) e o estorno incerto (`pagamentos_do_site_por_provedor`: em conferência).
8. **Acesso:** sete funções novas no inventário de autorização (274 → 281):
   - para o visitante: `loja_arrependimento_consultar` e `loja_arrependimento_pedir`;
   - para a equipe: `loja_devolucoes_da_loja` e `loja_devolucao_conferir`;
   - para o gerente: `loja_devolucao_recusar` e `loja_devolucao_aprovar`;
   - para o Dono: `loja_devolucao_estorno_de_novo`.

   As cinco do worker (`devolucao_estornos_a_enviar`, `devolucao_estorno_enviando`, `devolucao_estorno_resultado`, `devolucao_estornos_a_conferir` e `devolucao_estorno_conferido`) são só da chave secreta do servidor.

## O que fica de fora

- O pedido pago no balcão, que segue a política da loja (D-026).
- **A prorrogação do prazo que vence em feriado** (Código Civil, art. 132, § 1º) e a homologação da regra pelo jurídico. O requisito pede "prazo/regra legal homologado". O jurídico também confirma que a conferência da unidade antes da aprovação atende ao "de imediato" do parágrafo único: o sistema pede o estorno logo depois da aprovação.
- A desistência de parte dos itens: a desistência é do pedido inteiro.
- A entrega e o frete, que ainda não existem.
- O aviso pelo WhatsApp oficial (o gancho desligado).
- O cancelamento automático dos contratos acessórios. A fila mostra o que cancelar, e a equipe cancela pela operação de cada um (a Ora Connect pela gerência).
- O agendamento do worker (o crontab e o script em `deploy/`), com o sim do proprietário.
- O WhatsApp completo do cliente na fila: ela mostra o mascarado.

## Consequências

1. O cliente que pagou pelo site desiste sozinho, na página do pedido, e recebe o protocolo na hora. A loja recebe a fila, confere a unidade e decide. Nada some.
2. O dinheiro só volta pelo provedor que recebeu, uma vez só: a consulta vem antes do envio, a trava segura duas abas, e o incerto vai para a conciliação, com a nova tentativa só do Dono.
3. **Para ligar o estorno automático pela Asaas:** as mesmas chaves do pagamento pelo site (`ASAAS_API_KEY`; o ambiente sai do começo da chave desde 14/12/2026), gravadas na central ou no ambiente do worker, nunca no chat; a migration aplicada; e um script de agendamento para `executar-devolucoes.ts` no crontab, com o sim do proprietário. Enquanto ele não roda, o estorno aprovado fica na fila. O Dono pode estornar no painel da Asaas, e o aviso da Asaas fecha a desistência. O da PicPay anda com o worker dela.
4. **Reverter:** `packages/banco/supabase/reversao/20261204075007_devolucao_do_site.sql` tira os gatilhos, as funções e as tabelas novas e volta o reembolso da devolução a recusar o meio `link_pagamento`. A reversão recusa (55000) enquanto houver desistência registrada, porque apagaria o protocolo, a conferência e o reembolso. Antes, exporte e confira, com o sim do Dono.
