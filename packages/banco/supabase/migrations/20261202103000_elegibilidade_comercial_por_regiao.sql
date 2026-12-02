-- J09: a loja mantém seu próprio CNPJ ou aponta explicitamente para uma referência comercial.
-- Este vínculo é independente de unidade_emissora_id e não altera a identidade fiscal.
alter table public.unidades
  add column unidade_referencia_comercial_id uuid,
  add constraint unidades_referencia_comercial_mesma_organizacao
    foreign key (unidade_referencia_comercial_id, organizacao_id) references public.unidades (id, organizacao_id),
  add constraint unidades_referencia_comercial_nao_e_ela_mesma
    check (unidade_referencia_comercial_id is distinct from id);
create index unidades_referencia_comercial on public.unidades (unidade_referencia_comercial_id, organizacao_id);
comment on column public.unidades.unidade_referencia_comercial_id is
  'Vínculo operacional explícito para referência comercial, sem herdar configuração fiscal, estoque ou permissões.';

-- Identidade comercial isolada: sem reatribuir empresa nem usar o documento na emissão fiscal.
create table privado.referencias_comerciais (
  unidade_id uuid primary key,
  organizacao_id uuid not null,
  cnpj text not null check (privado.cnpj_valido(cnpj)),
  unique (organizacao_id, cnpj),
  foreign key (unidade_id, organizacao_id) references public.unidades (id, organizacao_id)
);
create index referencias_comerciais_unidade_organizacao on privado.referencias_comerciais (unidade_id, organizacao_id);
alter table privado.referencias_comerciais enable row level security;
comment on table privado.referencias_comerciais is 'Acesso só por função autorizada; referência comercial privada sem leitura direta pelos papéis da aplicação.';
revoke all on table privado.referencias_comerciais from public, anon, authenticated, service_role;

create function privado.unidade_com_cadastro_comercial(p_unidade public.unidades)
returns boolean
language sql
stable
set search_path = ''
as $$
  select p_unidade.cnpj is not null or exists (
    select 1
    from public.unidades r
    join public.empresas e on e.id = r.empresa_id and e.organizacao_id = r.organizacao_id
    left join privado.referencias_comerciais rc on rc.unidade_id = r.id and rc.organizacao_id = r.organizacao_id
    where r.id in (p_unidade.id, p_unidade.unidade_referencia_comercial_id)
      and r.organizacao_id = p_unidade.organizacao_id
      and r.tipo = 'loja_fisica' and r.status = 'ativa' and e.status = 'ativa'
      -- Um documento registrado na própria unidade (legal ou comercial) serve. Não seguir cadeias.
      and (r.cnpj is not null or rc.unidade_id is not null)
  );
$$;
revoke all on function privado.unidade_com_cadastro_comercial(public.unidades) from public, anon, authenticated;

-- Retirada cria uma venda no balcão; a regra comercial também vale nesse guard compartilhado
-- somente para unidades mapeadas. Nenhuma permissão, meio de pagamento ou preço muda.
create or replace function privado.loja_liberada_para_vender()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (tg_table_name = 'vendas' or to_jsonb(new) ->> 'origem' in ('pdv', 'online'))
     and exists (select 1 from public.unidades u where u.id = new.unidade_id and u.tipo = 'loja_fisica' and not privado.unidade_com_cadastro_comercial(u)) then
    raise exception 'Esta loja ainda não está liberada para vender: falta o CNPJ da filial ou uma referência comercial ativa' using errcode = 'OR038';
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
