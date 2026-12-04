# Setor 03: estoque local e venda no balcão (04/12/2026)

Recorte: 04/12/2026, das 14h00 às 14h40 (Brasília). Fontes:
- o banco `ora5g-dev`, só leitura: contagens, sem preço, custo ou número de IMEI e ICCID;
- o código da `main` `6038c7f`;
- os testes do repositório.

Nenhuma operação foi feita no estoque comercial. Os cenários foram provados com dados fictícios: no banco em memória com todas as migrations e, nos testes de concorrência, num PostgreSQL 17 de verdade, com duas conexões. As duas bases são descartadas no fim.

## 1. Por onde o balcão lê, reserva, mexe e baixa o estoque

| Momento | Peça | O que garante |
|---|---|---|
| Ler a tela do PDV | `public.pdv_tela` | Caixa, venda aberta, carrinho e maquininhas numa ida só |
| Buscar | `apps/plataforma/src/lib/catalogo/busca.ts` (a mesma do catálogo e do estoque) | Nome, marca, SKU, código de barras, código de outro canal e IMEI, segundo IMEI ou ICCID completos. O aparelho e o chip achados pelo número são só os da loja do turno; as permissões do banco valem em toda leitura |
| Pôr no carrinho | `public.adicionar_item` → `public.reservar_estoque` | Reserva com prazo. Recusas: o que passa do livre (OR001), o IMEI ou ICCID já reservado ou vendido (OR002) e o de outra loja (OR003). Aparelho e chip vão um a um, pelo IMEI ou ICCID |
| Tirar do carrinho | `public.remover_item` → `privado.encerrar_reserva` | Devolve a reserva uma vez. Desliga a aprovação de desconto daquele item |
| Cancelar a venda aberta | `public.cancelar_venda` | Solta todas as reservas da venda |
| Concluir | `public.concluir_venda` | Confere a reserva (vencida = OR002), o preço (mudou = OR007) e o pagamento (OR009). Só então baixa o estoque, no livro. A mesma chave devolve a mesma venda |
| Transferir | `public.transferencia_solicitar`, `_separar`, `_enviar`, `_receber` | Reserva na origem, saída em trânsito, entrada única no destino; divergência com explicação |
| Contar | `public.inventario_abrir`, `_contar`, `_enviar`, `_decidir` | Contagem e ajuste, com a decisão de quem pode ajustar |
| Receber mercadoria | `public.estoque_registrar_entrada`, carga da Rein (`public.estoque_carga_*`) | Entrada com chave; a carga tem prévia, aplicação e volta |
| Guardar | `privado.lancar_movimento`, `public.estoque_movimentos`, `public.estoque_saldos` | O livro só aceita inserção; o saldo só muda pelo livro; `privado.divergencias_estoque()` aponta o que fugir disso |

O local DEFEITOS (`tipo = excecao`) guarda os itens com problema e não vende por nenhum caminho. O depósito também não vende (OR043). O serviço, como a recarga, não tem estoque.

## 2. Os 19 cenários do roteiro

"Novo" marca os 4 testes que este lote acrescenta em `packages/banco/src/estoque-no-balcao.test.ts`: até aqui, esses cenários só eram provados por peças separadas, e não pelo caminho do balcão.

