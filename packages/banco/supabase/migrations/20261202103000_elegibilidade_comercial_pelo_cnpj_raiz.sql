-- J09: exceção comercial explícita por unidade. O vínculo empresa/organização e seu CNPJ raiz
-- identificam a empresa, não um emissor de NF-e. Nenhuma loja é habilitada por esta migration.
alter table public.unidades add column venda_com_cnpj_raiz boolean not null default false;
comment on column public.unidades.venda_com_cnpj_raiz is
  'Autorização comercial explícita da unidade para operar com a raiz da empresa, sem CNPJ próprio. Não configura emissão fiscal.';

create function privado.unidade_com_cadastro_comercial(p_unidade public.unidades)
returns boolean
language sql
stable
set search_path = ''
as $$
  select p_unidade.cnpj is not null or (p_unidade.venda_com_cnpj_raiz and exists (
    select 1 from public.empresas e
    where e.id = p_unidade.empresa_id and e.organizacao_id = p_unidade.organizacao_id
      and e.status = 'ativa' and e.cnpj_raiz ~ '^[0-9]{8}$'
  ));
$$;
revoke all on function privado.unidade_com_cadastro_comercial(public.unidades) from public, anon, authenticated;

-- Retirada cria uma venda pelo PDV e reaproveita preços, caixa e estoque existentes.
-- A exceção vale também para o PDV, somente nas unidades marcadas; nenhuma permissão muda.
create or replace function privado.loja_liberada_para_vender()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (tg_table_name = 'vendas' or to_jsonb(new) ->> 'origem' in ('pdv', 'online'))
     and exists (select 1 from public.unidades u where u.id = new.unidade_id and u.tipo = 'loja_fisica' and not privado.unidade_com_cadastro_comercial(u)) then
    raise exception 'Esta loja ainda não está liberada para vender: falta o CNPJ da filial ou autorização comercial pelo CNPJ raiz da empresa' using errcode = 'OR038';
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
      and privado.unidade_com_cadastro_comercial(u)
    where p.id = any(p_produtos) and p.organizacao_id = p_organizacao and p.publicar_online and p.ativo
      and p.tipo in ('aparelho', 'acessorio')
    offset 0
  ) x
  left join public.estoque_saldos s on s.unidade_id = x.unidade_id and s.variante_id = x.variante_id
  where x.preco_centavos is not null;
$$;
