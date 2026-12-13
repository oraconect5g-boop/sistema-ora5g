-- =============================================================================
-- ORA-CAT-004 (prateleira) + ORA-CAT-005 (consumo interno):
--   * tabela public.locais: agrupamento de estoque por prateleira/local dentro da loja
--   * campo local_id em public.produtos: o produto pode ser cadastrado com um local padrão
--   * função public.consumir_estoque: baixa de estoque para consumo interno (peça usada
--     em OS, transferida para assistência etc.), com permissão estoque.consumir
-- Reversão: supabase/reversao/<mesmo nome>.sql
-- =============================================================================

-- ---------------------------------------------------------------------------
-- ORA-CAT-004: locais (prateleiras / setores)
-- ---------------------------------------------------------------------------
create table public.locais (
  id uuid primary key default gen_random_uuid(),
  organizacao_id uuid not null,
  unidade_id uuid not null references public.unidades (id),
  nome text not null,
  ativo boolean not null default true,
  criado_em timestamptz not null default now(),
  foreign key (unidade_id, organizacao_id) references public.unidades (id, organizacao_id),
  constraint nome_nao_vazio check (length(trim(nome)) >= 1)
);
create unique index locais_unidade_nome_uk on public.locais (unidade_id, lower(nome)) where ativo;
create index locais_unidade on public.locais (unidade_id, organizacao_id);
comment on table public.locais is
  'ORA-CAT-004: prateleira / setor / local dentro de uma loja, para agrupamento de estoque.';

-- local_id em produtos (cadastro já tem coluna local_id esperada pelo catálogo)
alter table public.produtos
  add column local_id uuid references public.locais (id);
comment on column public.produtos.local_id is
  'ORA-CAT-004: local padrão do produto (prateleira) para agrupamento de inventário.';

-- ---------------------------------------------------------------------------
-- ORA-CAT-005: consumo interno de estoque
-- ---------------------------------------------------------------------------
create or replace function public.consumir_estoque(
  p_unidade uuid, p_variante uuid, p_quantidade int, p_motivo text default null,
  p_item uuid default null
)
returns bigint
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_organizacao uuid;
  v_tipo text;
  v_em_estoque boolean;
  v_saldo int;
  v_lancamento bigint;
begin
  if p_quantidade is null or p_quantidade = 0 then
    raise exception 'Quantidade deve ser não-nula e diferente de zero.' using errcode = '22023';
  end if;
  if p_quantidade > 0 then
    raise exception 'Consumo usa quantidade negativa: %.' using errcode = '22023', p_quantidade;
  end if;
  if p_quantidade < -100000 then
    raise exception 'Quantidade fora do limite: %.' using errcode = '22023', p_quantidade;
  end if;
  if p_motivo is not null and length(trim(p_motivo)) = 0 then
    p_motivo := null;
  end if;
  if p_motivo is not null and length(p_motivo) > 500 then
    raise exception 'Motivo longo demais (máximo 500 letras).' using errcode = '22023';
  end if;
  if not public.tem_permissao('estoque.consumir', p_unidade) then
    raise exception 'Sem permissão para consumo interno.' using errcode = 'P0002';
  end if;
  -- organizacao e tipo
  select v.organizacao_id, p.tipo
    into v_organizacao, v_tipo
    from public.unidades u
    join public.variantes v on v.organizacao_id = u.organizacao_id and v.id = p_variante
    join public.produtos p on p.id = v.produto_id
   where u.id = p_unidade;
  if v_organizacao is null then
    raise exception 'Variação ou unidade não encontrada.' using errcode = 'P0002';
  end if;
  -- serializado: o item tem de existir na unidade e estar em estoque
  if p_item is not null then
    if v_tipo <> 'aparelho' and v_tipo <> 'chip' then
      raise exception 'Só aparelho e chip usam item serializado.' using errcode = '22023';
    end if;
    select em_estoque into v_em_estoque
      from public.itens_serializados
     where id = p_item and unidade_id = p_unidade and variante_id = p_variante;
    if v_em_estoque is null then
      raise exception 'Item não encontrado nesta loja.' using errcode = 'P0002';
    end if;
    if not v_em_estoque then
      raise exception 'Item já saiu do estoque.' using errcode = 'P0002';
    end if;
    -- quantidade com serializado é sempre -1
    if p_quantidade <> -1 then
      raise exception 'Consumo serializado é sempre de 1 unidade.' using errcode = '22023';
    end if;
    update public.itens_serializados set em_estoque = false where id = p_item;
  else
    -- quantidade: confere saldo disponível (físico - reservado)
    select coalesce(sum(quantidade), 0) - coalesce(sum(reservado), 0)
      into v_saldo
      from public.estoque_saldos
     where unidade_id = p_unidade and variante_id = p_variante;
    if v_saldo + p_quantidade < 0 then
      raise exception 'Saldo insuficiente: disponível %, solicitado %.' using errcode = 'P0002', v_saldo, abs(p_quantidade);
    end if;
  end if;
  -- registra no livro
  insert into public.estoque_movimentos
    (organizacao_id, unidade_id, variante_id, item_serializado_id, quantidade, tipo, motivo)
  values (v_organizacao, p_unidade, p_variante, p_item, p_quantidade, 'consumo_interno', p_motivo)
  returning id into v_lancamento;
  return v_lancamento;
end;
$$;
comment on function public.consumir_estoque(uuid, uuid, int, text, uuid) is
  'ORA-CAT-005: baixa de estoque para consumo interno (OS, assistência etc.). Permissão: estoque.consumir.';

-- ---------------------------------------------------------------------------
-- Permissão
-- ---------------------------------------------------------------------------
insert into public.papel_permissoes (papel, permissao)
  values ('gerente', 'estoque.consumir'), ('dono', 'estoque.consumir')
on conflict (papel, permissao) do nothing;

-- ---------------------------------------------------------------------------
-- Revoga / concede
-- ---------------------------------------------------------------------------
revoke all on function public.consumir_estoque(uuid, uuid, int, text, uuid) from public, anon;
grant execute on function public.consumir_estoque(uuid, uuid, int, text, uuid) to authenticated;
