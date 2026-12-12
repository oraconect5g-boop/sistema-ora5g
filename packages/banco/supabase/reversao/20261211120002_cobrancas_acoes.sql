-- Reversão de 20261211120002_cobrancas_acoes.sql
drop function if exists public.registrar_acao_cobranca(uuid, text, text);
drop table if exists public.cobrancas_acoes;
