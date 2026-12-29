-- A reversão integral só é permitida em banco sem condições comerciais cadastradas.
do $$
begin
  lock table privado.connect_condicoes_comerciais in access exclusive mode;
  if exists(select 1 from privado.connect_condicoes_comerciais) then
    raise exception 'Há histórico comercial. Preserve-o antes de uma reversão autorizada.' using errcode='55000';
  end if;
end;
$$;
drop function public.connect_definir_condicao(uuid,text,text,bigint,date,date,text,uuid);
drop function public.connect_condicao_do_plano(uuid,text,text);
drop table privado.connect_condicoes_comerciais;
