# Resultados das consultas ao banco (ora5g-dev, 05/12/2026, só leitura)

## Tabelas com 0 linhas (nunca usadas no banco de verdade)
public: anuncios_custos, anuncios_importacoes, assinatura_cobrancas, assinaturas, bonus_contestacoes, bonus_fechamento_linhas, bonus_fechamentos, bonus_regras, caixa_cartao, caixa_pix, cliente_consentimentos, cliente_nao_duplicados, cobrancas_de_repasse, connect_acoes, connect_conciliacao_linhas, connect_conciliacao_so_aqui, connect_conciliacoes, connect_operacoes_custos, connect_producao, connect_transferencias_chips, conta_pagar_anexos, contas_bancarias, extrato_linhas, extratos, fiscal_politicas, loja_devolucao_unidades, loja_devolucoes, loja_pagamentos, loja_pedidos, loja_reservas, maquininha_depositos, marketplace_importacoes, marketplace_pedido_itens, marketplace_pedidos, marketplace_repasses, notas_cartas_de_correcao, notas_divergencias_conferidas, notas_documentos, os_fotos, os_pecas, pedido_compra_itens, pedidos_compra, prazos_de_repasse, regioes, vales_troca, vales_troca_usos, variante_codigos_externos, venda_anexos, whatsapp_envio_eventos, whatsapp_envios.
privado: caixa_pix_imagens, connect_acoes_dados, connect_dados_envio, connect_segredos, devolucao_estornos_asaas, fotos_em_limpeza, ia_* (5), integracoes_relatos, loja_medicao_* (3), loja_pedidos_contato, loja_reservas_contato, marketplace_* (6), notas_destinatarios, pagamento_avisos, picpay_avisos, repasses_das_financeiras, whatsapp_* (12).

## Tabelas com uso (linhas · última data)
vendas 29 · 27/11 | venda_itens 26 · 27/11 | venda_pagamentos 38 · 27/11 | caixas 15 · 02/12 | caixa_movimentos 65 · 02/12 | aprovacoes_desconto 4 · 21/11 | venda_devolucoes 2 · 21/11 | estornos_externos 2 · 21/11 | clientes 1 · 21/11 | oportunidades 3 · 21/11 | estoque_saldos 2.784 · 04/12 | estoque_movimentos 3.139 · 04/12 | itens_serializados 301 · 04/12 | estoque_cargas 12 · 24/11 | importacoes 2 · 24/11 | inventarios 2 · 21/11 | transferencias 21 · 23/11 | transferencia_remessas 1 · 17/11 | produtos 2.278 · 25/11 | variantes 2.288 · 25/11 | fotos_produto 2.269 · 24/11 | precos 2.286 · 25/11 | contas_a_pagar 2 · 21/11 | contas_a_receber 1 · 21/11 | terminais 1 · 27/11 | notas_pedidos 3 · 28/11 | notas_eventos 8 · 04/12 | ordens_servico 3 · 21/11 | metas 2 · 21/11 | connect_operacoes 6 · 04/12 | connect_consultas 21 · 26/11 | connect_chips_nogle 636 · 04/12 | connect_leituras_nogle 340 · 05/12 | connect_referencias 780 · 05/12 | connect_pdvs 18 · 05/12 | connect_eventos 187 · 05/12 | unidades 15 · 17/11 | perfis_usuario 6 · 21/11 | convites 5 · 21/11 | contexto_sessao 792 · 05/12 | auditoria 13.543 · 05/12 | privado.avisos 24 · 04/12 | privado.rotinas_execucoes 7.928 · 05/12 | privado.integracoes_chaves 1 · 04/12

## Filas por situação
- connect_operacoes: 6 recargas em aguardando_operadora (criadas de 29/11 a 04/12)
- connect_consultas: 20 respondidas, 1 não encontrada (25–26/11)
- vendas: 22 concluídas, 5 canceladas, 2 rascunhos (16/11 e 26/11)
- caixas: 11 conferidos, 4 abertos (de 12/11 a 02/12)
- transferencias: 18 recebidas, 3 recebidas com divergência
- notas_pedidos: 1 aprovada (28/11), 2 canceladas
- aprovacoes_desconto: 4 aprovadas · estornos_externos: 2 confirmados · inventarios: 2 aprovados · ordens_servico: 3 entregues · convites: 5 vinculados · estoque_reservas: 50 consumidas, 7 liberadas
- rotinas do banco (7 dias): alertas_das_filas 1.008 ok · reservas_vencidas 2.016 ok · limpeza_dos_registros 7 ok · 0 falhas

## Configuração (sem segredos)
- chave gravada na central: só o nome ASAAS_API_KEY, em 04/12
- Connect: ativação, recarga e portabilidade habilitadas desde 25/11
- pagamento pelo site: ligado = false · PicPay: pronta = false · segundo fator: exigido = false
- vigia dos erros do site: 0 erros desde a publicação de 04/12; último erro em 01/12, na rota /financeiro

## Logs das últimas 24 h
- edge_logs: auth 14.707 respostas 200 (0 recusas) · rpc 53.690 respostas 200 e 11 respostas 500 (média 11 s: tempo esgotado) · storage 444 respostas 200 (média 1,4 s)
- os 11 erros 500: estoque_painel 2, financeiro_painel 2, metas_lojas 2, vendas_painel 2, notas_conciliacao 1, margem_por_vendedor 1, erros_do_servidor_relatar 1
- postgres_logs: "canceling statement due to statement timeout" em 05/12 01:51–01:53 UTC (10 vezes) e 19:23 UTC (1 vez)
