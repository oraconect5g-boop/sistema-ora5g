do $$ begin
 if exists(select 1 from privado.connect_pix_mensal) or exists(select 1 from privado.connect_pix_contas) or exists(select 1 from privado.connect_pix_clientes) then
 raise exception 'Preserve o histórico de adesões e configurações Connect' using errcode='55000'; end if;
end $$;
drop function public.connect_pix_mensal_proximo(text,text),public.connect_pix_mensal_cotacao(uuid,text),public.connect_pix_mensal_pedir(uuid,text,uuid,text,bigint,text,uuid),
 public.connect_pix_mensal_cancelar(uuid),public.connect_pix_mensal_estado(uuid),public.connect_pix_mensal_reservar(uuid,uuid,uuid,text,text,text,text,bigint,date),
 public.connect_pix_mensal_responder(uuid,text,text,text,text,text,text,text),public.connect_pix_mensal_conferir(uuid,text,text,text,text,text,text,text,date,bigint,text);
drop table privado.connect_pix_ciclos,privado.connect_pix_mensal,privado.connect_pix_clientes,privado.connect_pix_contas;
