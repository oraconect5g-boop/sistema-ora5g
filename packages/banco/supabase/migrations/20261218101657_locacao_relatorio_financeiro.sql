-- LOC-f: leitura financeira dos registros de locação, por dia de São Paulo e loja.
-- Não é DRE, receita reconhecida, liquidação bancária ou novo movimento de caixa.
create or replace function public.locacao_relatorio_financeiro(p_inicio date,p_fim date,p_unidade uuid default null)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
  v_org uuid;
  v_lojas uuid[];
  v_resultado jsonb;
begin
  v_org:=(select u.organizacao_id from public.unidades u where u.id=(select public.unidade_atual()));
  if (select auth.uid()) is null or v_org is null then
    raise exception 'Sem permissão para relatório de locação' using errcode='42501';
  end if;
  select array_agg(u.id) into v_lojas from public.unidades u
  where u.organizacao_id=v_org and (p_unidade is null or u.id=p_unidade)
    and coalesce((select public.tem_permissao('locacao.gerir',u.id)),false);
  if v_lojas is null then raise exception 'Sem permissão para relatório de locação' using errcode='42501';end if;
  if p_inicio is null or p_fim is null or p_inicio>p_fim or p_fim-p_inicio>399
     or p_fim>privado.locacao_hoje() then
    raise exception 'Período inválido (até 400 dias, inclusive)' using errcode='22023';
  end if;
  with escopo as (
    select c.id,c.unidade_id from public.locacao_contratos c
    where c.organizacao_id=v_org and c.unidade_id=any(v_lojas)
  ), fatos as (
    -- Entrada na data informada do pagamento, inclusive quando compensada em outro dia.
    select e.unidade_id, p.tipo as grupo, a.valor_centavos as valor,
      case when r.meio='dinheiro' then a.valor_centavos else 0 end as entrada_caixa,0::bigint as saida_caixa
    from escopo e join privado.locacao_recebimentos r on r.contrato_id=e.id and r.organizacao_id=v_org
    join privado.locacao_alocacoes a on a.recebimento_id=r.id
    join public.locacao_parcelas p on p.id=a.parcela_id and p.contrato_id=e.id and p.organizacao_id=v_org
    where r.pago_em between p_inicio and p_fim
    union all
    -- Compensações manuais: o fato negativo pertence à data do registro, não à data da entrada.
    select e.unidade_id, d.tipo, r.valor_centavos,0::bigint,
      case when d.caixa_movimento_id is not null then r.valor_centavos else 0 end
    from escopo e join privado.locacao_recebimentos r on r.contrato_id=e.id and r.organizacao_id=v_org
    join privado.locacao_recebimentos_desfeitos d on d.recebimento_id=r.id
    where (d.registrado_em at time zone 'America/Sao_Paulo')::date between p_inicio and p_fim
    union all
    select e.unidade_id,'restituicao_caucao',d.valor_centavos,0::bigint,
      case when d.meio='dinheiro' then d.valor_centavos else 0 end
    from escopo e join privado.locacao_caucoes_restituidas d on d.contrato_id=e.id and d.organizacao_id=v_org
    where d.restituido_em between p_inicio and p_fim
  ), agregados as (
    select unidade_id,
      coalesce(sum(valor) filter(where grupo='mensalidade'),0)::bigint as mensalidades,
      coalesce(sum(valor) filter(where grupo='caucao'),0)::bigint as caucoes,
      coalesce(sum(valor) filter(where grupo='correcao_registro'),0)::bigint as correcoes,
      coalesce(sum(valor) filter(where grupo='devolucao_confirmada'),0)::bigint as devolucoes,
      coalesce(sum(valor) filter(where grupo='restituicao_caucao'),0)::bigint as restituidas,
      coalesce(sum(entrada_caixa),0)::bigint as dinheiro_entradas,
      coalesce(sum(saida_caixa),0)::bigint as dinheiro_saidas
    from fatos group by unidade_id
  ), linhas as (
    select a.*,u.nome as unidade_nome,
      a.mensalidades-a.correcoes-a.devolucoes as mensalidades_liquidas,
      a.caucoes-a.restituidas as caucao_liquida
    from agregados a join public.unidades u on u.id=a.unidade_id
  ), totais as (
    select coalesce(sum(mensalidades),0)::bigint as mensalidades,
      coalesce(sum(caucoes),0)::bigint as caucoes,
      coalesce(sum(correcoes),0)::bigint as correcoes,
      coalesce(sum(devolucoes),0)::bigint as devolucoes,
      coalesce(sum(restituidas),0)::bigint as restituidas,
      coalesce(sum(dinheiro_entradas),0)::bigint as dinheiro_entradas,
      coalesce(sum(dinheiro_saidas),0)::bigint as dinheiro_saidas,
      coalesce(sum(mensalidades_liquidas),0)::bigint as mensalidades_liquidas,
      coalesce(sum(caucao_liquida),0)::bigint as caucao_liquida
    from linhas
  )
  select jsonb_build_object('inicio',p_inicio,'fim',p_fim,'totais',(select to_jsonb(t) from totais t),
    'lojas',(select coalesce(jsonb_agg(to_jsonb(l) order by l.unidade_nome,l.unidade_id),'[]'::jsonb) from linhas l))
  into v_resultado;
  return v_resultado;
end;
$$;
revoke all on function public.locacao_relatorio_financeiro(date,date,uuid) from public,anon;
grant execute on function public.locacao_relatorio_financeiro(date,date,uuid) to authenticated;
