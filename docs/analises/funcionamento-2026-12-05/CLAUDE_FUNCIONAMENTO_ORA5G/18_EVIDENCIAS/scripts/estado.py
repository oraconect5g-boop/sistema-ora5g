"""Gera 04_WORKERS.csv e 05_ESTADO_POR_MODULO.csv. As classes e as evidências foram escritas à mão a partir das
consultas de 05/12 (uso-das-tabelas, filas, logs, crontab); os números de funções vêm do 03."""
import csv,sys
CAB='# SHA 56a17da (main = versão servida) · ambiente: Ora Dev + Supabase ora5g-dev (só leitura) · data 05/12/2026 · fonte: '
def rows(f):
    with open(f) as h: return list(csv.DictReader([l for l in h if not l.startswith('#')]))
uso={r['funcao']:int(r['chamadas_no_banco_desde_0711']) for r in rows('03_MAPA_DAS_FUNCOES_DO_BANCO.csv') if r['esquema']=='public'}
W=[ # worker, prefixos das funções, agendamento, script, o que faz, estado, evidência, o que falta
 ('executar-avisos.ts',('avisos_','erros_do_servidor_relatar'),'crontab: a cada minuto','worker-avisos.sh','avisos no celular (push) e relato dos erros do site','Funciona','log: 1 aviso entregue por dia, 0 falhas; 1 falha em 05/12 19:23 UTC (relato dos erros: tempo esgotado no banco)','investigar o tempo esgotado do relato'),
 ('executar-identidade.ts',('identidade_',),'crontab: a cada minuto','worker-identidade.sh','convites de usuário e bloqueios de acesso','Funciona','log: 0 falhas nas últimas rodadas; 5 convites vinculados (18–21/11); 64 linhas com erro no log inteiro','nada'),
 ('executar-connect.ts',('connect_worker_',),'crontab: 6 linhas (envio e consulta a cada minuto; estoque de chips a cada 30 min; listas às 6h; transferências; consultas; ações)','worker-connect.sh','fala com a Nogle: ativação, recarga, portabilidade, estoque de chips, consultas, ações','Funciona em parte','leitura do estoque: nº 341, 18 PDVs, 0 falhas; envio: 0 aceitas; 6 recargas presas em "aguardando operadora" (29/11 a 04/12); 46–48 divergências de chips','regra de saída para recarga não paga; tratar as divergências'),
 ('executar-pagamentos.ts',('pagamento_a','pagamento_c','pagamento_l','pagamentos_a_','caixa_pix_a_','caixa_pix_c','caixa_pix_q','caixa_pix_s','caixa_cartao_a_','caixa_cartao_c','caixa_cartao_l','caixa_cartao_s','assinatura_c','assinatura_l','assinaturas_a_'),'NÃO agendado','worker-pagamentos.sh (existe)','Pix, cartão e assinatura pela Asaas (site e caixa)','Parado','sem log; chave ASAAS_API_KEY gravada na central em 04/12; pagamento pelo site ligado=false','o sim do proprietário para pôr no crontab e a prova com a chave de teste'),
 ('executar-picpay.ts',('picpay_',),'NÃO agendado','worker-picpay.sh (existe)','Pix da PicPay na loja online','Parado','sem log; configuração pronta=false','contrato e chave da PicPay'),
 ('executar-whatsapp.ts',('whatsapp_worker_','whatsapp_aviso'),'NÃO agendado','worker-whatsapp.sh (existe)','WhatsApp oficial (Meta): mensagens e modelos','Parado','sem log; 0 números, 0 conversas, 0 mensagens','conta e aprovação na Meta'),
 ('executar-marketplaces.ts',('marketplace_worker_',),'NÃO agendado','não existe script de agendamento','Mercado Livre e TikTok Shop: pedidos, anúncios, avisos','Parado','0 contas, 0 pedidos, 0 avisos','contas nos canais; escrever o script de agendamento'),
 ('executar-medicao.ts',('medicao_',),'NÃO agendado','não existe script de agendamento','envio de eventos à Meta e ao Google','Parado','0 eventos, 0 consentimentos','contas de anúncio; script de agendamento'),
 ('executar-ia.ts',('ia_worker_',),'NÃO agendado','não existe script de agendamento','sugestões e análises pela API da Claude','Parado','0 pedidos, 0 chamadas','chave da Anthropic, orçamento, script de agendamento'),
 ('executar-devolucoes.ts',('devolucao_estorno',),'NÃO agendado','não existe script de agendamento','estorno na Asaas das devoluções do site','Parado','0 devoluções do site','depende do worker de pagamentos; script de agendamento'),
 ('executar-integracoes.ts',('integracoes_relatar',),'NÃO agendado','não existe script de agendamento','testa as chaves da central e relata a situação','Parado','0 relatos gravados','script de agendamento'),
]
with open('04_WORKERS.csv','w',newline='') as h:
    h.write(CAB+'apps/worker/src, crontab do usuário dev, ~/homologacao/logs, deploy/homologacao, pg_stat_statements\n')
    w=csv.writer(h); w.writerow(['worker','o_que_faz','agendamento','script_de_agendamento','funcoes_do_banco','funcoes_ja_chamadas','chamadas_desde_0711','estado','evidencia','o_que_falta'])
    for n,ps,ag,sc,faz,est,evid,falta in W:
        fs=[f for f in uso if f.startswith(ps)]
        w.writerow([n,faz,ag,sc,len(fs),sum(1 for f in fs if uso[f]>0),sum(uso[f] for f in fs),est,evid,falta])
