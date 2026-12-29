do $$ begin
 if exists(select 1 from privado.connect_pix_avisos) then raise exception 'Preserve o histórico de avisos Connect' using errcode='55000'; end if;
end $$;
drop function public.connect_pix_mensal_avisos_a_processar(text,text,int),public.connect_pix_mensal_candidatos(text,text,text,text),public.connect_pix_mensal_aviso_concluir(text,text,text,int,text),public.connect_pix_mensal_cancelamentos(text,text),public.connect_pix_mensal_sem_id(text,text),public.connect_pix_mensal_conta_habilitada(text,text);
drop function public.pagamento_aviso_receber(text,jsonb);
alter function privado.pagamento_aviso_receber_anterior_connect(text,jsonb) rename to pagamento_aviso_receber;
alter function privado.pagamento_aviso_receber(text,jsonb) set schema public;
grant execute on function public.pagamento_aviso_receber(text,jsonb) to anon,authenticated;
drop table privado.connect_pix_avisos;
