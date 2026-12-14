-- =============================================================================
-- ORA-OS-002 (parcial): transição do aparelho (saída, trânsito, retorno) e
-- alerta ao Dono por atraso conforme prazo aprovado.
--
--   * situacao da OS expandida: aguardando_coleta → em_transito → em_reparo →
--     retornando → recebida → devolvida/cancelada.
--   * alerta de prazo vencido para o Dono/gerência.
--
-- Reversão: supabase/reversao/<mesmo nome>.sql
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. Novos estados da OS
-- ---------------------------------------------------------------------------
alter table public.ordens_servico drop constraint if exists ordens_servico_situacao_check;

alter table public.ordens_servico add constraint ordens_servico_situacao_check
  check (situacao in (
    'aberta', 'aguardando_coleta', 'em_transito', 'em_reparo', 'retornando',
    'recebida', 'devolvida', 'cancelada'
  ));

comment on column public.ordens_servico.situacao is
  'Ciclo de vida OS: aberta → aguardando_coleta → em_transito → em_reparo → retornando → recebida → devolvida/cancelada.';

-- ---------------------------------------------------------------------------
-- 2. Evento de atraso para a timeline da OS
-- ---------------------------------------------------------------------------
alter table public.os_eventos drop constraint if exists os_eventos_tipo_check;
alter table public.os_eventos add constraint os_eventos_tipo_check check (tipo in (
  'aberta', 'enviada_ao_tecnico', 'recebida_pelo_tecnico', 'devolvida_pelo_tecnico',
  'recebida_na_loja', 'devolvida_ao_cliente', 'cancelada',
  'aguardando_coleta', 'em_transito', 'em_reparo', 'retornando', 'recebida',
  'prazo_vencido'
));

-- ---------------------------------------------------------------------------
-- 3. Ajustar os passos do custódio para incluir os novos estados
-- ---------------------------------------------------------------------------
create or replace function public.os_custodia(p_os uuid, p_passo text, p_assistencia uuid, p_observacao text)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_unidade uuid := (select public.unidade_atual());
  os public.ordens_servico;
  v_obs text := nullif(regexp_replace(trim(coalesce(p_observacao, '')), '\s+', ' ', 'g'), '');
  v_pela_loja boolean;
  v_gere boolean;
  v_tecnico boolean;
  v_de text;
  v_para text;
  v_tipo text;
  v_assistencia uuid := p_assistencia;
  v_quantas int;
