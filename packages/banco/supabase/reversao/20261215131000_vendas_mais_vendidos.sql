-- Reversão de 20261215131000_vendas_mais_vendidos (T5a): sai só a leitura dos mais vendidos. A função só lê: desfazer
-- não perde nenhum registro. O Início mostra a peça "Mais vendidos" como indisponível quando a função não existe.
drop function if exists public.vendas_mais_vendidos(timestamptz, timestamptz, uuid, int);
