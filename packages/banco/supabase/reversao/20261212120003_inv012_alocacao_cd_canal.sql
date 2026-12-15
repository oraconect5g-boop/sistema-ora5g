-- =============================================================================
-- Reversão de 20261212120003_inv012_alocacao_cd_canal.sql
-- (INV-012: alocação de estoque para CD e canais)
-- =============================================================================

drop function if exists public.cancelar_alocacao(uuid) cascade;
drop function if exists public.consumir_alocacao(uuid, int) cascade;
drop function if exists public.alocar_estoque(uuid, uuid, text, int, text) cascade;
drop function if exists public.saldo_alocado(uuid, uuid, text) cascade;
drop table if exists public.estoque_alocacoes cascade;
