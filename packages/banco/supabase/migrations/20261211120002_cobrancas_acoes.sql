-- =============================================================================
-- FIN-007b (lote FIN-007, 12/12/2026): tabela de ações de cobrança contra clientes
-- inadimplentes. A escrita é feita por RPC (registrar_acao_cobranca); a leitura
-- direta é pela função inadimplencia_da_loja.
-- =============================================================================

create table public.cobrancas_acoes (
  id uuid primary key default gen_random_uuid(),
  conta_id uuid not null references public.contas_a_receber(id) on delete cascade,
  tipo text not null check (tipo in ('contato', 'promessa', 'renegociacao', 'protesto', 'baixa')),
  resumo text not null check (length(resumo) between 5 and 500),
  registrado_em timestamptz not null default now(),
  registrado_por uuid not null references public.perfis_usuario (id)
);

comment on table public.cobrancas_acoes is 'FIN-007b: ações de cobrança registradas contra clientes inadimplentes.';
comment on column public.cobrancas_acoes.tipo is 'Tipo: contato, promessa, renegociacao, protesto, baixa.';
comment on column public.cobrancas_acoes.resumo is 'Resumo da ação (5-500 caracteres).';

create index cobrancas_acoes_conta on public.cobrancas_acoes (conta_id, registrado_em desc);
create index cobrancas_acoes_registrado on public.cobrancas_acoes (registrado_por, registrado_em desc);

create trigger cobrancas_acoes_auditar after insert on public.cobrancas_acoes
  for each row execute function privado.auditar_mudanca();

create trigger cobrancas_acoes_sem_alteracao before update or delete on public.cobrancas_acoes
  for each row execute function privado.bloquear_alteracao();

alter table public.cobrancas_acoes enable row level security;

revoke all on public.cobrancas_acoes from anon, authenticated;
grant select on public.cobrancas_acoes to authenticated;

create policy cobrancas_acoes_ler on public.cobrancas_acoes for select to authenticated using (
  exists (
    select 1 from public.contas_a_receber c
    join public.vendas v on v.id = c.venda_id
    where c.id = cobrancas_acoes.conta_id
      and public.tem_permissao('cobranca.registrar', v.unidade_id)
  )
);

create or replace function public.registrar_acao_cobranca(
  p_conta_id uuid,
  p_tipo text,
  p_resumo text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_conta public.contas_a_receber;
  v_venda public.vendas;
  v_acao public.cobrancas_acoes;
begin
  if p_tipo not in ('contato', 'promessa', 'renegociacao', 'protesto', 'baixa') then
    raise exception 'Tipo inválido' using errcode = '22023';
  end if;
  if length(trim(p_resumo)) < 5 or length(trim(p_resumo)) > 500 then
    raise exception 'Resumo deve ter entre 5 e 500 caracteres' using errcode = '22023';
  end if;

  select * into v_conta from public.contas_a_receber where id = p_conta_id;
  if not found then
    raise exception 'P0002: conta não encontrada' using errcode = 'P0002';
  end if;

  select * into v_venda from public.vendas where id = v_conta.venda_id;
  if not public.tem_permissao('cobranca.registrar', v_venda.unidade_id) then
    raise exception '42501: sem permissão' using errcode = '42501';
  end if;

  if v_conta.situacao not in ('aberta', 'parcial') then
    raise exception 'OR006: conta fechada' using errcode = 'OR006';
  end if;

  -- Impede ação repetida no mesmo minuto
  if exists (
    select 1 from public.cobrancas_acoes a
    where a.conta_id = p_conta_id
      and a.registrado_por = (select auth.uid())
      and a.resumo = trim(p_resumo)
      and a.registrado_em > now() - interval '1 minute'
  ) then
    raise exception 'OR005: ação repetida' using errcode = 'OR005';
  end if;

  insert into public.cobrancas_acoes (conta_id, tipo, resumo, registrado_por)
  values (p_conta_id, trim(p_tipo), trim(p_resumo), auth.uid())
  returning * into v_acao;

  return jsonb_build_object(
    'id', v_acao.id,
    'conta_id', v_acao.conta_id,
    'tipo', v_acao.tipo,
    'resumo', v_acao.resumo,
    'registrado_em', v_acao.registrado_em
  );
end;
$$;

comment on function public.registrar_acao_cobranca is 'FIN-007b: registra uma ação de cobrança contra cliente inadimplente.';
