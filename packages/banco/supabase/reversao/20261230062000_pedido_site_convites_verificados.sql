-- Restaura literalmente a projeção 20261124205119, sem alterar qualquer dado.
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
    'pagamento', privado.pagamento_do_pedido_em_json(p_pedido));
$$;
revoke all on function privado.pedido_do_site_em_json(public.loja_pedidos) from public, anon, authenticated;
