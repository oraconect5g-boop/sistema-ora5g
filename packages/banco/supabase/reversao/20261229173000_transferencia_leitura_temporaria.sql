-- Nenhum fato comercial; reversão elimina somente o job de expurgo próprio e os envelopes efêmeros.
do $$
declare
  v_nome constant text := 'ora5g-expirar-leituras-transferencia';
  v_comando constant text := 'select privado.expirar_leituras_transferencia()';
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
  if exists(select 1 from cron.job where jobname=v_nome and username=current_user and database=current_database()) then
    if not cron.unschedule(v_nome) then raise exception 'Não foi possível remover o job de expurgo'; end if;
  end if;
  if exists(select 1 from cron.job where jobname=v_nome and username=current_user and database=current_database()) then
    raise exception 'Job de expurgo continua presente';
  end if;
end $$;
drop function public.transferencia_leitura(text,jsonb);
drop function privado.expirar_leituras_transferencia();
drop table privado.transferencia_leitura_temporaria;
