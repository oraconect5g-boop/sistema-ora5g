-- Somente reversão de schema antes do uso: preservar todo histórico de execução; após a primeira rodada, corrigir para frente.
do $$
declare
  v_nome constant text := 'ora5g-expirar-leituras-transferencia';
  v_comando constant text := 'select privado.rodar_rotina(''expirar_leituras_transferencia'')';
  v_job bigint;
begin
  if not exists(select 1 from pg_catalog.pg_proc where oid=pg_catalog.to_regprocedure('privado.expirar_leituras_transferencia()')
       and pg_catalog.pg_get_userbyid(proowner)=current_user) then
    raise exception 'Reversão exige o dono da rotina de expurgo';
  end if;
  if exists(select 1 from cron.job where jobname=v_nome and username=current_user and database<>current_database()) then
    raise exception 'Job de expurgo está em outro banco; não remover';
  end if;
  if exists(select 1 from cron.job where jobname=v_nome and username=current_user and database=current_database() and command<>v_comando) then
    raise exception 'Comando do job de expurgo mudou; não remover';
  end if;
  select jobid into v_job from cron.job where jobname=v_nome and username=current_user and database=current_database();
  -- Não apagar registros de monitoramento ao voltar o schema, nem desativar o job antes desta verificação.
  if exists(select 1 from privado.rotinas_execucoes where rotina='expirar_leituras_transferencia') or
     (v_job is not null and exists(select 1 from cron.job_run_details where jobid=v_job)) then
    raise exception 'Expurgo tem histórico; preserve os registros e corrija para frente' using errcode='55000';
  end if;
  if v_job is not null then
    if not cron.unschedule(v_nome) then raise exception 'Não foi possível remover o job de expurgo'; end if;
  end if;
  if exists(select 1 from cron.job where jobname=v_nome and username=current_user and database=current_database()) then
    raise exception 'Job de expurgo continua presente';
  end if;
end $$;
-- Retirar apenas a entrada sem histórico; restaurar o executor anterior.
delete from privado.rotinas where nome='expirar_leituras_transferencia';
create or replace function privado.rodar_rotina(p_rotina text)
returns text
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_inicio timestamptz := clock_timestamp();
  v_quantidade int;
  v_erro text;
begin
  if p_rotina is null or not exists (select 1 from privado.rotinas r where r.nome = p_rotina) then
    raise exception 'Rotina desconhecida' using errcode = '22023';
  end if;
  -- Uma rodada por vez de cada rotina; a que chega enquanto outra roda fica registrada como pulada.
  if not pg_catalog.pg_try_advisory_xact_lock(pg_catalog.hashtextextended('ora5g.rotina.' || p_rotina, 0)) then
    insert into privado.rotinas_execucoes (rotina, iniciada_em, terminada_em, situacao)
    values (p_rotina, v_inicio, clock_timestamp(), 'pulada');
    return 'pulada';
  end if;
  begin
    case p_rotina
      when 'reservas_vencidas' then v_quantidade := privado.expirar_reservas();
      when 'limpeza_dos_registros' then v_quantidade := privado.limpar_registros_das_rotinas();
      when 'alertas_das_filas' then v_quantidade := privado.alertas_das_filas();
      else raise exception 'Rotina sem execução' using errcode = '22023';
    end case;
  exception when others or query_canceled then
    -- O que a rotina fez nesta rodada é desfeito; fica o registro da falha, só com o código. O tempo esgotado
    -- (query_canceled, que o "others" não pega) também fica registrado.
    get stacked diagnostics v_erro = returned_sqlstate;
    v_quantidade := null;
  end;
  insert into privado.rotinas_execucoes (rotina, iniciada_em, terminada_em, situacao, quantidade, erro)
  values (p_rotina, v_inicio, clock_timestamp(), case when v_erro is null then 'ok' else 'falha' end, v_quantidade, v_erro);
  return case when v_erro is null then 'ok' else 'falha' end;
end;
$$;

drop function public.transferencia_leitura(text,jsonb);
drop function privado.expirar_leituras_transferencia();
drop table privado.transferencia_leitura_temporaria;
