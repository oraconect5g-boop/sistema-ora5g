-- =============================================================================
-- FIN-007b (lote FIN-007, 12/12/2026): inadimplência de clientes (recebíveis vencidos).
-- Diferente dos repasses atrasados das financeiras (FIN-007a), aqui o CLIENTE deve
-- para a loja: contas a receber de venda parcelada ou com prazo que venceram.
--
-- A função public.inadimplencia_da_loja retorna:
--   contas abertas/parciais vencidas, faixas de atraso, totais, por loja e
--   histórico de ações de cobrança.
--
-- Reversão: supabase/reversao/20261211120001_inadimplencia_da_loja.sql
-- =============================================================================

create or replace function public.inadimplencia_da_loja(
  p_unidade uuid default null
)
returns jsonb
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
  resultado jsonb;
  hoje date := current_date;
begin
  with escopo as (
    select c.id, c.venda_id, v.unidade_id, v.numero as venda_numero,
           c.cliente_id, coalesce(p.nome, 'Cliente sem nome') as cliente_nome,
           coalesce(p.telefone, '') as cliente_telefone,
           coalesce(u.nome, 'Loja sem nome') as unidade_nome,
           c.valor_centavos, c.vencimento
    from public.conta_a_receber_cliente c
    join public.vendas v on v.id = c.venda_id
    left join public.pessoas p on p.id = c.cliente_id
    left join public.unidades u on u.id = v.unidade_id
    where p_unidade is null or v.unidade_id = p_unidade
  ),
  contas_abertas as (
    select e.*,
           greatest(0, hoje - e.vencimento) as atraso,
           case
             when e.situacao = 'aberta' and e.vencimento >= hoje then 'aberta'
             when e.situacao = 'aberta' and e.vencimento < hoje then 'aberta'
             else e.situacao
           end as situacao_loja
    from escopo e
    where e.situacao in ('aberta', 'parcial')
      and e.vencimento < hoje
  ),
  acoes as (
    select
      a.conta_id,
      a.registrado_em as quando,
      a.tipo,
      a.resumo,
      coalesce(p.nome, '') as por
    from public.cobrancas_acoes a
    join contas_abertas ca on ca.id = a.conta_id
    left join public.pessoas p on p.id = a.registrado_por
    order by a.registrado_em desc
  ),
  contas_com_acoes as (
    select
      c.id, c.venda_id, c.venda_numero, c.cliente_id, c.cliente_nome, c.cliente_telefone,
      c.unidade_id, c.unidade_nome, c.valor_centavos,
      c.vencimento::text, c.atraso, c.situacao_loja as situacao,
      coalesce(
        jsonb_agg(
          jsonb_build_object(
            'id', a.id, 'quando', a.quando::text, 'tipo', a.tipo,
            'resumo', a.resumo, 'por', a.por
          )
        ) filter (where a.conta_id is not null),
        '[]'::jsonb
      ) as acoes
    from contas_abertas c
    left join acoes a on a.conta_id = c.id
    group by c.id, c.venda_id, c.venda_numero, c.cliente_id, c.cliente_nome, c.cliente_telefone,
             c.unidade_id, c.unidade_nome, c.valor_centavos,
             c.vencimento, c.atraso, c.situacao_loja
  ),
  faixas_raw as (
    select
      case
        when atraso between 1 and 7 then 'até 7 dias'
        when atraso between 8 and 30 then '8 a 30 dias'
        when atraso between 31 and 60 then '31 a 60 dias'
        when atraso between 61 and 90 then '61 a 90 dias'
        else 'mais de 90 dias'
      end as faixa,
      count(*) as contas,
      valor_centavos as valor
    from contas_abertas
    group by 1
  ),
  faixas as (
    select
      'até 7 dias' as rotulo, 1 as minimo, 7 as maximo,
      coalesce(max(f.contas), 0) as contas, coalesce(max(f.valor), 0) as valor
    from faixas_raw f where f.faixa = 'até 7 dias'
    union all select '8 a 30 dias', 8, 30, coalesce(max(f.contas), 0), coalesce(max(f.valor), 0) from faixas_raw f where f.faixa = '8 a 30 dias'
    union all select '31 a 60 dias', 31, 60, coalesce(max(f.contas), 0), coalesce(max(f.valor), 0) from faixas_raw f where f.faixa = '31 a 60 dias'
    union all select '61 a 90 dias', 61, 90, coalesce(max(f.contas), 0), coalesce(max(f.valor), 0) from faixas_raw f where f.faixa = '61 a 90 dias'
    union all select 'mais de 90 dias', 91, null, coalesce(max(f.contas), 0), coalesce(max(f.valor), 0) from faixas_raw f where f.faixa = 'mais de 90 dias'
  ),
  por_loja as (
    select
      unidade_id, unidade_nome as nome,
      count(*) as contas,
      coalesce(sum(valor_centavos), 0) as valor,
      coalesce(max(atraso), 0) as maior_atraso
    from contas_abertas
    group by 1, 2
  ),
  totais_abertas as (
    select
      count(*) as contas,
      coalesce(sum(valor_centavos), 0) as valor_em_aberto,
      coalesce(max(atraso), 0) as maior_atraso
    from contas_abertas
  ),
  totais_gerais as (
    select
      count(*) as contas,
      coalesce(sum(valor_centavos), 0) as valor_total,
      coalesce(sum(valor_centavos), 0) as valor_em_aberto,
      coalesce(max(atraso), 0) as maior_atraso
    from escopo
  ),
  por_situacao as (
    select
      count(*) filter (where situacao_loja = 'aberta') as situacao_aberta,
      count(*) filter (where situacao_loja = 'parcial') as situacao_parcial,
      count(*) filter (where situacao_loja = 'paga') as situacao_paga,
      count(*) filter (where situacao_loja = 'cancelada') as situacao_cancelada,
      coalesce(sum(valor_centavos) filter (where situacao_loja = 'aberta'), 0) as valor_aberta,
      coalesce(sum(valor_centavos) filter (where situacao_loja = 'parcial'), 0) as valor_parcial,
      coalesce(sum(valor_centavos) filter (where situacao_loja = 'paga'), 0) as valor_paga,
      coalesce(sum(valor_centavos) filter (where situacao_loja = 'cancelada'), 0) as valor_cancelada
    from escopo
  )
  select jsonb_build_object(
    'hoje', hoje::text,
    'pode_registrar_acao', exists (
      select 1 from public.conta_a_receber_cliente c2
      join public.vendas v2 on v2.id = c2.venda_id
      where c2.id in (select c3.id from contas_abertas c3)
        and public.tem_permissao('cobranca.registrar', v2.unidade_id)
    ),
    'totais', (
      select jsonb_build_object(
        'contas', coalesce(tg.contas, 0),
        'valor_total', coalesce(tg.valor_total, 0),
        'valor_em_aberto', coalesce(tg.valor_em_aberto, 0),
        'maior_atraso', coalesce(tg.maior_atraso, 0),
        'situacao_aberta', coalesce(ps.situacao_aberta, 0),
        'situacao_parcial', coalesce(ps.situacao_parcial, 0),
        'situacao_paga', coalesce(ps.situacao_paga, 0),
        'situacao_cancelada', coalesce(ps.situacao_cancelada, 0),
        'valor_aberta', coalesce(ps.valor_aberta, 0),
        'valor_parcial', coalesce(ps.valor_parcial, 0),
        'valor_paga', coalesce(ps.valor_paga, 0),
        'valor_cancelada', coalesce(ps.valor_cancelada, 0)
      )
      from totais_gerais tg, por_situacao ps
    ),
    'faixas', coalesce(
      (select jsonb_agg(to_jsonb(f) order by f.minimo) from faixas f),
      '[]'::jsonb
    ),
    'por_loja', coalesce(
      (select jsonb_agg(to_jsonb(l) order by l.valor desc) from por_loja l),
      '[]'::jsonb
    ),
    'contas', coalesce(
      (select jsonb_agg(to_jsonb(c) order by c.atraso desc, c.valor desc) from contas_com_acoes c),
      '[]'::jsonb
    )
  ) into resultado;

  return resultado;
end;
$$;

comment on function public.inadimplencia_da_loja is 'FIN-007b: inadimplência de clientes (recebíveis vencidos), faixas, totais e histórico de ações de cobrança.';
