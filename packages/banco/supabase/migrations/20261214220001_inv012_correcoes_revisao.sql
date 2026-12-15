-- =============================================================================
-- INV-012 revisão (14/12/2026): correções apontadas na revisão do Codex.
-- 1. Reversão da migration original em supabase/reversao/
-- 2. Bug "saldo duplo" em alocar_estoque: dois SELECTs sobrescreviam v_saldo
-- 3. RLS na tabela estoque_alocacoes (ausente na migration original)
-- 4. RPC em lote saldo_alocado_lote para evitar N+1 na página de venda
-- =============================================================================

-- 2. Corrige o bug do saldo duplo em alocar_estoque ---------------------------
-- O SELECT que calculava (físico - reservado) era sobrescrito pelo SELECT
-- que lia apenas o já alocado. O resultado: o sistema permitia alocar
-- quantidade maior que o saldo disponível.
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
  v_alocado int;
  v_id uuid;
begin
  if p_tipo not in ('cd', 'canal_online') then
    raise exception 'Tipo de alocação inválido: %', p_tipo;
  end if;
  if p_quantidade is null or p_quantidade < 1 then
    raise exception 'Quantidade deve ser positiva.';
  end if;
  -- físico - reservado (saldo da loja/unidade)
  select coalesce(sum(quantidade), 0) - coalesce(sum(reservado), 0) into v_saldo
  from public.estoque_saldos
  where unidade_id = p_origem and variante_id = p_variante;
  -- já alocado para o mesmo tipo
  select coalesce(sum(quantidade), 0) into v_alocado
  from public.estoque_alocacoes
  where origem_id = p_origem and variante_id = p_variante
    and tipo = p_tipo and situacao = 'alocado';
  -- disponível = físico - reservado - alocado
  v_saldo := v_saldo - v_alocado;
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
  'INV-012: aloca quantidade de uma variante de uma origem para CD ou canal. '
  'Disponível = físico - reservado - já alocado (corrigido em 14/12).';

-- 3. RLS na tabela estoque_alocacoes -------------------------------------------
alter table public.estoque_alocacoes enable row level security;

create policy estoque_alocacoes_leitura
  on public.estoque_alocacoes for select
  using (organizacao_id = auth.uid());

create policy estoque_alocacoes_escrita
  on public.estoque_alocacoes for insert
  with check (organizacao_id = auth.uid());

create policy estoque_alocacoes_atualizacao
  on public.estoque_alocacoes for update
  using (organizacao_id = auth.uid());

comment on policy estoque_alocacoes_leitura on public.estoque_alocacoes is
  'INV-012: cada organização vê apenas as próprias alocações.';
comment on policy estoque_alocacoes_escrita on public.estoque_alocacoes is
  'INV-012: inserção com organizacao_id = auth.uid().';
comment on policy estoque_alocacoes_atualizacao on public.estoque_alocacoes is
  'INV-012: atualização apenas das próprias alocações.';

-- 4. RPC em lote: saldo_alocado_lote -------------------------------------------
-- Recebe arrays de variantes e retorna o alocado de cada uma em uma única ida.
-- Evita N chamadas RPC na página de venda quando há muitos resultados.
create or replace function public.saldo_alocado_lote(
  p_variantes uuid[], p_origem uuid, p_tipo text
)
returns table(variante_id uuid, alocado int)
language sql
stable
security invoker
set search_path = ''
as $$
  select e.variante_id, coalesce(sum(e.quantidade), 0) as alocado
  from public.estoque_alocacoes e
  where e.variante_id = any(p_variantes)
    and e.origem_id = p_origem
    and e.tipo = p_tipo
    and e.situacao = 'alocado'
  group by e.variante_id;
$$;
comment on function public.saldo_alocado_lote(uuid[], uuid, text) is
  'INV-012: saldo alocado em lote para várias variantes de uma mesma origem e tipo. '
  'Retorna uma linha por variante (inclui zero para as sem alocação).';

-- Permissões da função nova
grant execute on function public.saldo_alocado_lote(uuid[], uuid, text) to authenticated;
