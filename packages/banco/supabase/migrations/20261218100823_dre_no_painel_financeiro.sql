-- =============================================================================
-- FIN-002 (lote FIN-002 do KPA, 12/12/2026; corrigido na versão única de 15/12/2026): a DRE (demonstração do resultado)
-- no painel financeiro. public.financeiro_painel parte da versão em vigor (20261126223000_repasses_parciais_das_financeiras)
-- e ganha a chave "dre": receita líquida, CMV (custo das mercadorias vendidas, de public.venda_itens_custos) e os itens
-- vendidos sem custo gravado, do período e da loja escolhidos.
-- D-037: a DRE só para o dono (resultado.ver), no banco e na tela; para os outros a chave vem nula. A saída autorizada
-- da gaveta não entra como despesa: a DRE do painel para no lucro bruto, e as despesas e o lucro do mês ficam no
-- resultado do mês. O resto do painel não muda; a função continua com as regras de leitura de quem chama.
-- Reversão: supabase/reversao/<mesmo nome>.sql (volta a versão de 20261126223000).
-- =============================================================================

create or replace function public.financeiro_painel(
  p_inicio timestamptz,
  p_fim timestamptz,
  p_unidade uuid default null,
  p_por_hora boolean default false
)
returns jsonb
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
  resultado jsonb;
  -- FIN-002: a organização da loja do turno e se quem chama vê a DRE dela.
  v_org uuid := (select u.organizacao_id from public.unidades u where u.id = (select public.unidade_atual()));
  v_ve_dre boolean;
