# Supabase ora5g-dev (qgnbeuugklzzcevdzrvg) — leitura de 05/12/2026 ~09:58 BRT (now() = 2026-12-05 12:58 UTC)
Só SELECT pelo conector do Supabase; nenhuma escrita. Postgres 17.11, sa-east-1, ACTIVE_HEALTHY.

## Esquema
- public: 122 tabelas, 0 views, 429 funções (394 SECURITY DEFINER, 0 sem search_path), 202 triggers, 117 políticas, 1.626 colunas, 400 FKs, 144 UNIQUE.
- privado: 54 tabelas (avisos, cliente_dados, connect_segredos, integracoes_chaves, ia_*, whatsapp_*, marketplace_*, picpay_*, rotinas...).
- RLS ligada em 122/122 de public; 5 com RLS e sem política (acesso só por função): assinatura_cobrancas, assinaturas, loja_devolucao_unidades, pedido_compra_itens, pedidos_compra.
- Funções de public executáveis por anon: 22 (todas SECURITY DEFINER): avisos_a_enviar, avisos_resultado, erros_do_servidor_relatar, loja_arrependimento_consultar, loja_arrependimento_pedir, loja_feed_produtos, loja_medicao_consentir, loja_medicao_registrar, loja_pagamento_disponivel, loja_pagamento_pedir, loja_pagamento_pedir_picpay, loja_pedido_consultar, loja_pedir, loja_picpay_disponivel, loja_produto, loja_reservar, loja_vitrine, marketplace_aviso_receber, pagamento_aviso_receber, picpay_aviso_receber, saude_do_banco, whatsapp_aviso_receber. Executáveis por authenticated: 326.
- Buckets de storage: 5.

## Migrations
- Repositório em 56a17da: 172 arquivos; schema_migrations: 172; diferença nos dois sentidos: nenhuma. Última: 20261204170000_lojas_cadastro_comercial.

## pg_cron (3 jobs, ativos, 0 falhas em 7 dias)
- ora5g-reservas-vencidas */5 * * * * → privado.rodar_rotina('reservas_vencidas'); última 12:55 UTC succeeded
- ora5g-limpeza-dos-registros 30 6 * * * → privado.rodar_rotina('limpeza_dos_registros'); última 06:30 UTC succeeded
- ora5g-alertas-das-filas */10 * * * * → privado.rodar_rotina('alertas_das_filas'); última 12:50 UTC succeeded

## Volumes (pg_stat_user_tables.n_live_tup; estimativa)
auditoria 13.543 · produtos 2.278 · variantes 2.288 · precos 2.286 · fotos_produto 2.270 · estoque_saldos 2.784 · estoque_movimentos 3.139 · estoque_carga_linhas 2.870 · itens_serializados 301 · connect_chips_nogle 648 · connect_referencias 780 · connect_leituras_nogle 319 · connect_eventos 179 · vendas 29 · venda_itens 26 · venda_pagamentos 38 · caixas 15 · caixa_movimentos 65 · clientes 1 · transferencias 21 · loja_pedidos 0 · loja_reservas 0 · loja_pagamentos 0 · caixa_pix 0 · caixa_cartao 0 · assinaturas 0 · extratos 0 · whatsapp_envios 0 · marketplace_pedidos 0 · notas_pedidos 3 · ordens_servico 3 · metas 2 · vinculos 6 · perfis_usuario 6 · unidades 15.

## Agregados (contagem exata)
- unidades: loja_fisica ativa 13 (2 com CNPJ próprio; as outras pela unidade emissora/referência), assistencia 1, excecao 1.
- vendas: concluida 22, cancelada 5, rascunho 2 (todas 12/11–27/11, lojas físicas ativas).
- venda_pagamentos: dinheiro confirmado 22 / estornado 2; pix_direto 4 / 2 estornados; cartao_picpay 5; payjoy 1; cartao_mercado_pago 1; pix_mercado_pago 1.
- caixas: 4 abertos (abertos entre 12/11 e 02/12), 11 conferidos (19–21/11).
- estoque_reservas: pdv consumida 21, pdv liberada 7, transferencia consumida 29; 0 ativas vencidas.
- contas_a_receber: payjoy recebida 1.
- notas_pedidos: venda aprovada 1, cancelada 2; nenhuma com modelo preenchido (sem emissão real).
- connect_acoes: 0 linhas.

## As 6 recargas (connect_operacoes) — confirmadas
| nº | criada (BRT) | unidade (código) | situação | pagamento | face | consultas | próxima consulta | eventos |
|---|---|---|---|---|---|---|---|---|
| 1 | 29/11 14:04 | loja-agua-verde | aguardando_operadora | LINK | R$ 49,90 | 35 | 05/12 15:16 | 38 |
| 2 | 29/11 14:07 | loja-agua-verde | aguardando_operadora | LINK | R$ 54,90 | 35 | 05/12 15:17 | 38 |
| 3 | 29/11 14:13 | loja-agua-verde | aguardando_operadora | LINK | R$ 49,90 | 35 | 05/12 15:23 | 38 |
| 4 | 02/12 11:32 | loja-santa-candida | aguardando_operadora | LINK | R$ 54,90 | 23 | 05/12 12:33 | 26 |
| 5 | 03/12 16:21 | loja-santa-candida | aguardando_operadora | LINK | R$ 54,90 | 18 | 05/12 11:17 | 21 |
| 6 | 04/12 13:40 | santa-candida | aguardando_operadora | LINK | R$ 54,90 | 15 | 05/12 14:31 | 18 |
Todas: enviadas à Nogle (id_externo presente), link de pagamento presente, sem Pix copia-e-cola, sem documento mascarado, sem venda vinculada, recebido_na_loja nulo, pagamento_confirmado_em nulo. Nenhuma ativação ou portabilidade registrada. O worker segue reconsultando (proxima_consulta_em no futuro).
