# Setores 05, 06 e 07: PDV, pagamentos e caixa (04/12/2026)

Recorte: 04/12/2026, das 14h10 às 14h35 (setores 05 e 06) e das 14h25 às 14h40 (setor 07), em Brasília. Fontes: o código da `main` `6038c7f` (setor 07: `6008e45`), os testes do repositório e, no setor 07, uma leitura do banco da homologação. Nada foi gravado no site nem no banco da homologação: as provas novas rodam no banco descartável, com dados fictícios.

## 1. O caminho do balcão (etapa 5)

| Passo do roteiro | Como é hoje | Prova |
|---|---|---|
| Entrar, escolher a loja | `/entrar` → `/escolher-loja` (só as lojas do vínculo) | `apps/plataforma/e2e/login-real.spec.ts`; setor 04 |
| Conferir o caixa | O PDV mostra o caixa da pessoa na loja; sem caixa, oferece abrir com o fundo de troco | `apps/plataforma/src/app/vender/vender.test.ts` ("sem caixa e sem venda: abrir o caixa…"); `e2e/caixa-real.spec.ts` (J3-a) |
| Abrir a venda | Uma venda aberta por pessoa e loja; volta aberta ao recarregar a página | `vender.test.ts`; `packages/banco/src/sessao-molde-e-pdv.test.ts` ("a venda aberta numa loja não aparece no turno da pessoa em outra loja") |
| Cliente | Busca pelo CPF ou telefone; cadastro rápido com nome completo e WhatsApp; CPF e endereço só quando a operação pede (nota, financiamento, telecom) | `packages/banco/src/clientes.test.ts` ("o rápido salva só com nome completo e WhatsApp…", "financiamento sem e-mail; a nota pede documento e endereço…") |
| Buscar e pôr produtos | Setor 03 (`DIAGNOSTICO_ESTOQUE_LOCAL.md`) | — |
| Serviço e conserto | O conserto entra pela OS; a peça da assistência não se vende no PDV | `packages/banco/src/ordem-de-servico.test.ts` |
| Quantidade | Escolhida ao pôr o acessório (até o livre da loja). Para mudar, tira-se a linha e põe-se de novo | `vender.test.ts` ("não oferece adicionar um acessório sem quantidade livre…"); setor 03 (cenário 11) |
| Tirar item | `remover_item`, com a reserva devolvida | setor 03 (cenário 11) |
| IMEI | Pelo IMEI inteiro, o segundo IMEI ou o final | setor 03 (cenários 4, 9 e 18) |
| Preço vigente | O da loja, a campanha ou o geral; preço mudado barra a conclusão (OR007) | `catalogo-estoque.test.ts` (preço com histórico); `vendas.test.ts` |
| Desconto e aprovação | Sem política na categoria, todo desconto pede aprovação; ninguém aprova o próprio; mudar o item invalida a aprovação | `vendas.test.ts` (bloco "B — desconto e aprovação"); `e2e/venda-com-desconto-real.spec.ts` (J3-b) |
| Pagamentos e conclusão | Seção 2 | — |
| Comprovante, histórico, estoque, caixa, metas, vendedor e auditoria | A venda numerada, os pagamentos por linha, o livro do estoque, o caixa por meio, o painel por vendedor | `regressao-j3b.test.ts` (novo); `vendas-painel.test.ts`; `metas.test.ts` |

**Os testes adicionais do roteiro:**

| Caso | Prova |
|---|---|
| Venda aberta retomada, recarregar a página | A venda aberta volta pela leitura da tela (`pdv_tela`); `vender.test.ts` |
| Desconto negado e aprovação vencida | **novo** em `regressao-j3b.test.ts`: os dois não deixam concluir (OR010); sem o desconto, conclui pelo preço cheio |
| Caixa fechado | **novo** em `regressao-j3b.test.ts` (OR008); `vender.test.ts` ("concluir fica travado sem caixa aberto…") |
| Preço mudado e produto reservado por outro | `vendas.test.ts` (OR007 e OR002) |
| Clique duplo em concluir | `vendas.test.ts` e `concorrencia.test.ts` (a mesma chave: uma venda, um recebimento); **novo** no J3-b |
| Falha do banco na conclusão | Setor 03 (cenário 15): a conclusão recusada não deixa nada pela metade |
| Sem internet | `e2e/sem-rede-com-login-real.spec.ts`: o envio é segurado, a tela avisa "Sem internet agora" e, na volta, nada mudou |
| Sessão vencida | `sessao-molde-e-pdv.test.ts` ("fora do turno, com o prazo do Auth vencido ou depois de sair, a sessão não tem loja nem permissão") |
| Venda abandonada | Fica aberta até alguém cancelar; as reservas vencem e o aparelho volta (`catalogo-estoque.test.ts`, "reserva vencida libera o item para outra venda") |

O sistema só mostra a venda concluída depois da resposta do banco: a conclusão é uma função só, numa transação.

## 2. As formas de pagamento (etapa 6)

