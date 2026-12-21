-- ORA-CAT-011: restaura as consultas anteriores. Nenhuma foto ou saldo é alterado.
create or replace function public.pendencias_de_foto()
returns table (produto_id uuid, variante_id uuid, sku text, nome text, motivo text)
language sql
stable
security definer
set search_path = ''
as $$
  with visiveis as (
    select p.* from public.produtos p
    where p.ativo and p.organizacao_id in (select privado.organizacoes_do_catalogo())
  ), cores as (
    select v.produto_id, count(distinct lower(v.cor)) as quantas
    from public.variantes v where v.ativa and v.cor is not null group by v.produto_id
  )
  select p.id, null::uuid, (select min(v.sku) from public.variantes v where v.produto_id = p.id), p.nome, 'produto sem foto'
  from visiveis p
  where not exists (select 1 from public.fotos_produto f where f.produto_id = p.id and f.variante_id is null and f.substituida_em is null)
  union all
  select p.id, v.id, v.sku, v.nome, 'cor sem foto própria'
  from visiveis p
  join cores c on c.produto_id = p.id and c.quantas >= 2
  join public.variantes v on v.produto_id = p.id and v.ativa and v.cor is not null
  where not exists (select 1 from public.fotos_produto f where f.variante_id = v.id and f.substituida_em is null)
  order by 4, 3;
$$;

create or replace function public.catalogo_tela(p_produtos uuid[], p_so_pendentes boolean, p_limite int)
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  with
  limite as (select greatest(1, least(coalesce(p_limite, 200), 1000)) as n),
  pendencias as (select x.produto_id, x.variante_id, x.sku, x.nome, x.motivo from public.pendencias_de_foto() x),
  achados as (
    select p.id, p.nome, p.tipo, p.organizacao_id
    from public.produtos p
    where p.ativo
      and (p_produtos is null or p.id = any (p_produtos))
      and (not coalesce(p_so_pendentes, false) or p.id in (select pe.produto_id from pendencias pe))
    order by p.nome, p.id
    limit (select n + 1 from limite)
  ),
  lista as (select a.* from achados a order by a.nome, a.id limit (select n from limite)),
  variantes as (
    select v.id, v.produto_id, v.sku, v.nome, v.cor
    from public.variantes v
    where v.ativa and v.produto_id in (select l.id from lista l)
  )
  select jsonb_build_object(
    'pendencias', coalesce((select jsonb_agg(jsonb_build_object('produto_id', pe.produto_id, 'variante_id', pe.variante_id,
      'sku', pe.sku, 'nome', pe.nome, 'motivo', pe.motivo) order by pe.nome, pe.sku) from pendencias pe), '[]'::jsonb),
    'produtos', coalesce((select jsonb_agg(jsonb_build_object('id', l.id, 'nome', l.nome, 'tipo', l.tipo,
      'organizacao_id', l.organizacao_id) order by l.nome, l.id) from lista l), '[]'::jsonb),
    'mais', (select count(*) from achados) > (select count(*) from lista),
    'variantes', coalesce((select jsonb_agg(jsonb_build_object('id', v.id, 'produto_id', v.produto_id, 'sku', v.sku,
      'nome', v.nome, 'cor', v.cor) order by v.sku, v.id) from variantes v), '[]'::jsonb),
    'fotos', coalesce((select jsonb_agg(jsonb_build_object('id', f.id, 'produto_id', f.produto_id, 'variante_id', f.variante_id,
      'caminho', f.caminho, 'ilustracao', f.ilustracao) order by f.id)
      from public.fotos_produto f where f.produto_id in (select l.id from lista l) and f.substituida_em is null), '[]'::jsonb),
    'saldos', coalesce((select jsonb_agg(jsonb_build_object('variante_id', s.variante_id, 'quantidade', s.quantidade,
      'reservado', s.reservado) order by s.variante_id)
      from public.estoque_saldos s
      where s.unidade_id = (select public.unidade_atual()) and s.variante_id in (select v.id from variantes v)), '[]'::jsonb)
  );
$$;