begin
  if p_passo is null or p_passo not in (
    'enviar_ao_tecnico', 'tecnico_recebeu', 'tecnico_devolveu', 'loja_recebeu',
    'devolver_ao_cliente', 'cancelar', 'aguardando_coleta', 'em_reparo', 'retornando', 'recebida'
  ) then
    raise exception 'Passo da ordem de serviço desconhecido' using errcode = '22023';
  end if;
  select * into os from public.ordens_servico o where o.id = p_os for update;
  v_pela_loja := coalesce(os.id is not null and os.unidade_id = v_unidade and (select public.tem_permissao('os.abrir', v_unidade)), false);
  v_gere := coalesce(os.id is not null and os.unidade_id = v_unidade and (select public.tem_permissao('os.gerir', v_unidade)), false);
  v_tecnico := coalesce(os.id is not null and os.assistencia_id = v_unidade and (select public.tem_permissao('os.orcar', v_unidade)), false);
  if not (v_pela_loja or v_gere or v_tecnico) then
    raise exception 'Ordem de serviço não encontrada' using errcode = 'P0002';
  end if;
  if v_obs is not null and length(v_obs) not between 2 and 300 then
    raise exception 'Observação: de 2 a 300 letras' using errcode = '22023';
  end if;

  v_de := os.local;
  v_para := case p_passo
    when 'aguardando_coleta' then 'aguardando_coleta'
    when 'enviar_ao_tecnico' then 'em_transito'
    when 'tecnico_recebeu' then 'em_reparo'
    when 'em_reparo' then 'em_reparo'
    when 'tecnico_devolveu' then 'retornando'
    when 'retornando' then 'retornando'
    when 'loja_recebeu' then 'recebida'
    when 'recebida' then 'recebida'
    when 'devolver_ao_cliente' then 'com_cliente'
    else 'com_cliente' end;
  v_tipo := case p_passo
    when 'aguardando_coleta' then 'aguardando_coleta'
    when 'enviar_ao_tecnico' then 'enviada_ao_tecnico'
    when 'tecnico_recebeu' then 'recebida_pelo_tecnico'
    when 'em_reparo' then 'em_reparo'
    when 'tecnico_devolveu' then 'devolvida_pelo_tecnico'
    when 'retornando' then 'retornando'
    when 'loja_recebeu' then 'recebida_na_loja'
    when 'recebida' then 'recebida'
    when 'devolver_ao_cliente' then 'devolvida_ao_cliente'
    else 'cancelada' end;

  if p_passo in ('enviar_ao_tecnico', 'loja_recebeu', 'devolver_ao_cliente', 'cancelar') and not v_pela_loja and not v_gere then
    raise exception 'Este passo é da loja da ordem de serviço ou da gerência' using errcode = '42501';
  end if;
  if p_passo in ('tecnico_recebeu', 'tecnico_devolveu') and not v_tecnico and not v_gere then
    raise exception 'Só o técnico ou a gerência da loja registra este passo' using errcode = '42501';
  end if;
  if p_passo in ('em_reparo', 'retornando', 'recebida') and not v_tecnico and not v_gere then
    raise exception 'Só o técnico ou a gerência registra este passo' using errcode = '42501';
  end if;
  if p_passo = 'cancelar' and not v_gere then
    raise exception 'Cancelar a ordem de serviço é da gerência da loja' using errcode = '42501';
  end if;

  if os.situacao <> 'aberta' then
    if p_passo in ('devolver_ao_cliente', 'cancelar') then
      if p_passo = 'devolver_ao_cliente' and os.situacao = 'devolvida' then return false; end if;
      if p_passo = 'cancelar' and os.situacao = 'cancelada' then return false; end if;
    else
      raise exception 'A ordem de serviço já foi encerrada' using errcode = '22023';
    end if;
  end if;

  if os.local = v_para and p_passo not in ('em_reparo', 'retornando', 'recebida') then
    return false;
  end if;

  if p_passo = 'enviar_ao_tecnico' then
    if v_assistencia is null then
      select (array_agg(u.id order by u.id))[1], count(*) into v_assistencia, v_quantas from public.unidades u
      where u.organizacao_id = os.organizacao_id and u.tipo = 'assistencia' and u.status = 'ativa';
      if v_quantas = 0 then
        raise exception 'A rede ainda não tem a assistência cadastrada' using errcode = '22023';
      elsif v_quantas > 1 then
        raise exception 'Escolha a assistência para onde o aparelho vai' using errcode = '22023';
      end if;
    elsif not exists (
         select 1 from public.unidades u
         where u.id = v_assistencia and u.organizacao_id = os.organizacao_id and u.tipo = 'assistencia' and u.status = 'ativa') then
      raise exception 'Escolha a assistência para onde o aparelho vai' using errcode = '22023';
    end if;
  end if;

  if p_passo in ('tecnico_recebeu', 'tecnico_devolveu', 'em_reparo', 'retornando', 'recebida') and not v_tecnico and not v_gere and v_obs is null then
    raise exception 'Em nome do técnico, diga como ele confirmou (mensagem, ligação, entrega em mãos)' using errcode = '22023';
  end if;

  if p_passo in ('devolver_ao_cliente', 'cancelar') then
    v_obs := privado.exigir_motivo(v_obs);
  end if;

  if p_passo = 'cancelar' and exists (select 1 from public.os_eventos e where e.os_id = os.id and e.tipo = 'enviada_ao_tecnico') then
    raise exception 'A ordem de serviço já foi ao técnico: devolva o aparelho ao cliente em vez de cancelar' using errcode = '22023';
  end if;

  perform set_config('ora.motivo', coalesce(v_obs, 'Ordem de serviço: ' || replace(v_tipo, '_', ' ')), true);

  update public.ordens_servico o set
    local = v_para,
    assistencia_id = case when p_passo = 'enviar_ao_tecnico' then v_assistencia else o.assistencia_id end,
    situacao = case
      when p_passo in ('devolver_ao_cliente') then 'devolvida'
      when p_passo = 'cancelar' then 'cancelada'
      when p_passo in ('aguardando_coleta', 'em_transito', 'em_reparo', 'retornando', 'recebida') then p_passo
      else o.situacao
    end,
    encerrada_em = case when p_passo in ('devolver_ao_cliente', 'cancelar') then now() else o.encerrada_em end,
    motivo_encerramento = case when p_passo in ('devolver_ao_cliente', 'cancelar') then v_obs else o.motivo_encerramento end,
    atualizada_em = now()
  where o.id = os.id;

  perform privado.os_evento(os, v_tipo, v_de, v_para, v_obs, p_passo in ('tecnico_recebeu', 'tecnico_devolveu') and not v_tecnico, v_unidade);

  -- Se acabou de entrar em em_reparo, limpar alerta de prazo se houver
  if p_passo = 'em_reparo' then
    update privado.avisos a set cancelado_em = now()
    where a.tipo = 'alerta' and a.permissao = 'os.ver' and a.unidade_id = os.unidade_id
      and a.parametros = ('os:' || os.id) and a.cancelado_em is null;
  end if;

  return true;