| Forma | Como entra | Situação em 04/12 |
|---|---|---|
| Dinheiro | Registro no caixa, com troco | Ligado |
| Pix direto | Registro manual, com o código do comprovante | Ligado |
| Pix pela Asaas (QR no caixa) | Automático: o worker pede o QR e a confirmação chega da Asaas | Pronto e **desligado**, à espera das chaves |
| Cartão de débito, crédito e parcelado na maquininha (PicPay, PagBank, Mercado Pago) | Registro manual, com o NSU, a maquininha, a bandeira e as parcelas (1 a 24) | Ligado; **nenhuma maquininha cadastrada** nas 11 lojas |
| Pix da PicPay e do Mercado Pago | Registro manual, com o comprovante | Ligado |
| Cartão pela Asaas (link no caixa) | Automático, pelo link | Pronto e **desligado**, à espera das chaves |
| PicPay pela API (maquininha integrada) | — | Não feito: à espera do contrato e da chave (PAY-013) |
| PayJoy e Aiva | Registro do financiamento (1 a 48 parcelas) só sobre o celular; o restante fica a receber da financeira; a entrada à parte | Ligado |
| Vale-troca | Gerado na devolução; paga outra venda até o saldo | Ligado |
| Link de pagamento | Só o do pedido pago pelo site | Ligado para o site |

Nenhum pagamento eletrônico manual confirma nada sozinho: o vendedor digita o comprovante do que a maquininha ou o banco mostrou. As formas automáticas só concluem com a confirmação do provedor.

**As 12 combinações:**

| # | Combinação | Prova |
|---:|---|---|
| 1 | Dinheiro + Pix | **novo** J3-b (com cartão); `pix-da-asaas-no-caixa.test.ts` (Pix pela Asaas e dinheiro com troco) |
| 2 | Dinheiro + cartão | `cartao-manual-pdv.test.ts` ("guarda NSU, maquininha, bandeira e juros numa venda mista…") |
| 3 | Pix + cartão | `vendas.test.ts` ("misto com cartão e Pix exige o comprovante…") |
| 4 | Dinheiro + Pix + cartão | **novo** J3-b |
| 5 | Dois cartões | **novo** em `regressao-j3b.test.ts`: PicPay e PagBank na mesma venda |
| 6 | Cartão parcelado + dinheiro | `cartao-manual-pdv.test.ts` (18 vezes e dinheiro) |
| 7 | Entrada em dinheiro + PayJoy | `vendas.test.ts` ("celular pela PayJoy em 12 parcelas, a entrada em dinheiro à parte e o chip no Pix…") |
| 8 | Entrada em Pix + PayJoy | `integridade-lote2.test.ts` (a entrada em Pix direto, PicPay e cartão: sem comprovante é recusada, com comprovante conclui) |
| 9 | Entrada em cartão + Aiva | **novo** em `regressao-j3b.test.ts` |
| 10 | Financiamento do celular + acessórios à parte | `vendas.test.ts` (o chip no Pix; "a PayJoy e a Aiva financiam só o celular…") |
| 11 | Vale-troca + diferença | `devolucao.test.ts` ("o valor vira vale; o vale paga outra venda até o saldo, com a diferença em dinheiro…") |
| 12 | Misto com desconto aprovado | **novo** J3-b |

**O J3-b no banco descartável** (`packages/banco/src/regressao-j3b.test.ts`): a capa de R$ 79,00 com R$ 5,00 de desconto aprovado pelo gerente fecha em R$ 74,00, pagos com R$ 30,00 em dinheiro, R$ 20,00 em Pix e R$ 24,00 no cartão. O teste confere:
- a gaveta com R$ 30,00 a mais;
- o Pix e o cartão lançados à parte, cada um com o seu comprovante;
- uma capa a menos, sem divergência no estoque;
- a venda no nome da vendedora;
- o painel da loja com 1 venda de R$ 74,00 e R$ 5,00 de desconto, mesmo depois do clique duplo.

A prova no site é a de 21/11 (vendas nº 9 a 11 da loja de teste). Rodar de novo lá grava uma venda e pede o sim do proprietário.

**Os cenários de erro:**

| Caso | Prova |
|---|---|
| Soma menor, excedente sem dinheiro para o troco, valor zero, valor negativo | **novo** J3-b (OR009); `vendas.test.ts` |
| Troco | Só sai do dinheiro (`vendas.test.ts`, "dinheiro com troco…") |
| Pagamento repetido e venda concluída com novo pagamento | `vendas.test.ts` ("a mesma conclusão repetida devolve o mesmo resultado sem lançar de novo; outro conteúdo com a chave é OR004") |
| Aviso do provedor repetido | `pagamento-pelo-site.test.ts` ("guardado uma vez pelo id do evento"); `picpay-cobranca-online.test.ts` |
| Confirmação atrasada, resultado desconhecido | `picpay-cobranca-online.test.ts` e `pagamento-pelo-site.test.ts`: a situação desconhecida vira divergência sem mudar nada; o envio que ficou no meio vira incerto e só o Dono pede de novo |
| Provedor fora do ar, pagamento recusado | Os mesmos arquivos: a falha volta para a fila; a recusa para de vez |
| Pagamento cancelado e venda esperando | `pix-da-asaas-no-caixa.test.ts`: com o QR esperando, a venda não conclui (OR059) |
| Estorno total | `vendas.test.ts` ("concluída: só a gerência cancela, com estorno no caixa…"); `pix-da-asaas-no-caixa.test.ts` |
| Cancelar a venda mista (o fluxo G do roteiro) | **novo** em `regressao-j3b.test.ts`: a venda do J3-b cancelada pela gerente; o dinheiro volta do caixa dela (sem dinheiro bastante, recusa); o Pix e o cartão ficam a estornar até o comprovante; a capa volta no retorno conferido; o painel mostra o cancelamento; repetir não lança nada |
| Estorno parcial | `pagamento-pelo-site.test.ts` ("o estorno parcial não passa como pago…"); `devolucao.test.ts` (devolução de parte dos itens) |

