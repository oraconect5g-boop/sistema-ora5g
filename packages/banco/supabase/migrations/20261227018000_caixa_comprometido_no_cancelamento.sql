-- =============================================================================
-- P0 (27/12): o QR do Pix e o link do cartão em "cancelando" ainda podem ser pagos na Asaas até o worker confirmar a
-- exclusão ou a desativação. O valor deles seguia fora do comprometido, e a vendedora podia pedir outro QR ou link pelo
-- mesmo valor (cobrança em dobro).
--   * privado.caixa_comprometido: passa a reter também "cancelando", nas duas listas (Pix e cartão); só isso muda. Os
--     demais estados ficam como estavam ("criando", "aguardando" e "pago" já contavam; os outros, não). O "cancelando"
--     sai quando o worker confirma a exclusão ou a desativação ("cancelado"); o pago tardio vira "pago" e segue contando.
--     Texto vigente (20261125204032) mais só isso.
--   Fora desta mudança (lacunas separadas): a criação sem ID do provedor ou interrompida por tempo, e a reconsulta do
--   link do cartão depois de desativado.
-- Reversão: supabase/reversao/<mesmo nome>.sql volta o texto vigente. Nenhum dado muda.
-- =============================================================================

create or replace function privado.caixa_comprometido(p_venda uuid)
returns bigint
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((select sum(x.valor_centavos) from public.caixa_pix x
                   where x.venda_id = p_venda and x.situacao in ('criando', 'aguardando', 'cancelando', 'pago')), 0)
       + coalesce((select sum(x.valor_centavos) from public.caixa_cartao x
                   where x.venda_id = p_venda and x.situacao in ('criando', 'aguardando', 'cancelando', 'pago')), 0)
       + coalesce((select pg.valor_centavos from public.loja_pagamentos pg
                   where pg.pedido_id in (select p.id from public.loja_pedidos p where p.venda_id = p_venda) and pg.situacao = 'pago'), 0);
$$;
revoke all on function privado.caixa_comprometido(uuid) from public, anon, authenticated;