begin
  if p_inicio is null or p_fim is null or p_fim <= p_inicio or p_fim - p_inicio > interval '400 days' then
    raise exception 'Período inválido: o fim vem depois do início e o período tem no máximo 400 dias' using errcode = '22023';
  end if;
  -- FIN-002 (D-037): a DRE só para quem vê o resultado (resultado.ver, só do dono), com as partes que ela lê (as vendas e
  -- o custo) também na organização inteira: sem uma delas, a regra de leitura esconderia parte dos números. Quem não
  -- tem recebe a DRE nula; o resto do painel segue igual para todos.
  v_ve_dre := v_org is not null and not exists (
    select 1 from unnest(array['resultado.ver', 'venda.ver_todas', 'custo.ver']) as p (codigo)
    where v_org not in (select privado.organizacoes_com_permissao(p.codigo)));

  with
  escopo as (
    select v.id, v.organizacao_id, v.situacao, v.total_centavos, v.troco_centavos, v.concluida_em, v.cancelada_em
    from public.vendas v
    where p_unidade is null or v.unidade_id = p_unidade
  ),
  fatos as (
    select e.concluida_em as quando, 'concluida' as tipo, e.total_centavos as valor
    from escopo e
    where e.concluida_em >= p_inicio and e.concluida_em < p_fim
    union all
    select e.cancelada_em, 'cancelada', e.total_centavos
    from escopo e
    where e.situacao = 'cancelada' and e.concluida_em is not null and e.cancelada_em >= p_inicio and e.cancelada_em < p_fim
    union all
    select d.criado_em, 'devolucao', d.valor_centavos
    from public.venda_devolucoes d
    where d.venda_id in (select e.id from escopo e) and d.criado_em >= p_inicio and d.criado_em < p_fim
  ),
  periodos as (
    select
      to_char(date_trunc(case when p_por_hora then 'hour' else 'day' end, f.quando at time zone 'America/Sao_Paulo'),
              case when p_por_hora then 'YYYY-MM-DD"T"HH24' else 'YYYY-MM-DD' end) as periodo,
      count(*) filter (where f.tipo = 'concluida') as vendas,
      coalesce(sum(f.valor) filter (where f.tipo = 'concluida'), 0) as vendido,
      count(*) filter (where f.tipo = 'cancelada') as cancelamentos,
      coalesce(sum(f.valor) filter (where f.tipo = 'cancelada'), 0) as cancelado,
      count(*) filter (where f.tipo = 'devolucao') as devolucoes,
      coalesce(sum(f.valor) filter (where f.tipo = 'devolucao'), 0) as devolvido
    from fatos f
    group by 1
  ),
  pagamentos as (
    select p.meio, p.situacao, p.meio_entrada, p.valor_centavos, p.entrada_centavos,
      p.conciliado_em, p.valor_liquido_centavos, -- G2b
      case when p.meio = 'dinheiro' and p.ordem = (
        select min(p2.ordem) from public.venda_pagamentos p2 where p2.venda_id = p.venda_id and p2.meio = 'dinheiro'
      ) then coalesce(e.troco_centavos, 0) else 0 end as troco
    from public.venda_pagamentos p
    join escopo e on e.id = p.venda_id
    where p.criado_em >= p_inicio and p.criado_em < p_fim
  ),
  pagamentos_por_meio as (
    select meio, situacao, meio_entrada, count(*) as quantidade,
      sum(valor_centavos) as valor, sum(entrada_centavos) as entrada, sum(troco) as troco,
      -- G2b: a conciliação manual do grupo (só cartão e Pix chegam a ter).
      count(*) filter (where conciliado_em is not null) as conciliados,
      coalesce(sum(valor_centavos) filter (where conciliado_em is not null), 0) as conciliado,
      coalesce(sum(valor_liquido_centavos), 0) as liquido
    from pagamentos
    group by 1, 2, 3
  ),
  reembolsos as (
    select r.meio, count(*) as quantidade, sum(r.valor_centavos) as valor
    from public.venda_devolucao_reembolsos r
    join public.venda_devolucoes d on d.id = r.devolucao_id
    where d.venda_id in (select e.id from escopo e) and d.criado_em >= p_inicio and d.criado_em < p_fim
    group by 1
  ),
  estornos as (
    select x.situacao, count(*) as quantidade, sum(x.valor_centavos) as valor
    from public.estornos_externos x
    where x.venda_id in (select e.id from escopo e) and x.solicitado_em >= p_inicio and x.solicitado_em < p_fim
    group by 1
  ),
  a_receber as (
    select c.devedor, c.situacao, count(*) as quantidade, sum(case when c.situacao = 'aberta' then c.valor_centavos - c.parcial_centavos else c.valor_centavos end) as valor
    from public.contas_a_receber c
    where c.venda_id in (select e.id from escopo e) and c.criado_em >= p_inicio and c.criado_em < p_fim
    group by 1, 2
  ),
  caixas_escopo as (
    select c.id, c.situacao, c.fechado_em, c.diferenca_centavos
    from public.caixas c
    where p_unidade is null or c.unidade_id = p_unidade
  ),
  movimentos as (
    select
      to_char(date_trunc(case when p_por_hora then 'hour' else 'day' end, m.ocorrido_em at time zone 'America/Sao_Paulo'),
              case when p_por_hora then 'YYYY-MM-DD"T"HH24' else 'YYYY-MM-DD' end) as periodo,
      m.tipo, m.meio, count(*) as quantidade, sum(m.valor_centavos) as valor
    from public.caixa_movimentos m
    where m.caixa_id in (select c.id from caixas_escopo c) and m.ocorrido_em >= p_inicio and m.ocorrido_em < p_fim
    group by 1, 2, 3
  ),
  -- FIN-002: a DRE do período, da organização da loja do turno, pelas regras do resultado do mês: a receita líquida é o
  -- vendido menos o cancelado e o devolvido; o CMV é o custo gravado nos itens vendidos menos o dos itens das vendas
  -- canceladas e o dos itens devolvidos; o item vendido sem custo gravado é contado à parte. Sem despesas: a saída
  -- autorizada da gaveta não é despesa aqui, e as despesas do mês (contas a pagar, taxas e a parte da rede) ficam no
  -- resultado do mês (/resultado).
  dre_vendas as (
    select e.id, e.total_centavos,
      coalesce(e.concluida_em >= p_inicio and e.concluida_em < p_fim, false) as vendida,
      coalesce(e.situacao = 'cancelada' and e.concluida_em is not null and e.cancelada_em >= p_inicio and e.cancelada_em < p_fim, false)
        as cancelada
    from escopo e
    where v_ve_dre and e.organizacao_id = v_org
  ),
  dre_devolucoes as (
    select d.id, d.valor_centavos
    from public.venda_devolucoes d
    where d.venda_id in (select x.id from dre_vendas x) and d.criado_em >= p_inicio and d.criado_em < p_fim
  ),
  dre as (
    select
      coalesce((select sum(x.total_centavos) from dre_vendas x where x.vendida), 0)
        - coalesce((select sum(x.total_centavos) from dre_vendas x where x.cancelada), 0)
        - coalesce((select sum(d.valor_centavos) from dre_devolucoes d), 0) as receita_liquida,
      coalesce((select sum(k.custo_unitario_centavos * i.quantidade) from dre_vendas x
          join public.venda_itens i on i.venda_id = x.id join public.venda_itens_custos k on k.item_id = i.id where x.vendida), 0)
        - coalesce((select sum(k.custo_unitario_centavos * i.quantidade) from dre_vendas x
          join public.venda_itens i on i.venda_id = x.id join public.venda_itens_custos k on k.item_id = i.id where x.cancelada), 0)
        - coalesce((select sum(k.custo_unitario_centavos * di.quantidade) from dre_devolucoes d
          join public.venda_devolucao_itens di on di.devolucao_id = d.id join public.venda_itens_custos k on k.item_id = di.venda_item_id), 0)
        as cmv,
      coalesce((select sum(i.quantidade) from dre_vendas x
          join public.venda_itens i on i.venda_id = x.id left join public.venda_itens_custos k on k.item_id = i.id
          where (x.vendida or x.cancelada) and k.item_id is null), 0)
        -- Devolução de venda anterior também exige o custo original.
        + coalesce((select sum(di.quantidade) from dre_devolucoes d
          join public.venda_devolucao_itens di on di.devolucao_id = d.id
          join public.venda_itens i on i.id = di.venda_item_id
          join dre_vendas x on x.id = i.venda_id
          left join public.venda_itens_custos k on k.item_id = i.id
          where not x.vendida and not x.cancelada and k.item_id is null), 0) as itens_sem_custo
  )
  select jsonb_build_object(
    'periodos', coalesce((select jsonb_agg(to_jsonb(x) order by x.periodo) from periodos x), '[]'::jsonb),
    'pagamentos', coalesce((select jsonb_agg(to_jsonb(x) order by x.meio, x.situacao, x.meio_entrada) from pagamentos_por_meio x), '[]'::jsonb),
    'reembolsos', coalesce((select jsonb_agg(to_jsonb(x) order by x.meio) from reembolsos x), '[]'::jsonb),
    'estornos', coalesce((select jsonb_agg(to_jsonb(x) order by x.situacao) from estornos x), '[]'::jsonb),
    'a_receber', coalesce((select jsonb_agg(to_jsonb(x) order by x.devedor, x.situacao) from a_receber x), '[]'::jsonb),
    'movimentos', coalesce((select jsonb_agg(to_jsonb(x) order by x.periodo, x.tipo, x.meio) from movimentos x), '[]'::jsonb),
    'caixas', (
      select jsonb_build_object(
        'abertos_agora', count(*) filter (where c.situacao = 'aberto'),
        'fechados', count(*) filter (where c.fechado_em >= p_inicio and c.fechado_em < p_fim),
        'conferidos', count(*) filter (where c.situacao = 'conferido' and c.fechado_em >= p_inicio and c.fechado_em < p_fim),
        'com_diferenca', count(*) filter (where c.fechado_em >= p_inicio and c.fechado_em < p_fim and c.diferenca_centavos <> 0),
        'diferenca', coalesce(sum(c.diferenca_centavos) filter (where c.fechado_em >= p_inicio and c.fechado_em < p_fim), 0),
        'diferenca_absoluta', coalesce(sum(abs(c.diferenca_centavos)) filter (where c.fechado_em >= p_inicio and c.fechado_em < p_fim), 0))
      from caixas_escopo c),
    'dre', case when v_ve_dre then (
      select jsonb_build_object('receita_liquida', d.receita_liquida, 'cmv', d.cmv, 'itens_sem_custo', d.itens_sem_custo) from dre d) end
  ) into resultado;

  return resultado;
end;
$$;
