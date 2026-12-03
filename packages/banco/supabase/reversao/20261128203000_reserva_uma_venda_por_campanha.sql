-- Restaura a leitura anterior, sem alterar reservas, vendas ou conciliações.
create or replace function public.reservas_do_site_painel(p_inicio timestamptz, p_fim timestamptz, p_unidade uuid default null)
returns jsonb
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
  resultado jsonb;
begin
  if p_inicio is null or p_fim is null or p_fim <= p_inicio or p_fim - p_inicio > interval '400 days' then
    raise exception 'Período inválido: o fim vem depois do início e o período tem no máximo 400 dias' using errcode = '22023';
  end if;
  with
  reservas as (
    select coalesce(r.origem, 'sem_registro') as origem, r.utm_source as fonte, r.utm_campaign as campanha,
      r.situacao, r.expira_em, r.venda_id
    from public.loja_reservas r
    where r.criada_em >= p_inicio and r.criada_em < p_fim and (p_unidade is null or r.unidade_id = p_unidade)
  ),
  vendas as (
    select v.id, v.vendedor_id, v.total_centavos
    from public.vendas v
    where v.id in (select x.venda_id from reservas x where x.venda_id is not null) and v.situacao = 'concluida'
  ),
  por_origem as (
    select x.origem, x.fonte, x.campanha,
      count(*) as reservas,
      count(*) filter (where x.situacao = 'atendida') as atendidas,
      count(*) filter (where x.situacao = 'cancelada') as canceladas,
      count(*) filter (where x.situacao = 'ativa' and x.expira_em <= now()) as vencidas,
      count(v.id) as vendas,
      coalesce(sum(v.total_centavos), 0) as vendas_centavos
    from reservas x left join vendas v on v.id = x.venda_id
    group by x.origem, x.fonte, x.campanha
  ),
  por_vendedor as (
    select v.vendedor_id, count(*) as vendas, coalesce(sum(v.total_centavos), 0) as vendas_centavos
    from vendas v
    group by v.vendedor_id
  )
  select jsonb_build_object(
    'origens', coalesce((
      select jsonb_agg(jsonb_build_object('origem', o.origem, 'fonte', o.fonte, 'campanha', o.campanha, 'reservas', o.reservas,
        'atendidas', o.atendidas, 'canceladas', o.canceladas, 'vencidas', o.vencidas, 'vendas', o.vendas, 'vendas_centavos', o.vendas_centavos)
        order by o.reservas desc, o.origem, o.fonte nulls first, o.campanha nulls first)
      from por_origem o), '[]'::jsonb),
    'vendedores', coalesce((
      select jsonb_agg(jsonb_build_object('vendedor_id', p.vendedor_id, 'vendas', p.vendas, 'vendas_centavos', p.vendas_centavos)
        order by p.vendas_centavos desc, p.vendedor_id)
      from por_vendedor p), '[]'::jsonb))
  into resultado;
  return resultado;
end;
$$;
