-- =============================================================================
-- Reversão de 20261208120003_rastreio_do_pedido_online.sql
-- Volta a constraint da situacao do pedido para os valores anteriores.
-- =============================================================================

alter table public.loja_pedidos drop constraint loja_pedidos_situacao_check;
alter table public.loja_pedidos add constraint loja_pedidos_situacao_check
  check (situacao in ('reservado', 'atendido', 'cancelado'));
