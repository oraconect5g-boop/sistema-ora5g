-- ORA-QUAL-002. Apenas metadados das tabelas privadas. Preserva RLS, privilégios e dados.
comment on table privado.pix_adesoes_teste is 'Acesso só por funções. Pedidos manuais do sandbox Asaas. A gerência só consulta a loja do turno.';
comment on table privado.pix_carteira_tentativas is 'Acesso só por funções. Uso exclusivo do processamento financeiro. Sem QR, chave ou baixa automática.';
comment on table privado.pix_carteira_conferencias is 'Acesso só por funções. Última consulta por pagamento. Não constitui baixa ou lançamento de caixa.';