## 3. O caixa, os recebíveis e a conciliação (etapa 7)

O caixa é por pessoa e por loja (ADR-004): cada um abre o seu com o fundo de troco, e a venda só conclui no caixa aberto de quem vende, na loja do turno (OR008).

| Item do roteiro | Prova |
|---|---|
| Abertura, fundo, responsável e loja | `vendas.test.ts` ("caixa: um aberto por pessoa e loja…"); `regressao-j3b.test.ts` (o fundo no livro do caixa) |
| Suprimento e sangria | `vendas.test.ts` (a sangria não passa do dinheiro); `integridade-lote2.test.ts` |
| Dinheiro, pagamentos eletrônicos e troco | `vendas.test.ts` ("dinheiro com troco…", "misto com cartão e Pix…"); `regressao-j3b.test.ts` (cada forma num lançamento) |
| Fechamento: esperado, contado e diferença | `vendas.test.ts` (a diferença exige explicação); `apps/plataforma/src/app/caixa/caixa.test.ts` |
| Aprovação das saídas | `caixa-saida.test.ts` (a vendedora pede, o gerente ou o dono autoriza; ninguém autoriza o próprio) |
| Conferência por quem pode | `vendas.test.ts` ("caixas fecham e conferem"); o banco recusa conferir o próprio caixa |
| Recebíveis por adquirente | `recebiveis.test.ts` |
| Repasses das financeiras e taxas | `financeiras-a-receber.test.ts` (a diferença do repasse é a taxa); `repasses-atrasados.test.ts`; `extratos.test.ts` (o resumo com as taxas) |
| Estornos | `vendas.test.ts` (o estorno no caixa); `debito-do-extrato-e-estorno.test.ts` |
| Conciliação dos extratos | `extratos.test.ts`; `pagamentos-conciliacao.test.ts`; `financeiro-conciliacao.test.ts` |
| A venda mista sem receita, recebível ou saldo em dobro | `financeiro-conferencia.test.ts` ("os três lados fecham"); `regressao-j3b.test.ts` |

**O caixa aberto na Santa Cândida comercial** (leitura do banco às 14h25; nada fechado nem alterado):

- é o único caixa que essa loja já teve: aberto em 02/12 às 11h33 por uma conta com o papel de dono;
- tem só o fundo de troco de R$ 100,00, nenhuma venda, nenhum outro lançamento e nenhum pedido de saída;
- só essa conta, nessa loja, usa esse caixa. Ele não impede ninguém: cada vendedor abre o próprio caixa;
- a mesma conta tem mais 2 caixas abertos nas lojas de teste (desde 12/11 e 21/11), e uma conta de vendedor tem 1 (desde 26/11). Os quatro são os únicos caixas abertos no banco.

Fechar ou manter esse caixa é decisão do proprietário. Para fechar, a própria conta conta o dinheiro na tela do caixa e outra pessoa confere.

**O que a tela não mostrava, e passa a mostrar** (`apps/plataforma/src/app/caixa/page.tsx`, só leitura, sem mudança no banco):

1. quando o caixa abriu: um caixa esquecido aberto de outro dia parecia aberto hoje;
2. para quem confere (gerente e dono), os caixas que outras pessoas deixaram abertos na loja, com o nome, desde quando e o fundo. Antes, um caixa aberto só aparecia para quem o abriu;
3. nos caixas fechados para conferir, de quem é cada um e quando fechou. Antes, só os valores apareciam.

## 4. O que falta

1. **Maquininhas da Santa Cândida** (provedor e identificador): sem elas, o cartão entra sem a maquininha ligada à venda, e a conciliação por maquininha fica sem par.
2. **Chaves da Asaas**, para ligar o Pix e o cartão automáticos no caixa, e o **contrato e a chave da PicPay**, para o PAY-013.
3. **Mudar a quantidade no carrinho** é feito em dois passos. Um botão direto pede uma função nova no banco, ou seja, uma migration, e a autorização do proprietário.

## 5. Não conferido nesta rodada

- O comprovante impresso ou na tela com as três formas: provado no site em 21/11, não de novo hoje.
- As formas automáticas com o provedor de verdade: dependem das chaves e do sim do proprietário.
- O caixa: as mudanças da tela foram provadas com a sessão e o banco simulados (`caixa.test.ts`); no site, só depois da publicação, por quem confere caixa.
