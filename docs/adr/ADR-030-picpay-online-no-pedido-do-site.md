# ADR-030 — A PicPay online: o Pix da API de e-commerce no pedido do site, ao lado da Asaas

- **Data:** 03/12/2026 · **Situação:** proposta (no ar desde 04/12/2026 às 07:32 no `b9f370e` (lote 3), com a migration aplicada no `ora5g-dev` às 07:08; desligada até o contrato e as chaves; o worker da PicPay fora do crontab até o sim do proprietário) · **Requisitos:** ORA-PAY-014, ORA-ONLINE-002, ORA-PAY-003, a parte do provedor do ORA-PAY-008 e o recebido pelo site no ORA-REPORT-005
- **Decisão do proprietário (03/12):** escrever o conector da API da PicPay, desligado, à espera do contrato e da chave; a maquininha da PicPay continua com o registro manual.
- **Contrato:** só a documentação oficial, lida em 03/12/2026: `https://developers-business.picpay.com/pix/docs/introduction`, a autenticação e o token (`/pix/docs/authentication`, `/pix/en/docs/api/token`), a cobrança Pix (`/pix/en/docs/api/charge-pix`), a consulta (`/pix/en/docs/api/find-charge`), o estorno e o cancelamento (`/pix/en/docs/api/charge-refund`, `/pix/en/docs/total_and_parcial_cancelation`), o aviso (`/pix/docs/webhook`, `/checkout/en/docs/webhook`), os cenários do sandbox e os códigos de erro, e a especificação OpenAPI oficial (`en-transactions-external.yaml`, versão 1.5.0). As fontes de cada detalhe estão no cabeçalho de `apps/worker/src/pagamentos/picpay/cliente.ts`.

## Contexto

O pedido do site paga pela Asaas (ADR-025) ou na loja. O proprietário quer a PicPay também no online, sem perder a maquininha. A documentação de e-commerce da PicPay tem a cobrança Pix com QR Code, a consulta, o cancelamento, o estorno e o aviso; não tem QR de balcão.

## Decisões