| # | Cenário | Prova |
|---:|---|---|
| 1 | Buscar pelo nome | `apps/plataforma/src/lib/catalogo/busca.test.ts` ("pelo nome do produto traz todas as variações ativas dele"); `apps/plataforma/src/app/vender/vender.test.ts` ("por nome: acessório com quantidade, aparelho com os IMEIs livres desta loja…") |
| 2 | Buscar pelo SKU | `busca.test.ts` ("pelo SKU e pelo nome da variação"); `vender.test.ts` ("prioriza Código exato da planilha, inclusive zero inicial…") |
| 3 | Buscar pelo código de barras | `busca.test.ts` ("CAT-006: com 4 a 14 dígitos, o código de barras…" e "pelo código ativo de outro canal (CAT-009)…"); `packages/banco/src/catalogo-estoque.test.ts` ("código de barras não se repete na organização") |
| 4 | Buscar pelo IMEI | `busca.test.ts` ("o filtro acha pelo IMEI, pelo segundo IMEI e pelo ICCID…"); `vender.test.ts` ("IMEI inteiro de aparelho livre desta loja", "IMEI inteiro de aparelho reservado: aparece, mas sem botão") |
| 5 | Buscar pelo ICCID | `busca.test.ts` (o mesmo); `vender.test.ts` ("ICCID inteiro de chip livre…") |
| 6 | Pôr no carrinho o que está disponível | `packages/banco/src/vendas.test.ts` ("dinheiro com troco: estoque baixa…"); **novo** (7, 13 e 14) |
| 7 | Impedir a venda sem estoque | `catalogo-estoque.test.ts` ("acessório: reserva até o disponível e recusa o que passar"); `vender.test.ts` ("não oferece adicionar um acessório sem quantidade livre…"); **novo**: OR001 pelo `adicionar_item`, inclusive quando o livre já está no carrinho do colega |
| 8 | Impedir a venda do IMEI de outra loja | `catalogo-estoque.test.ts` ("IMEI de outra loja e item sem estoque não são reservados", OR003); `vender.test.ts` ("IMEI inteiro de aparelho de outra loja: nada encontrado…"); `autorizacao-funcoes.test.ts` (o ataque pelo IMEI da outra loja); **novo** (17) |
| 9 | Impedir a venda duplicada do mesmo IMEI | `vendas.test.ts` ("o aparelho no carrinho de um vendedor não entra no de outro…", OR002); `catalogo-estoque.test.ts` ("o mesmo IMEI não é reservado duas vezes…") |
| 10 | Reservar durante a venda | `catalogo-estoque.test.ts` (bloco "reserva durante a venda"); `estoque-painel.test.ts` ("item reservado numa venda conta em reservado e sai do disponível"); **novo** (7, 13 e 14) |
| 11 | Soltar a reserva ao tirar o item | **novo** (11): a reserva volta uma vez, tirar de novo é recusado (P0002) e o aparelho tirado vai para o carrinho do colega; `catalogo-estoque.test.ts` ("liberar devolve o item e o saldo; liberar de novo não faz nada") |
| 12 | Soltar a reserva no cancelamento | `vendas.test.ts` ("antes de concluir, cancelar libera o aparelho") |
| 13 | Baixar só na etapa certa | **novo** (7, 13 e 14): no carrinho o físico não muda e o reservado sobe; a baixa vem na conclusão |
| 14 | Conferir o saldo depois da conclusão | `vendas.test.ts` ("dinheiro com troco…"); **novo** (7, 13 e 14), com a conferência de divergências vazia |
| 15 | Recuperar de uma falha | **novo** (15): a conclusão recusada (falta pagar) não baixa nada, não solta a reserva nem lança no caixa, e a nova tentativa com a mesma chave conclui uma vez; `vendas.test.ts` ("a mesma conclusão repetida devolve o mesmo resultado…"); `concorrencia.test.ts` ("a mesma conclusão de venda enviada duas vezes ao mesmo tempo: uma venda, um recebimento"); `catalogo-estoque.test.ts` ("reserva vencida libera o item para outra venda") |
| 16 | Dois vendedores e a última unidade | `concorrencia.test.ts`, num PostgreSQL 17 de verdade com duas conexões: "último acessório disputado por dois vendedores: um reserva, o outro recebe OR001" e "o mesmo aparelho disputado por dois vendedores: um reserva, o outro recebe OR002" |
| 17 | Uma venda não mexe no estoque de outra loja | **novo** (17): a vendedora com vínculo nas duas lojas vende na A; o saldo e o aparelho da B ficam iguais, e o IMEI da B é recusado (OR003); `catalogo-estoque.test.ts` ("o saldo de cada loja é a soma do livro") |
| 18 | IMEI duplo é um aparelho só | `integridade-estoque.test.ts` ("IMEI principal de um aparelho não pode virar IMEI2 de outro", "o mesmo aparelho guarda os dois IMEIs…"); `concorrencia.test.ts` ("IMEI de um aparelho e IMEI2 de outro ao mesmo tempo: o segundo é recusado"); `vender.test.ts` ("IMEI secundário inteiro encontra o mesmo aparelho e adiciona a mesma unidade") |
| 19 | Transferência não duplica o disponível | `integridade-estoque.test.ts` ("transferência: sai da loja A em trânsito e só entra na loja B uma vez"); `transferencias.test.ts` (pedido interno de acessório e de aparelho); `concorrencia.test.ts` ("o mesmo envio de transferência em duas conexões: uma saída só no livro" e "separação de transferência e reserva de venda do mesmo aparelho…") |

Os testes de app (busca e tela de venda) usam respostas simuladas do banco: provam o que a tela pede e mostra. As regras de estoque são provadas no banco.

## 3. O estoque real da Santa Cândida comercial (04/12, 14h20)

| Tipo | Variações com saldo | Físico | Reservado | Disponível | Com preço de balcão | Com custo | Com código de barras | Itens com IMEI ou ICCID em estoque |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| Acessório | 227 | 2.018 | 0 | 2.018 | 227 | 227 | 10 | — |
| Aparelho | 8 | 10 | 0 | 10 | 8 | 8 | 0 | 10, todos com os dois IMEIs |
| Chip | 1 | 14 | 0 | 14 | 1 | 1 | 0 | 14 com ICCID |

- Nenhuma variação inativa tem saldo. Nenhuma reserva, transferência ou inventário na loja.
- O livro tem só as 251 entradas da importação (227 acessórios, 10 aparelhos e 14 chips).
- A conferência do banco (`privado.divergencias_estoque()`) não aponta nenhuma divergência na rede.
- DEFEITOS guarda 32 variações, com 272 unidades, fora da venda.
- O estoque veio da carga nº 10 do arquivo da Rein, com corte em 10/11, às 13h12, aplicada em 24/11. As 6 linhas serializadas do arquivo não foram lançadas pela carga: por regra, aparelho entra só pelo IMEI.
- Nenhum dos 10 aparelhos passou pela conferência física do IMEI na loja.

## 4. O que falta para os funcionários testarem com produto de verdade

1. **O estoque tem a foto de 10/11.** O REIN segue oficial e as vendas de lá não descontam aqui, então o saldo do Ora já não bate com a prateleira. Antes do teste com produto real, o proprietário escolhe um caminho:
   - um arquivo novo do estoque da Rein para a Santa Cândida, que a carga confere em prévia antes de aplicar e que se pode desfazer;
   - uma contagem na loja pelo inventário do sistema;
   - testar só na Santa Cândida (teste), com o estoque fictício.
2. **Código de barras.** Só 10 das 227 variações de acessório com saldo têm código de barras. Para as outras 217, ler a etiqueta não acha o produto: a busca pelo nome ou pelo SKU acha. Cadastrar os códigos é trabalho de dados (pela tela do catálogo ou pelo arquivo), sem mudar código.
3. **Conferência física dos 10 aparelhos.** A tela já existe (conferir o IMEI da própria loja). Fica para o primeiro dia do teste.

## 5. Não conferido nesta rodada

- A busca no banco real não foi rodada: o domínio não é ambiente de teste, e a tela de venda não se abre lá.
- O tempo da busca do PDV com o catálogo inteiro não foi medido.