M=[ # módulo, telas, estado, uso real no banco, o que não funciona ou está parado, evidência
 ('Acesso e sessão','/entrar, /escolher-loja, /conta','Funciona','792 sessões (47 em 7 dias); 6 usuários; 2º fator não exigido (pausa)','2.070 recusas "limite de pedidos" do login no log do site (sem data; 0 nas últimas 24 h)','contexto_sessao; plataforma.log; edge_logs'),
 ('Início e pendências','/inicio, /api/pendencias','Funciona, lento','pendencias_da_loja: 2.549 chamadas','média 329 ms, pico 7,3 s; o Início puxa margem_por_vendedor (média 944 ms)','pg_stat_statements'),
 ('Venda no balcão (PDV)','/vender','Funciona em teste; sem uso desde 27/11','29 vendas: 22 concluídas, 5 canceladas, 2 rascunhos','nenhuma venda há 8 dias; 2 rascunhos abertos (16/11 e 26/11); Pix e cartão da Asaas no caixa nunca usados (0 linhas)','vendas; caixa_pix; caixa_cartao'),
 ('Caixa','/caixa','Funciona em teste','15 caixas: 11 conferidos, 4 abertos','4 caixas abertos, o mais antigo de 12/11; último movimento em 02/12','caixas; caixa_movimentos'),
 ('Desconto e aprovação','/aprovacoes','Funciona em teste','4 aprovações em 21/11','sem uso depois de 21/11; piso do PDV não existe na main','aprovacoes_desconto'),
 ('Vendas, devolução e estorno','/vendas, /vendas/[id]','Funciona em teste','2 devoluções e 2 estornos confirmados em 21/11','vale-troca nunca usado (0 linhas); anexos 0','venda_devolucoes; estornos_externos; vales_troca'),
 ('Clientes e LGPD','/clientes…','Quase sem uso','1 cliente; 0 consentimentos','cadastro e consentimento nunca exercitados no banco de verdade além de 1 registro','clientes; cliente_consentimentos'),
 ('Funil e agenda','/crm…','Funciona em teste','3 oportunidades, 3 atividades (21/11)','sem uso depois de 21/11','oportunidades; atividades'),
 ('Conversas do WhatsApp','/atendimento…','Parado','0 números, 0 conversas, 0 mensagens','worker não agendado; depende da conta na Meta; 54 das 60 funções das telas nunca foram chamadas','whatsapp_*; 04_WORKERS'),
 ('Assistente de IA','/ia','Parado','0 pedidos, 0 chamadas','sem chave, sem worker agendado','ia_*'),
 ('Estoque','/estoque…','Funciona, lento','2.784 saldos; 3.139 movimentos (último 04/12)','estoque_painel: média 587 ms, pico 6,5 s, 2 erros 500 em 05/12','estoque_*; edge_logs'),
 ('Carga do estoque e importação da Rein','/estoque/carga, /produtos/importar','Funciona','12 cargas e 2 importações (até 24/11)','importacao_aplicar leva 1,4 s em média (3 chamadas)','estoque_cargas; importacoes'),
 ('Inventário','/estoque/inventario','Funciona em teste','2 inventários aprovados (21/11)','sem uso depois','inventarios'),
 ('Transferências','/transferencias…','Funciona em teste','21 transferências (18 recebidas, 3 com divergência); 1 remessa','última em 23/11','transferencias'),
 ('Catálogo, produtos e preços','/catalogo, /produtos…','Funciona','2.278 produtos, 2.288 variações, 2.269 fotos','sem mudança desde 25/11','produtos; fotos_produto'),
 ('Financeiro, relatórios, metas, resultado, previsão','/financeiro, /relatorios…, /metas…, /resultado, /previsao','Funciona, lento e com erro 500 sob carga','painéis chamados milhares de vezes','médias de 0,4 a 1,1 s com só 29 vendas no banco; picos de 6 a 8 s; 11 erros 500 por tempo esgotado em 24 h (financeiro_painel, vendas_painel, metas_lojas, estoque_painel, margem_por_vendedor, notas_conciliacao)','pg_stat_statements; edge_logs; postgres_logs'),
 ('Bônus e fechamento','/metas/bonus, /metas/fechamento','Parado','0 regras, 0 fechamentos','nunca usado; depende de decisão das regras','bonus_*'),
 ('Contas a pagar','/contas-a-pagar','Funciona em teste','2 contas (21/11)','anexos 0','contas_a_pagar'),
 ('Pagamentos: conciliação, extratos, contas bancárias, depósitos, maquininhas, recebíveis','/pagamentos/…','Parado (quase sem uso)','0 extratos, 0 contas bancárias, 0 depósitos, 1 maquininha','o OFX nunca foi importado no banco de verdade; 44 das 61 funções das telas nunca foram chamadas','extratos; contas_bancarias; maquininha_depositos'),
 ('Financeiras (PayJoy, Aiva)','/pagamentos/financeiras','Funciona em teste','1 conta a receber recebida (21/11); 0 repasses parciais','repasse parcial (#111) nunca usado no banco','contas_a_receber; repasses_das_financeiras'),
 ('Notas (pedido, aprovação, registro)','/notas…','Parado na emissão','3 pedidos: 1 aprovado (28/11), 2 cancelados','a nota aprovada não foi emitida: a emissão é fora do sistema; 0 documentos anexados','notas_pedidos; notas_documentos'),
 ('Assistência técnica','/assistencia…','Funciona em teste','3 OS entregues (21/11)','fotos e peças nunca usadas (0 linhas)','ordens_servico; os_fotos; os_pecas'),
 ('Ora Connect','/connect…','Funciona em parte','780 referências e 636 chips lidos da Nogle (hoje); 21 consultas (até 26/11); 6 operações','6 recargas presas em "aguardando operadora" (29/11 a 04/12), sem estado de saída; 0 ações, 0 transferências de chips, 0 conciliações; 46–48 divergências de chips','connect_*; worker-connect.log'),
 ('Loja online (vitrine e produto)','/, /loja, /loja/[produto]','Funciona a leitura','loja_vitrine 461 e loja_produto 1.401 chamadas','/loja leva 2,15 s para responder; nenhuma reserva e nenhum pedido no banco (0 linhas)','get-publico-05dez.tsv; loja_reservas; loja_pedidos'),
 ('Pedido, pagamento e retirada do site','/loja/carrinho, /loja/pedido, /reservas-do-site…','Parado','0 pedidos, 0 pagamentos, 0 devoluções do site','pagamento pelo site desligado; worker de pagamentos não agendado; 11 das 12 funções das telas de reservas nunca foram chamadas','loja_*; privado.pagamento_pelo_site'),
 ('Marketplaces, anúncios e medição','/relatorios/marketplaces…, /relatorios/anuncios, feeds','Parado','0 contas, 0 pedidos, 0 importações','feeds respondem 404 (desligados); webhooks nunca receberam nada; workers sem agendamento','marketplace_*; get-publico-05dez.tsv'),
 ('Central de integrações','/integracoes','Funciona','1 chave gravada (Asaas, 04/12)','as demais integrações sem chave','privado.integracoes_chaves'),
 ('Equipe e lojas','/equipe, /lojas','Funciona','15 unidades; 5 convites vinculados','sem mudança desde 21/11','unidades; convites'),
 ('Auditoria','/auditoria','Funciona','13.543 registros (80 em 7 dias)','—','auditoria'),
 ('Operação, saúde e rotinas do banco','/operacao, /saude','Funciona','3 rotinas do banco, 3.031 execuções em 7 dias, todas ok','/saude/erros responde 404 sem a senha (esperado)','privado.rotinas_execucoes; cron.job'),
 ('Pedidos de compra','/estoque/pedidos','Parado','0 pedidos','nunca usado','pedidos_compra'),
 ('Demonstração','/demo (19 telas)','Desligada de propósito','—','responde 404 desde 30/11 por ordem do proprietário; as telas continuam no código','get-publico-05dez.tsv; memória do projeto'),
]
with open('05_ESTADO_POR_MODULO.csv','w',newline='') as h:
    h.write(CAB+'contagem e última data de cada tabela, filas por situação, pg_stat_statements, edge_logs e postgres_logs (24 h), logs do servidor, GET público\n')
    w=csv.writer(h); w.writerow(['modulo','telas','estado','uso_real_no_banco','o_que_nao_funciona_ou_esta_parado','evidencia'])
    w.writerows(M)
import collections; print(collections.Counter(m[2].split(',')[0].split(';')[0].split(' (')[0] for m in M), len(M))
