-- =============================================================================
-- ORA-FISC-006 (parcial): estados de falha, contingência e reprocesso na
-- emissão de nota fiscal. Complementa o ciclo de vida que já tem
-- aguardando_aprovacao → aprovada → emitida → cancelada.
--
--   * situacao 'falha': a emissão falhou (timeout, erro do emissor, rejeição
--     do fisco); pode ser reprocessada.
--   * situacao 'contingencia': emissão em modo contingência (offline do
--     emissor); pode ser convertida para emitida quando normalizar.
--   * public.notas_reprocessar: tenta emitir novamente um pedido em falha
--     ou contingência, com as mesmas validações de notas_registrar_emissao.
--
-- Reversão: supabase/reversao/<mesmo nome>.sql
-- =============================================================================

-- ---------------------------------------------------------------------------
-- Novos estados
-- ---------------------------------------------------------------------------
alter table public.notas_pedidos drop constraint if exists notas_pedidos_situacao_check;

alter table public.notas_pedidos add constraint notas_pedidos_situacao_check
  check (situacao in (
    'aguardando_aprovacao', 'correcao_solicitada', 'aprovada',
    'emitida', 'falha', 'contingencia', 'cancelada'
  ));

comment on column public.notas_pedidos.situacao is
  'Ciclo de vida: aguardando_aprovacao → aprovada → emitida | falha | contingencia → emitida → cancelada.';

-- ---------------------------------------------------------------------------
-- Campos de falha e contingência
-- ---------------------------------------------------------------------------
alter table public.notas_pedidos
  add column if not exists falha_em timestamptz,
  add column if not exists falha_por uuid references public.perfis_usuario (id),
  add column if not exists falha_motivo text check (falha_motivo is null or length(trim(falha_motivo)) between 5 and 300),
  add column if not exists contingencia_em timestamptz,
  add column if not exists contingencia_por uuid references public.perfis_usuario (id),
  add column if not exists contingencia_motivo text check (contingencia_motivo is null or length(trim(contingencia_motivo)) between 5 and 300);

comment on column public.notas_pedidos.falha_em is 'ORA-FISC-006: quando a emissão falhou.';
comment on column public.notas_pedidos.falha_por is 'ORA-FISC-006: quem registrou a falha.';
comment on column public.notas_pedidos.falha_motivo is 'ORA-FISC-006: motivo da falha.';
comment on column public.notas_pedidos.contingencia_em is 'ORA-FISC-006: quando entrou em contingência.';
comment on column public.notas_pedidos.contingencia_por is 'ORA-FISC-006: quem ativou a contingência.';
comment on column public.notas_pedidos.contingencia_motivo is 'ORA-FISC-006: motivo da contingência.';

-- ---------------------------------------------------------------------------
-- Constraint de coerência
-- ---------------------------------------------------------------------------
alter table public.notas_pedidos add constraint falha_coerente check (
  (falha_em is null) = (falha_por is null)
);
alter table public.notas_pedidos add constraint contingencia_coerente check (
  (contingencia_em is null) = (contingencia_por is null)
);

create index notas_pedidos_falha on public.notas_pedidos (falha_em) where falha_em is not null;
create index notas_pedidos_contingencia on public.notas_pedidos (contingencia_em) where contingencia_em is not null;

-- ---------------------------------------------------------------------------
-- Eventos de falha e contingência
-- ---------------------------------------------------------------------------
alter table public.notas_eventos drop constraint if exists notas_eventos_tipo_check;
alter table public.notas_eventos add constraint notas_eventos_tipo_check check (tipo in (
  'pedida', 'aprovada', 'correcao_solicitada', 'corrigida', 'emitida',
  'emitida_sem_aprovacao_previa', 'cancelada', 'cancelada_no_fisco', 'chave_corrigida',
  'falha', 'contingencia', 'reprocessada'
));

-- ---------------------------------------------------------------------------
-- Marcar pedido como falha
-- ---------------------------------------------------------------------------
create or replace function public.notas_marcar_falha(p_pedido uuid, p_motivo text)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  pedido public.notas_pedidos;
begin
  select * into pedido from public.notas_pedidos p where p.id = p_pedido for update;
  if not found or pedido.unidade_id is distinct from (select public.unidade_atual())
     or not (select public.tem_permissao('nota.aprovar', pedido.unidade_id)) then
    raise exception 'Pedido de nota não encontrado' using errcode = 'P0002';
  end if;
  if pedido.situacao not in ('aprovada', 'aguardando_aprovacao', 'correcao_solicitada') then
    raise exception 'Só pedido aprovado ou aguardando pode falhar, não "%"', pedido.situacao using errcode = '22023';
  end if;
  if p_motivo is null or length(trim(p_motivo)) not between 5 and 300 then
    raise exception 'Informe o motivo (de 5 a 300 letras)' using errcode = '22023';
  end if;

  update public.notas_pedidos p
  set situacao = 'falha',
      falha_em = now(), falha_por = (select auth.uid()), falha_motivo = trim(p_motivo),
      atualizado_em = now()
  where p.id = pedido.id;

  perform privado.nota_evento(pedido, 'falha', trim(p_motivo));
  return true;
end;
$$;

comment on function public.notas_marcar_falha(uuid, text) is
  'ORA-FISC-006: marca o pedido de nota como falha de emissão.';

