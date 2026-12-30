lock table privado.entradas_operacionais in access exclusive mode;
do $$ begin
 if exists(select 1 from privado.entradas_operacionais) then raise exception 'Há entradas operacionais registradas; preserve o histórico' using errcode='55000'; end if;
end $$;
drop function public.entrada_operacional_registrar(uuid);
drop function public.entrada_operacional_atual(uuid);
drop table privado.entradas_operacionais;