end;
$$;

comment on function public.os_custodia(uuid, text, uuid, text) is
  'ORA-OS-002: passo da ordem de serviço (aberta → aguardando_coleta → em_transito → em_reparo → retornando → recebida → devolvida/cancelada).';

-- ---------------------------------------------------------------------------
-- 4. Alertas de prazo vencido para OS
-- ---------------------------------------------------------------------------
create or replace function privado.os_alertas_prazo()
returns int
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  hoje date := (now() at time zone 'America/Sao_Paulo')::date;
  v_organizacao uuid;
  r record;
  quantos int := 0;
begin
  for r in
    select o.id, o.unidade_id, o.organizacao_id, o.numero, o.cliente_nome, o.prazo, o.situacao, o.local,
           array_length(o.acessorios, 1) as acessorios_qtd
      from public.ordens_servico o
     where o.situacao in ('aberta', 'aguardando_coleta', 'em_transito', 'em_reparo', 'retornando', 'recebida')
       and o.prazo is not null
       and o.prazo < hoje
       and not exists (
         select 1 from privado.avisos a
          where a.tipo = 'alerta'
            and a.permissao = 'os.ver'
            and a.parametros = ('os:' || o.id)
            and a.data = hoje
       )
  loop
    insert into privado.avisos
      (unidade_id, tipo, permissao, titulo, corpo, parametros, data)
    values (
      r.unidade_id,
      'alerta',
      'os.ver',
      'OS atrasada #' || r.numero,
      'A OS #' || r.numero || ' de ' || r.cliente_nome || ' venceu em ' || to_char(r.prazo, 'DD/MM') || '. Situação: ' ||
      replace(r.situacao, '_', ' ') || '. Local: ' || replace(r.local, '_', ' '),
      'os:' || r.id,
      hoje
    );
    quantos := quantos + 1;
  end loop;

  return quantos;
end;
$$;

comment on function privado.os_alertas_prazo() is
  'ORA-OS-002: verifica OSs com prazo vencido e gera alertas para o Dono/gerência.';

-- Agendamento próprio para alertas de prazo de OS (a cada 10 min, independente dos alertas das filas)
select cron.schedule('ora5g-os-alertas-prazo', '*/10 * * * *', 'select privado.rodar_rotina(''os_alertas_prazo'')');

-- ---------------------------------------------------------------------------
-- 5. Permissão os.ver
-- ---------------------------------------------------------------------------
insert into public.papel_permissoes (papel, permissao)
  values ('gerente', 'os.ver'), ('dono', 'os.ver')
on conflict (papel, permissao) do nothing;
