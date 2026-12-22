-- Google/Meta: oferta da unidade, preço e condição vigentes. Mantém as assinaturas e permissões.
create or replace function public.loja_feed_produtos(p_organizacao uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  with do_site as (
    select p.id, p.nome, p.modelo, p.descricao, p.tipo, m.nome as marca, c.nome as categoria
    from public.produtos p
    join public.categorias c on c.id = p.categoria_id
    left join public.marcas m on m.id = p.marca_id
    where p.organizacao_id = p_organizacao and p.publicar_online and p.ativo and p.tipo in ('aparelho', 'acessorio')
  ),
  com_estoque as (
    select distinct on (o.produto_id, o.variante_id) o.produto_id, o.variante_id, o.unidade_id, o.preco_centavos
    from privado.ofertas_dos_produtos(p_organizacao, array(select s.id from do_site s)) o
    where o.disponivel > 0
      and not exists (select 1 from public.itens_serializados i
                      where i.unidade_id = o.unidade_id and i.variante_id = o.variante_id and i.situacao = 'disponivel' and i.condicao <> 'novo')
    order by o.produto_id, o.variante_id, o.preco_centavos, o.unidade_id
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', v.id, 'produto', d.id, 'nome', d.nome, 'variacao', v.nome, 'cor', v.cor, 'capacidade', v.capacidade,
           'modelo', d.modelo, 'descricao', d.descricao, 'tipo', d.tipo, 'marca', d.marca, 'categoria', d.categoria,
           'gtin', case when privado.gtin_valido(v.codigo_barras) then v.codigo_barras end,
           'preco_centavos', e.preco_centavos, 'loja', e.unidade_id,
           'fotos', (select coalesce(jsonb_agg(jsonb_build_object('caminho', f.caminho, 'tipo', f.tipo, 'largura', f.largura, 'altura', f.altura)
                              order by (f.variante_id is null), f.criado_em, f.id), '[]'::jsonb)
                     from public.fotos_produto f
                     where f.produto_id = d.id and f.substituida_em is null and (f.variante_id is null or f.variante_id = v.id)))
         order by d.nome, v.nome, v.id), '[]'::jsonb)
  from com_estoque e
  join do_site d on d.id = e.produto_id
  join public.variantes v on v.id = e.variante_id;
$$;

create or replace function public.loja_produto(p_organizacao uuid, p_produto uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_produto public.produtos;
begin
  select * into v_produto from public.produtos p
  where p.id = p_produto and p.organizacao_id = p_organizacao and p.publicar_online and p.ativo and p.tipo in ('aparelho', 'acessorio');
  if not found or not exists (select 1 from privado.ofertas_da_vitrine(p_organizacao, p_produto)) then
    return null;
  end if;
  return jsonb_build_object(
    'id', v_produto.id, 'nome', v_produto.nome, 'modelo', v_produto.modelo, 'descricao', v_produto.descricao,
    'marca', (select m.nome from public.marcas m where m.id = v_produto.marca_id),
    'categoria', (select c.nome from public.categorias c where c.id = v_produto.categoria_id),
    'fotos', (
      select coalesce(jsonb_agg(jsonb_build_object('caminho', f.caminho, 'variante', f.variante_id, 'largura', f.largura, 'altura', f.altura)
               order by (f.variante_id is null) desc, f.criado_em, f.id), '[]'::jsonb)
      from public.fotos_produto f left join public.variantes v on v.id = f.variante_id
      where f.produto_id = v_produto.id and f.substituida_em is null and (f.variante_id is null or v.ativa)),
    'variantes', (
      select coalesce(jsonb_agg(jsonb_build_object(
               'id', v.id, 'nome', v.nome, 'cor', v.cor, 'capacidade', v.capacidade,
               'lojas', (
                 select coalesce(jsonb_agg(jsonb_build_object(
                          'id', u.id, 'nome', u.nome, 'cidade', u.cidade, 'endereco', coalesce(privado.endereco_da_loja(u.id), u.endereco),
                          'preco_centavos', o.preco_centavos,
                          'elegivel_feed', o.disponivel > 0 and not exists (
                            select 1 from public.itens_serializados i where i.unidade_id = o.unidade_id
                              and i.variante_id = o.variante_id and i.situacao = 'disponivel' and i.condicao <> 'novo'),
                          'disponibilidade', case when o.disponivel = 0 then 'sem_estoque' when o.disponivel <= 2 then 'ultimas_unidades' else 'disponivel' end)
                          order by (o.disponivel > 0) desc, u.nome), '[]'::jsonb)
                 from privado.ofertas_da_vitrine(p_organizacao, v_produto.id) o join public.unidades u on u.id = o.unidade_id
                 where o.variante_id = v.id))
             order by v.nome, v.id), '[]'::jsonb)
      from public.variantes v
      where v.produto_id = v_produto.id and v.ativa
        and exists (select 1 from privado.ofertas_da_vitrine(p_organizacao, v_produto.id) o where o.variante_id = v.id)));
end;
$$;
