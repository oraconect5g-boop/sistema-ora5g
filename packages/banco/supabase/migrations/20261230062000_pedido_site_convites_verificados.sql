-- J09: projeção aditiva, somente leitura. Um convite a pagar ou retirar exige todas as
-- reservas válidas (uma por unidade do carrinho) e nenhum pagamento em conferência.
-- Não altera situação, vencimento, estoque, cobrança ou o par público de consulta.
-- Não expõe a divergência interna, só o booleano. O pagamento confirmado continua fato.
create or replace function privado.pedido_do_site_em_json(p_pedido public.loja_pedidos)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'codigo', p_pedido.codigo,
    'situacao', case when p_pedido.situacao = 'reservado' and p_pedido.expira_em <= now() then 'vencido' else p_pedido.situacao end,
    'expira_em', p_pedido.expira_em, 'total_centavos', p_pedido.total_centavos, 'unidades', p_pedido.unidades,
    'itens', (select coalesce(jsonb_agg(jsonb_build_object(
                'produto', (select p.nome from public.variantes v join public.produtos p on p.id = v.produto_id where v.id = r.variante_id),
                'variacao', (select v.nome from public.variantes v where v.id = r.variante_id),
                'preco_centavos', r.preco_centavos) order by r.numero), '[]'::jsonb)
              from public.loja_reservas r where r.pedido_id = p_pedido.id),
    'loja', (select jsonb_build_object('nome', u.nome, 'endereco', coalesce(privado.endereco_da_loja(u.id), u.endereco), 'cidade', u.cidade)
             from public.unidades u where u.id = p_pedido.unidade_id),
    'convites_verificados', (
      p_pedido.situacao = 'reservado' and p_pedido.expira_em > now()
      and (select count(*) = p_pedido.unidades
               and count(distinct r.estoque_reserva_id) = p_pedido.unidades
               and count(*) filter (where
                 r.organizacao_id = p_pedido.organizacao_id and r.unidade_id = p_pedido.unidade_id
                 and r.situacao = 'ativa' and r.expira_em > now()
                 and er.organizacao_id = r.organizacao_id and er.unidade_id = r.unidade_id
                 and er.variante_id = r.variante_id and er.item_serializado_id is not distinct from r.item_serializado_id
                 and er.origem = 'online' and er.quantidade = 1 and er.situacao = 'ativa' and er.expira_em > now()
               ) = p_pedido.unidades
           from public.loja_reservas r left join public.estoque_reservas er on er.id = r.estoque_reserva_id
           where r.pedido_id = p_pedido.id)
      and not exists (select 1 from public.loja_pagamentos pg where pg.pedido_id = p_pedido.id
        and (pg.organizacao_id is distinct from p_pedido.organizacao_id
          or pg.unidade_id is distinct from p_pedido.unidade_id
          or pg.valor_centavos is distinct from p_pedido.total_centavos
          or pg.divergencia is not null or pg.estorno_situacao is not null or pg.estornado_centavos > 0
          or pg.situacao in ('falhou', 'cancelado', 'estornado')))),
    'pagamento', privado.pagamento_do_pedido_em_json(p_pedido));
$$;
revoke all on function privado.pedido_do_site_em_json(public.loja_pedidos) from public, anon, authenticated;
