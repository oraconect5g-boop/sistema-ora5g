-- Reverte 20261227018000: volta privado.caixa_comprometido de 20261125204032 (copiado literalmente). Nenhum dado muda.

create or replace function privado.caixa_comprometido(p_venda uuid)
returns bigint
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((select sum(x.valor_centavos) from public.caixa_pix x
                   where x.venda_id = p_venda and x.situacao in ('criando', 'aguardando', 'pago')), 0)
       + coalesce((select sum(x.valor_centavos) from public.caixa_cartao x
                   where x.venda_id = p_venda and x.situacao in ('criando', 'aguardando', 'pago')), 0)
       + coalesce((select pg.valor_centavos from public.loja_pagamentos pg
                   where pg.pedido_id in (select p.id from public.loja_pedidos p where p.venda_id = p_venda) and pg.situacao = 'pago'), 0);
$$;
revoke all on function privado.caixa_comprometido(uuid) from public, anon, authenticated;