1. **A cobrança Pix, não o Link de Pagamento** (`POST /charge/pix`): o QR Code e o copia e cola aparecem na própria página do pedido. O `merchantChargeId` é o id do NOSSO pagamento, o valor vai em centavos e o QR vale até o pedido vencer (no máximo 24 horas, ajustável em `privado.picpay_configuracao`). O `customer` não vai: o pedido do site não tem CPF nem e-mail.
2. **Um pagamento por pedido, de um provedor só.** O pagamento da PicPay é uma linha de `public.loja_pagamentos` com `provedor = 'picpay'`. A Asaas não pega essa linha (`pagamentos_a_criar` e `pagamentos_a_desativar` escolhem só a Asaas). O balcão reconhece o "pago pelo site" como no PAY-014b, e o pedido pago não se cancela antes do estorno (OR048).
3. **As credenciais num lugar só, só no worker.** `configuracao.ts` lê `PICPAY_AMBIENTE`, `PICPAY_CLIENT_ID`, `PICPAY_CLIENT_SECRET` e `PICPAY_WEBHOOK_SECRET` por um leitor `ler(nome)` (hoje o `process.env`; depois, o cofre da central). Sem as quatro, a integração fica "aguardando chave" e não chama nada. **Ligada** quer dizer que o worker pediu o token com sucesso nos últimos 5 minutos; sem o worker, ela desliga sozinha. A PicPay só aparece no carrinho e no pedido quando está ligada (`public.loja_picpay_disponivel`).
4. **O aviso** (`POST /api/pagamentos/picpay`): a rota é pública e não tem a chave secreta do Supabase. Ela só confere a forma e repassa ao banco, com a chave pública, o token do cabeçalho `Authorization` (puro, como na documentação) e cinco campos (`id`, `type`, `eventDate`, `data.merchantChargeId`, `data.status`). O banco confere o token pela impressão digital: o worker grava o SHA-256 do token ao ligar (`public.picpay_ligar`). O aviso é guardado uma vez só, pela impressão do que chegou. A rota responde 200 depois de guardar, 401 quando o token não confere, 400 quando a forma é outra e 503 quando o banco não responde.
5. **O aviso nunca confirma.** O worker consulta a cobrança (`GET /charge/{merchantChargeId}`) e o banco confere a cobrança, o id, o valor e a passagem da situação. `PAID` sem nada devolvido é pago; `PRE_AUTHORIZED`, pendente (com a transação `EXPIRED` ou `CANCELED`, cancelado); `CANCELED`, cancelado; `REFUNDED` com o valor inteiro devolvido, estornado. `PARTIAL`, o estorno parcial, `CHARGEBACK`, `DENIED`, `ERROR` e a situação que não se conhece viram divergência, para a conciliação. Sem aviso, a conferência periódica acha o pagamento.
6. **Criar com resultado desconhecido** (sem resposta ou 5xx): antes de criar de novo, o worker consulta a cobrança pelo mesmo `merchantChargeId`. A PicPay recusa o mesmo `merchantChargeId` duas vezes, então não há cobrança dupla.
7. **A cobrança do pedido vencido ou cancelado é cancelada** pelo `refund` (na cobrança que espera o pagamento, ele cancela e vence o QR). O cancelamento que falhou só se tenta de novo depois de 3 minutos, como a documentação pede.
8. **O estorno é só do Dono.** Ele pede em Reservas do site, com a senha recente (OR033). O valor é sempre o inteiro: o sandbox só aceita o valor inteiro do QR. O pedido fica na auditoria. O worker envia uma vez. Se a PicPay não responde, o estorno fica **incerto**, vira divergência e ninguém reenvia sozinho. O Dono confere no painel da PicPay e pede de novo. O estorno recusado mostra o motivo ao Dono.
9. **O financeiro mostra o recebido pelo site de cada provedor à parte** (`public.pagamentos_do_site_por_provedor`, com o RLS de quem pede). A Asaas e a PicPay nunca se somam. A PicPay não informa o líquido na consulta.
10. **No caixa, a PicPay não aparece.** A documentação de e-commerce não tem o QR de balcão; a maquininha da PicPay continua com o registro manual do comprovante (ORA-PAY-013).

## O que a documentação não diz ou diverge (a confirmar no sandbox, antes de ligar)

- O prefixo `/api/v1` na produção: só o sandbox o documenta. O código usa o mesmo nos dois.
- O `customer`: a página do Pix diz que é opcional, e o esquema do YAML diz que é obrigatório. O código não manda.
- O `pix` como objeto (o esquema) ou como lista (um exemplo do YAML), e o `paymentType` "PIX" na transação (a página pede; o esquema não lista).
- O "não achou" da consulta: a documentação não traz o 404, e o 422 conta como não achada.
- O `scopes` no pedido do token: o esquema do YAML pede, e a página e o exemplo não usam.
- O aviso: sem assinatura, sem reenvio documentado e sem a resposta esperada; o `id` pode ser do evento ou da cobrança. A URL de notificação é cadastrada à mão no painel (Ajustes > Meu checkout).
- A validade padrão do QR (900 ou 600 segundos): o código sempre manda a validade.

## Consequências

1. O cliente pode pagar o pedido do site pela PicPay sem sair da página. A loja vê "pago pelo site" antes de ele chegar.
2. Nenhum dado de pagamento do cliente passa pelo nosso site. O token do aviso fica só no worker; o banco guarda a impressão.
3. Para ligar, nesta ordem: o contrato do e-commerce, as quatro variáveis gravadas no ambiente do worker da PicPay (nunca no chat), a URL de notificação `https://ora5g.com.br/api/pagamentos/picpay` salva no painel, a migration aplicada e `deploy/homologacao/worker-picpay.sh` no crontab, com o sim do proprietário. O ensaio vai primeiro ao sandbox.
4. **Reverter:** `packages/banco/supabase/reversao/20261203203620_picpay_cobranca_online.sql` tira as tabelas, as colunas e as funções novas e volta as funções de antes. A reversão recusa (55000) enquanto houver pagamento da PicPay: primeiro o dinheiro tem de ser conciliado.
