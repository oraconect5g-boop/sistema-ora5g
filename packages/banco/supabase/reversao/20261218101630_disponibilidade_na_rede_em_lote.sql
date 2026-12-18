-- Reversão de 20261215110000_disponibilidade_na_rede_em_lote (T3a): tira a leitura da rede em lote. Nenhum dado muda. Antes,
-- volte a plataforma para a versão anterior ao T3a, ou deixe como está: a busca do Vender e a lista do Estoque tratam a
-- função ausente e seguem sem a parte da rede.
drop function if exists public.disponibilidade_na_rede_em_lote(uuid[]);
