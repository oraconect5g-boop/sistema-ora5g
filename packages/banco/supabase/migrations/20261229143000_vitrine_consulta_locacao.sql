-- Consulta comercial de locação: tipo público do produto e indicador booleano por variante.
-- Não expõe SKU, preço de locação, condições privadas, identidade nem qualquer mutação.
create or replace function public.loja_vitrine(p_organizacao uuid, p_busca text default null, p_categoria uuid default null, p_pagina int default 1)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  with busca as (
    select nullif(lower(left(regexp_replace(trim(coalesce(p_busca, '')), '\s+', ' ', 'g'), 60)), '') as termo
  ),
  do_site as (
    select p.id, p.nome, p.modelo, p.tipo, m.nome as marca, c.id as categoria_id, c.nome as categoria
    from public.produtos p
    join public.categorias c on c.id = p.categoria_id
    left join public.marcas m on m.id = p.marca_id
    where p.organizacao_id = p_organizacao and p.publicar_online and p.ativo and p.tipo in ('aparelho', 'acessorio')
  ),
  resumo as (
    select d.*, min(o.preco_centavos) filter (where o.disponivel > 0) as preco_disponivel, min(o.preco_centavos) as preco_qualquer,
           bool_or(o.disponivel > 0) as disponivel
    from do_site d
    -- ONLINE-i: as ofertas de todos os produtos do site numa conta só (antes, uma chamada por produto).
    join privado.ofertas_dos_produtos(p_organizacao, array(select s.id from do_site s)) o on o.produto_id = d.id
    group by d.id, d.nome, d.modelo, d.tipo, d.marca, d.categoria_id, d.categoria
  ),
  filtrados as (
    select r.* from resumo r, busca b
    where (p_categoria is null or r.categoria_id = p_categoria)
      and (b.termo is null or position(b.termo in lower(concat_ws(' ', r.nome, r.marca, r.modelo))) > 0)
  ),
  conta as (
    select count(*)::int as total, ceil(count(*) / 60.0)::int as paginas from filtrados
  ),
  pagina as (
    select least(greatest(coalesce(p_pagina, 1), 1), greatest(c.paginas, 1)) as n from conta c
  ),
  escolhidos as (
    select f.* from filtrados f
    order by f.disponivel desc, f.nome, f.id
    limit 60 offset (select (n - 1) * 60 from pagina)
  )
  select jsonb_build_object(
    'categorias', (
      select coalesce(jsonb_agg(jsonb_build_object('id', x.categoria_id, 'nome', x.categoria) order by x.categoria), '[]'::jsonb)
      from (select distinct r.categoria_id, r.categoria from resumo r) x),
    'produtos', (
      select coalesce(jsonb_agg(jsonb_build_object(
               'id', e.id, 'nome', e.nome, 'tipo', e.tipo, 'marca', e.marca, 'categoria', e.categoria,
               'preco_a_partir_centavos', coalesce(e.preco_disponivel, e.preco_qualquer), 'disponivel', e.disponivel,
               'foto', privado.foto_principal_da_vitrine(e.id)) order by e.disponivel desc, e.nome, e.id), '[]'::jsonb)
      from escolhidos e),
    'total', (select c.total from conta c),
    'pagina', (select g.n from pagina g),
    'paginas', (select c.paginas from conta c));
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
  v_variantes_publicas uuid[];
  v_foto_geral boolean;
begin
  select * into v_produto from public.produtos p
  where p.id = p_produto and p.organizacao_id = p_organizacao and p.publicar_online and p.ativo and p.tipo in ('aparelho', 'acessorio');
  if not found then return null; end if;
  select array_agg(distinct o.variante_id) into v_variantes_publicas
  from privado.ofertas_da_vitrine(p_organizacao, p_produto) o;
  if v_variantes_publicas is null then return null; end if;
  select a.compativel into v_foto_geral
  from privado.compatibilidade_das_fotos_gerais(p_organizacao, array[p_produto]) a;
  return jsonb_build_object(
    'id', v_produto.id, 'nome', v_produto.nome, 'tipo', v_produto.tipo, 'modelo', v_produto.modelo, 'descricao', v_produto.descricao,
    'marca', (select m.nome from public.marcas m where m.id = v_produto.marca_id),
    'categoria', (select c.nome from public.categorias c where c.id = v_produto.categoria_id),
    'fotos', (
      select coalesce(jsonb_agg(jsonb_build_object('caminho', f.caminho, 'variante', f.variante_id, 'largura', f.largura, 'altura', f.altura)
               order by (f.variante_id is null) desc, f.criado_em, f.id), '[]'::jsonb)
      from public.fotos_produto f
      where f.produto_id = v_produto.id and f.substituida_em is null
        and (f.variante_id is null or f.variante_id = any(v_variantes_publicas))),
    'variantes', (
      select coalesce(jsonb_agg(jsonb_build_object(
               'id', v.id, 'nome', v.nome, 'cor', v.cor, 'capacidade', v.capacidade, 'foto_geral_compativel', v_foto_geral,
               'plano_locacao_ativo', (v_produto.tipo = 'aparelho' and exists (select 1 from public.locacao_planos lp
                 where lp.organizacao_id = p_organizacao and lp.variante_id = v.id and lp.ativo)),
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
      where v.produto_id = v_produto.id and v.id = any(v_variantes_publicas)));
end;
$$;
