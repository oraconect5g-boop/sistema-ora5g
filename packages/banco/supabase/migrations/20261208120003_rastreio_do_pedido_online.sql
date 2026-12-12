-- =============================================================================
-- ONLINE-004 (lote ONLINE-004, 12/12/2026): status de entrega no pedido do site.
-- Acompanhamento da entrega pelo cliente: em_preparacao, saiu_para_entrega, entregue.
--
-- A função privado.pedido_do_site_em_json devolve a situacao como a loja deixou;
-- "vencido" continua sendo computado (pedido.reservado expirado), não armazenado.
-- Nenhuma linha existente é alterada: os novos status convivem com os antigos.
-- Reversão: supabase/reversao/20261208120003_rastreio_do_pedido_online.sql
-- =============================================================================

-- 1) Ampla a constraint da situacao do pedido para incluir status de entrega
alter table public.loja_pedidos drop constraint loja_pedidos_situacao_check;
alter table public.loja_pedidos add constraint loja_pedidos_situacao_check
  check (situacao in ('reservado', 'atendido', 'cancelado', 'em_preparacao', 'saiu_para_entrega', 'entregue'));
