-- Executar em transação única para conservar o mapa comercial e impedir alterações até o fim da reversão.
lock table public.unidades, privado.referencias_comerciais in access exclusive mode;
do $$
begin
  if exists (select 1 from privado.referencias_comerciais)
     or exists (select 1 from public.unidades where unidade_referencia_comercial_id is not null) then
    raise exception 'Há referências ou vínculos comerciais do lote J09. A reversão os apagaria'
      using errcode = '55000';
  end if;
end;
$$;

create or replace function privado.loja_liberada_para_vender()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (tg_table_name = 'vendas' or to_jsonb(new) ->> 'origem' in ('pdv', 'online'))
     and exists (select 1 from public.unidades u where u.id = new.unidade_id and u.tipo = 'loja_fisica' and u.cnpj is null) then
    raise exception 'Esta loja ainda não está liberada para vender: falta o CNPJ da filial no cadastro da loja' using errcode = 'OR038';
  end if;
  return new;
end;
$$;

create or replace function privado.ofertas_dos_produtos(p_organizacao uuid, p_produtos uuid[])
returns table (produto_id uuid, variante_id uuid, unidade_id uuid, preco_centavos bigint, disponivel int)
language sql
stable
security definer
set search_path = ''
as $$
  select x.produto_id, x.variante_id, x.unidade_id, x.preco_centavos,
         greatest(coalesce(s.quantidade - s.reservado, 0) + coalesce((
           select sum(r.quantidade)::int from public.estoque_reservas r
           where r.unidade_id = x.unidade_id and r.variante_id = x.variante_id and r.situacao = 'ativa' and r.expira_em <= now()), 0), 0)
  from (
    select p.id as produto_id, v.id as variante_id, u.id as unidade_id, privado.preco_do_balcao(v.id, u.id) as preco_centavos
    from public.produtos p
    join public.variantes v on v.produto_id = p.id and v.ativa
    join public.unidades u on u.organizacao_id = p.organizacao_id and u.tipo = 'loja_fisica' and u.status = 'ativa'
      and u.cnpj is not null
    where p.id = any(p_produtos) and p.organizacao_id = p_organizacao and p.publicar_online and p.ativo
      and p.tipo in ('aparelho', 'acessorio')
    offset 0
  ) x
  left join public.estoque_saldos s on s.unidade_id = x.unidade_id and s.variante_id = x.variante_id
  where x.preco_centavos is not null;
$$;

drop function privado.unidade_com_cadastro_comercial(public.unidades);
alter table public.unidades drop column unidade_referencia_comercial_id;
drop table privado.referencias_comerciais;