-- ---------------------------------------------------------------------------
-- Marcar pedido como contingência
-- ---------------------------------------------------------------------------
create or replace function public.notas_marcar_contingencia(p_pedido uuid, p_motivo text)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  pedido public.notas_pedidos;
begin
  select * into pedido from public.notas_pedidos p where p.id = p_pedido for update;
  if not found or pedido.unidade_id is distinct from (select public.unidade_atual())
     or not (select public.tem_permissao('nota.aprovar', pedido.unidade_id)) then
    raise exception 'Pedido de nota não encontrado' using errcode = 'P0002';
  end if;
  if pedido.situacao not in ('aprovada', 'aguardando_aprovacao', 'correcao_solicitada', 'falha') then
    raise exception 'Só pedido aprovado, aguardando ou em falha pode entrar em contingência (%)', pedido.situacao using errcode = '22023';
  end if;
  if p_motivo is null or length(trim(p_motivo)) not between 5 and 300 then
    raise exception 'Informe o motivo (de 5 a 300 letras)' using errcode = '22023';
  end if;

  update public.notas_pedidos p
  set situacao = 'contingencia',
      contingencia_em = now(), contingencia_por = (select auth.uid()), contingencia_motivo = trim(p_motivo),
      atualizado_em = now()
  where p.id = pedido.id;

  perform privado.nota_evento(pedido, 'contingencia', trim(p_motivo));
  return true;
end;
$$;

comment on function public.notas_marcar_contingencia(uuid, text) is
  'ORA-FISC-006: marca o pedido de nota como contingência (emissor offline).';

-- ---------------------------------------------------------------------------
-- Reprocessar: tenta emitir novamente um pedido em falha ou contingência
-- ---------------------------------------------------------------------------
create or replace function public.notas_reprocessar(p_pedido uuid, p_chave_acesso text, p_observacao text)
returns text
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  pedido public.notas_pedidos;
  chave_digitos text;
  cnpj_da_loja text;
  usuario uuid := (select auth.uid());
  v_situacao text;
begin
  select * into pedido from public.notas_pedidos p where p.id = p_pedido for update;
  if not found or pedido.unidade_id is distinct from (select public.unidade_atual())
     or not (select public.tem_permissao('nota.aprovar', pedido.unidade_id)) then
    raise exception 'Pedido de nota não encontrado' using errcode = 'P0002';
  end if;

  v_situacao := pedido.situacao;
  if v_situacao not in ('falha', 'contingencia') then
    raise exception 'Só pedido em falha ou contingência pode ser reprocessado (%)', v_situacao using errcode = '22023';
  end if;

  -- Mesmas validações de notas_registrar_emissao
  chave_digitos := regexp_replace(coalesce(p_chave_acesso, ''), '[^0-9]', '', 'g');
  if not privado.chave_de_acesso_valida(chave_digitos) then
    raise exception 'Chave de acesso inválida: confira os 44 dígitos' using errcode = '22023';
  end if;

  -- Se chave não mudou e não é contingência, já está registrada
  if v_situacao = 'falha' and chave_digitos = coalesce(pedido.chave_acesso, '') then
    raise exception 'Reprocessar com a mesma chave não avança: corrija a chave ou use outra' using errcode = 'OR006';
  end if;

  select coalesce(u.cnpj, e.cnpj) into cnpj_da_loja
  from public.unidades u left join public.unidades e on e.id = u.unidade_emissora_id
  where u.id = pedido.unidade_id;
  if cnpj_da_loja is null or substr(chave_digitos, 7, 14) <> cnpj_da_loja then
    raise exception 'A chave de acesso não é do CNPJ desta loja' using errcode = '22023';
  end if;

  -- Limpar campos de falha/contingência e emitir
  update public.notas_pedidos p
  set situacao = 'emitida',
      origem_emissao = 'manual_portal',
      chave_acesso = chave_digitos,
      modelo = substr(chave_digitos, 21, 2),
      serie = substr(chave_digitos, 23, 3)::int,
      numero_documento = substr(chave_digitos, 26, 9)::bigint,
      emitida_por = usuario,
      emitida_em = now(),
      aprovado_por = coalesce(pedido.aprovado_por, usuario),
      aprovado_em = coalesce(pedido.aprovado_em, now()),
      falha_em = null, falha_por = null, falha_motivo = null,
      contingencia_em = null, contingencia_por = null, contingencia_motivo = null,
      observacao = coalesce(nullif(trim(coalesce(p_observacao, '')), ''), p.observacao),
      atualizado_em = now()
  where p.id = pedido.id;

  delete from privado.notas_destinatarios d where d.pedido_id = pedido.id;
  perform privado.nota_evento(pedido, 'reprocessada', 'De ' || v_situacao || ': reprocessado.');
  perform privado.nota_evento(pedido, 'emitida', nullif(trim(coalesce(p_observacao, '')), ''));
  return 'emitida';
end;
$$;

comment on function public.notas_reprocessar(uuid, text, text) is
  'ORA-FISC-006: reprocessa pedido em falha ou contingência para emitida.';

-- ---------------------------------------------------------------------------
-- Permissões
-- ---------------------------------------------------------------------------
revoke all on function public.notas_marcar_falha(uuid, text) from public, anon;
revoke all on function public.notas_marcar_contingencia(uuid, text) from public, anon;
revoke all on function public.notas_reprocessar(uuid, text, text) from public, anon;
grant execute on function public.notas_marcar_falha(uuid, text) to authenticated;
grant execute on function public.notas_marcar_contingencia(uuid, text) to authenticated;
grant execute on function public.notas_reprocessar(uuid, text, text) to authenticated;

-- Permissão para gerência e dono
insert into public.papel_permissoes (papel, permissao)
  values ('gerente', 'nota.reprocessar'), ('dono', 'nota.reprocessar')
on conflict (papel, permissao) do nothing;
