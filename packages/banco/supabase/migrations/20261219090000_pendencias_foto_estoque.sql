-- ORA-CAT-011: usar a mesma pendência do catálogo mesmo se a outra cor não tiver saldo.
-- A principal de cada escopo já é a única foto em uso (fotos_uma_em_uso).
create or replace function public.estoque_lista(p_pagina int, p_por_pagina int)
returns jsonb
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
  v_unidade uuid := (select public.unidade_atual());
  v_por int := greatest(1, least(coalesce(p_por_pagina, 50), 500));
  v_total int;
  v_pagina int;
  resultado jsonb;
begin
  select count(*) into v_total
  from public.variantes v
  join public.estoque_saldos s on s.variante_id = v.id and s.unidade_id = v_unidade;
  v_pagina := least(greatest(coalesce(p_pagina, 1), 1), greatest(1, ceil(v_total::numeric / v_por)::int));
  with linhas as (
    select v.id, v.nome, v.sku, v.estoque_minimo, v.produto_id, s.quantidade, s.reservado
    from public.variantes v
    join public.estoque_saldos s on s.variante_id = v.id and s.unidade_id = v_unidade
    order by v.nome, v.id
    offset (v_pagina - 1) * v_por
    limit v_por
  )
  select jsonb_build_object(
    'total', v_total,
    'pagina', v_pagina,
    'pendencias_foto', coalesce((select jsonb_agg(jsonb_build_object('variante_id', p.variante_id) order by p.variante_id)
      from public.pendencias_de_foto() p join linhas l on l.id = p.variante_id and l.produto_id = p.produto_id), '[]'::jsonb),
    'linhas', coalesce((select jsonb_agg(jsonb_build_object('id', l.id, 'nome', l.nome, 'sku', l.sku, 'estoque_minimo', l.estoque_minimo,
      'produto_id', l.produto_id, 'quantidade', l.quantidade, 'reservado', l.reservado) order by l.nome, l.id) from linhas l), '[]'::jsonb),
    'fotos', coalesce((select jsonb_agg(jsonb_build_object('id', f.id, 'produto_id', f.produto_id, 'variante_id', f.variante_id,
      'caminho', f.caminho, 'ilustracao', f.ilustracao) order by f.id)
      from public.fotos_produto f where f.produto_id in (select l.produto_id from linhas l) and f.substituida_em is null), '[]'::jsonb)
  ) into resultado;
  return resultado;
end;
$$;
