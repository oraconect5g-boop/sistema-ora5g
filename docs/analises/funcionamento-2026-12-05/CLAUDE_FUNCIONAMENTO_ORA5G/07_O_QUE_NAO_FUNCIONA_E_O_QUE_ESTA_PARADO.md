# 07 — O que não funciona e o que está parado

- **SHA:** `56a17da` (main = versão servida) · **Ambiente:** Ora Dev + Supabase `ora5g-dev` (só leitura) · **Data:** 05/12/2026
- **Fontes:** `05_ESTADO_POR_MODULO.csv`, `04_WORKERS.csv`, `03_MAPA_DAS_FUNCOES_DO_BANCO.csv`, `18_EVIDENCIAS/banco-resultados-05dez.md`, `chamadas-por-funcao.txt`, `logs-do-servidor-05dez.txt`.
- **Como li "funciona":** uma parte só conta como funcionando se houver uso gravado no banco de verdade ou log de execução sem falha. Passar nos testes automáticos não basta.

## A. Com defeito ou funcionando mal

| # | O quê | Sintoma medido | Onde |
|---|---|---|---|
| A1 | Painéis lentos e com erro 500 | 11 erros 500 por tempo esgotado em 24 h. Médias de 0,4 a 1,1 s e picos de 6 a 8 s, com só 29 vendas no banco. | `financeiro_painel`, `vendas_painel`, `metas_lojas`, `estoque_painel`, `margem_por_vendedor`, `margem_itens`, `previsao_de_caixa`, `resultado_do_mes`, `notas_conciliacao` |
| A2 | Recargas do Connect presas | 6 recargas em "aguardando operadora", criadas de 29/11 a 04/12. O banco não tem estado de saída para recarga por link não paga. | `connect_operacoes` |
| A3 | Chips divergentes | 46 a 48 chips que a Nogle mostra e o estoque das lojas não tem, ou o contrário. Só em 05/12 o número subiu de 45 para 48. | `worker-connect.log` |
| A4 | Abas abertas quebram a cada publicação | botão falha com "ação de outra versão" até recarregar a página | `plataforma.log` |
| A5 | Relato dos erros do site falhou | 1 vez em 05/12, por tempo esgotado no banco | `worker-avisos.log` |
| A6 | Loja online lenta para abrir | `/loja` levou 2,15 s para responder (204 KB) | `get-publico-05dez.tsv` |
| A7 | Busca do PDV no celular e data de nascimento no Connect | defeitos já corrigidos no lote do piloto `9746a1e`, que ainda não foi publicado | pacote `CLAUDE_CONSOLIDACAO_ORA5G` |

## B. Parado no meio do caminho (tem dado esperando alguém)

| # | O quê | Desde |
|---|---|---|
| B1 | 4 caixas abertos | o mais antigo de 12/11 |
| B2 | 2 vendas em rascunho | 16/11 e 26/11 |
| B3 | 1 nota aprovada e não emitida | 28/11 |
| B4 | 3 transferências recebidas com divergência | 17/11 a 23/11 |
| B5 | Nenhuma venda nova | 27/11 |

## C. Construído e nunca ligado

| # | O quê | O que existe | O que falta |
|---|---|---|---|
| C1 | Pix, cartão e assinatura pela Asaas | telas, 38 funções, worker, script de agendamento, chave gravada em 04/12 | agendar o worker (sim do proprietário) e provar com a chave de teste |
| C2 | Pix da PicPay no site | 14 funções, worker, script | contrato e chave |
| C3 | WhatsApp oficial | 3 telas, 60 funções, worker, script | conta e aprovação na Meta |
| C4 | Assistente de IA | 1 tela, 18 funções, worker | chave, orçamento, script de agendamento |
| C5 | Marketplaces, anúncios, medição e feeds | 5 telas, worker, 2 webhooks, 2 feeds (404) | contas nos canais, script de agendamento |
| C6 | Estorno automático das devoluções do site | 5 funções, worker | depende do C1 |
| C7 | Teste das chaves da central | worker | script de agendamento |
| C8 | Pedido e pagamento pelo site | carrinho, pedido, reservas do site | pagamento pelo site está desligado; 0 pedidos até hoje |

Dos 11 workers, **3 rodam** (avisos, identidade, Connect), **3 têm script mas não estão agendados** (pagamentos, PicPay, WhatsApp) e **5 nem têm script de agendamento** (marketplaces, medição, IA, devoluções, integrações).

## D. Pronto, mas nunca usado no banco de verdade

Das 429 funções públicas do banco, **173 já foram chamadas** desde 07/11 e **256 nunca foram**. Das 256, 250 estão ligadas a alguma tela ou worker e 6 não têm chamador nenhum.

Módulos inteiros sem uma única linha gravada: bônus e fechamento, extratos e conciliação bancária, contas bancárias, depósitos de maquininha, vale-troca, pedidos de compra, fotos e peças da OS, consentimentos do cliente, ações e transferências de chips do Connect.

Isso não quer dizer que estão quebrados. Quer dizer que **ninguém ainda provou que funcionam com dado de verdade**: só os testes automáticos passaram por eles.

## E. Funções do banco sem chamador (candidatas a sobra)

`financeira_receber` (trocada por `financeira_registrar_repasse`), `reservar_estoque`, `liberar_reserva`, `disponibilidade_na_rede`, `catalogo_variante_por_codigo`, `unidade_atual`, `whatsapp_aviso_de_status`. A `preco_vigente` aparece na lista por limite da minha busca e precisa de conferência. Nenhuma deve ser removida sem revisão.

## F. Desligado de propósito

`/demo` (19 telas, 404 desde 30/11), os 2 feeds da loja, o segundo fator do login (pausado), a Vercel.

## Ordem sugerida para atacar

1. **A1**: os painéis lentos pioram com volume e já dão erro com o banco quase vazio.
2. **A7**: publicar o lote do piloto, que já está testado.
3. **B1 a B5 e A2**: limpar o que está parado no meio, com as decisões que faltam.
4. **D**: homologar por jornada, gravando no banco com o sim do proprietário.
5. **C**: ligar um parceiro por vez.
