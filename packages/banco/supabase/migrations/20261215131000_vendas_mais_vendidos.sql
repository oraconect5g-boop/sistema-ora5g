-- =============================================================================
-- Os mais vendidos do Início da gestão (T5a, ORA-REPORT-001; versão única de 15/12/2026)
--
-- public.vendas_mais_vendidos(p_inicio, p_fim, p_unidade, p_limite): os produtos mais vendidos do período, em
-- quantidade, somados no banco. Escolha provisória da versão única (15/12/2026; o dono pode trocar): por produto (não
-- por variação), em quantidade, no período escolhido na tela; a tela mostra os 5 primeiros.
--   * O fato por item é o mesmo da public.vendas_painel (20261112195200, fatos_de_item), cada um na própria data, na
--     janela [início, fim): item de venda concluída soma; item de venda concluída e cancelada depois sai na data do
--     cancelamento; item devolvido sai na data da devolução. A quantidade e o valor são os líquidos (vendido menos
--     cancelado menos devolvido); o valor é o preço × quantidade − desconto do item, e o devolvido, o valor da devolução.
--   * Produto com quantidade líquida zero ou negativa no período (a venda foi antes e só a devolução caiu nele) fica
--     fora: não é um mais vendido.
--   * Ordem: maior quantidade; no empate, maior valor; depois o nome. p_limite vai de 1 a 50 (nulo: 10).
--   * p_unidade restringe à loja da venda. Vale o período da vendas_painel: o fim depois do início e no máximo 400
--     dias (22023).
-- É SECURITY INVOKER, como a vendas_painel: valem as regras de leitura (RLS) de quem chama. O vendedor soma só as
-- próprias vendas; o gerente, a loja dele; o dono e o administrador, a rede. Outra rede nunca entra. Não lê custo e
-- não muda dado.
-- Reversão: supabase/reversao/<mesmo nome>.sql (a tela mostra a peça como indisponível quando a função não existe).
-- =============================================================================

create function public.vendas_mais_vendidos(
  p_inicio timestamptz,
  p_fim timestamptz,
  p_unidade uuid default null,
  p_limite int default 10
)
returns jsonb
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
  v_limite constant int := greatest(1, least(coalesce(p_limite, 10), 50));
  resultado jsonb;
begin
  if p_inicio is null or p_fim is null or p_fim <= p_inicio or p_fim - p_inicio > interval '400 days' then
    raise exception 'Período inválido: o fim vem depois do início e o período tem no máximo 400 dias' using errcode = '22023';
  end if;

  with
  concluidas as (
    select v.id
    from public.vendas v
    where v.concluida_em >= p_inicio and v.concluida_em < p_fim
      and (p_unidade is null or v.unidade_id = p_unidade)
  ),
  canceladas as (
    select v.id
    from public.vendas v
    where v.situacao = 'cancelada' and v.concluida_em is not null
      and v.cancelada_em >= p_inicio and v.cancelada_em < p_fim
      and (p_unidade is null or v.unidade_id = p_unidade)
  ),
  devolucoes as (
    select d.id
    from public.venda_devolucoes d
    join public.vendas v on v.id = d.venda_id
    where d.criado_em >= p_inicio and d.criado_em < p_fim
      and (p_unidade is null or v.unidade_id = p_unidade)
  ),
  -- Grão do item, com o sinal do fato: o vendido soma; o cancelado e o devolvido saem.
  fatos_de_item as (
    select i.variante_id, i.quantidade, i.preco_unitario_centavos * i.quantidade - i.desconto_centavos as valor
    from public.venda_itens i
    join concluidas c on c.id = i.venda_id
    union all
    select i.variante_id, -i.quantidade, -(i.preco_unitario_centavos * i.quantidade - i.desconto_centavos)
    from public.venda_itens i
    join canceladas x on x.id = i.venda_id
    union all
    select i.variante_id, -di.quantidade, -di.valor_centavos
    from public.venda_devolucao_itens di
    join devolucoes d on d.id = di.devolucao_id
    join public.venda_itens i on i.id = di.venda_item_id
  ),
  por_produto as (
    select p.id as produto_id, p.nome as produto, p.tipo, sum(f.quantidade) as quantidade, sum(f.valor) as valor
    from fatos_de_item f
    join public.variantes va on va.id = f.variante_id
    join public.produtos p on p.id = va.produto_id
    group by 1, 2, 3
  ),
  primeiros as (
    select x.produto_id, x.produto, x.tipo, x.quantidade, x.valor
    from por_produto x
    where x.quantidade > 0
    order by x.quantidade desc, x.valor desc, x.produto, x.produto_id
    limit v_limite
  )
  select jsonb_build_object(
    'produtos', coalesce((select jsonb_agg(to_jsonb(x) order by x.quantidade desc, x.valor desc, x.produto, x.produto_id) from primeiros x), '[]'::jsonb)
  ) into resultado;

  return resultado;
end;
$$;

comment on function public.vendas_mais_vendidos(timestamptz, timestamptz, uuid, int) is
  'Início da gestão (T5a): os produtos mais vendidos do período em quantidade líquida (vendido menos cancelado menos devolvido, o fato por item da vendas_painel), com as regras de leitura de quem chama (security invoker). Não lê custo.';

revoke all on function public.vendas_mais_vendidos(timestamptz, timestamptz, uuid, int) from public, anon;
grant execute on function public.vendas_mais_vendidos(timestamptz, timestamptz, uuid, int) to authenticated;
