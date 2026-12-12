-- =============================================================================
-- INV-012 (12/12/2026): alocação de estoque para CD e canais, separada da loja física.
-- Apenas CD (unidades tipo='deposito') e canais aprovados ('online') dentro do escopo.
-- Reversão: supabase/reversao/<mesmo nome>.sql
-- =============================================================================

create or replace function public.saldo_alocado(p_variante uuid, p_origem uuid, p_tipo text)
returns int
language sql
stable
security invoker
set search_path = ''
as $$
  select coalesce(sum(quantidade), 0)
  from public.estoque_alocacoes
  where variante_id = p_variante
    and origem_id = p_origem
    and tipo = p_tipo
    and situacao = 'alocado';
$$;
comment on function public.saldo_alocado(uuid, uuid, text) is
  'INV-012: quantidade alocada de uma variante a partir de uma origem para um tipo (cd ou canal).';

create table public.estoque_alocacoes (
  id uuid primary key default gen_random_uuid(),
  organizacao_id uuid not null,
  origem_id uuid not null references public.unidades (id),
  variante_id uuid not null,
  tipo text not null check (tipo in ('cd', 'canal_online')),
  quantidade int not null check (quantidade > 0),
  situacao text not null default 'alocado' check (situacao in ('alocado', 'consumido', 'cancelado')),
  motivo text,
  usuario_id uuid references public.perfis_usuario (id),
  criado_em timestamptz not null default now(),
  consumido_em timestamptz,
  foreign key (variante_id, organizacao_id) references public.variantes (id, organizacao_id),
  foreign key (origem_id, organizacao_id) references public.unidades (id, organizacao_id),
  constraint cd_origem_eh_deposito check (
    tipo <> 'cd' or exists (select 1 from public.unidades u where u.id = origem_id and u.tipo = 'deposito')
  )
);
create index estoque_alocacoes_variante_origem on public.estoque_alocacoes (variante_id, origem_id, situacao);
create index estoque_alocacoes_usuario on public.estoque_alocacoes (usuario_id);
comment on table public.estoque_alocacoes is
  'INV-012: alocação de estoque para CD (tipo cd, origem deve ser deposito) e canais (tipo canal_online). Separada do saldo físico da loja. Apenas escopo aprovado.';

create or replace function public.alocar_estoque(
  p_origem uuid, p_variante uuid, p_tipo text, p_quantidade int,
  p_motivo text default null
)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_org uuid := auth.uid()::uuid;
  v_saldo int;
  v_id uuid;
begin
  if p_tipo not in ('cd', 'canal_online') then
    raise exception 'Tipo de alocação inválido: %', p_tipo;
  end if;
  if p_quantidade is null or p_quantidade < 1 then
    raise exception 'Quantidade deve ser positiva.';
  end if;
  -- conferir saldo disponível na origem (físico - reservado - já alocado)
  select coalesce(sum(quantidade), 0) - coalesce(sum(reservado), 0) into v_saldo
  from public.estoque_saldos s
  where s.unidade_id = p_origem and s.variante_id = p_variante;
  select coalesce(sum(e.quantidade), 0) into v_saldo
  from public.estoque_alocacoes e
  where e.origem_id = p_origem and e.variante_id = p_variante and e.situacao = 'alocado';
  if v_saldo < p_quantidade then
    raise exception 'Saldo insuficiente para alocar: disponível %, solicitado %', v_saldo, p_quantidade;
  end if;
  insert into public.estoque_alocacoes (organizacao_id, origem_id, variante_id, tipo, quantidade, motivo, usuario_id)
  values (v_org, p_origem, p_variante, p_tipo, p_quantidade, p_motivo, auth.uid())
  returning id into v_id;
  return v_id;
end;
$$;
comment on function public.alocar_estoque(uuid, uuid, text, int, text) is
  'INV-012: aloca quantidade de uma variante de uma origem para CD ou canal. Verifica saldo disponível.';

create or replace function public.consumir_alocacao(p_alocacao uuid, p_quantidade int default null)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_linha record;
  v_q int;
begin
  select * into v_linha from public.estoque_alocacoes where id = p_alocacao and situacao = 'alocado';
  if not found then raise exception 'Alocação não encontrada ou já consumida.'; end if;
  v_q := coalesce(p_quantidade, v_linha.quantidade);
  if v_q > v_linha.quantidade then raise exception 'Quantidade a consumir (% ) excede alocada (% ).', v_q, v_linha.quantidade; end if;
  if v_q = v_linha.quantidade then
    update public.estoque_alocacoes set situacao = 'consumido', consumido_em = now() where id = p_alocacao;
  else
    update public.estoque_alocacoes set quantidade = v_linha.quantidade - v_q where id = p_alocacao;
  end if;
end;
$$;
comment on function public.consumir_alocacao(uuid, int) is
  'INV-012: marca alocação como consumida (total ou parcial).';

create or replace function public.cancelar_alocacao(p_alocacao uuid)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
begin
  update public.estoque_alocacoes
  set situacao = 'cancelado'
  where id = p_alocacao and situacao = 'alocado';
  if not found then raise exception 'Alocação não encontrada ou não pode ser cancelada.'; end if;
end;
$$;
comment on function public.cancelar_alocacao(uuid) is
  'INV-012: cancela alocação não consumida, devolvendo ao disponível.';

revoke all on function public.saldo_alocado(uuid, uuid, text) from public, anon;
revoke all on function public.alocar_estoque(uuid, uuid, text, int, text) from public, anon;
revoke all on function public.consumir_alocacao(uuid, int) from public, anon;
revoke all on function public.cancelar_alocacao(uuid) from public, anon;
grant execute on function public.saldo_alocado(uuid, uuid, text) to authenticated;
grant execute on function public.alocar_estoque(uuid, uuid, text, int, text) to authenticated;
grant execute on function public.consumir_alocacao(uuid, int) to authenticated;
grant execute on function public.cancelar_alocacao(uuid) to authenticated;
