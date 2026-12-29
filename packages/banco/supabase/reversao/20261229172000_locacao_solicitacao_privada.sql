-- O histórico de solicitações não é apagado por reversão de código.
do $$ begin if exists(select 1 from privado.locacao_solicitacoes) or exists(select 1 from privado.locacao_solicitacao_config where habilitada) then raise exception 'Preserve o histórico do canal de locação' using errcode='55000';end if;end $$;
drop function public.locacao_solicitacao_sessao(text),public.locacao_solicitacao_abrir(text,text,text),public.locacao_solicitacao_revogar(uuid,uuid),public.locacao_solicitacao_criar(uuid,uuid,text,text,int);
drop function privado.locacao_solicitacao_valida(privado.locacao_solicitacoes);
drop trigger locacao_solicitacao_desligar on privado.locacao_solicitacao_config;
drop function privado.locacao_solicitacao_desligar();
drop table privado.locacao_solicitacoes,privado.locacao_solicitacao_config;
drop trigger locacao_credito_alcada_revisar on privado.locacao_credito_alcadas;
drop function privado.locacao_credito_alcada_revisar();
alter table privado.locacao_credito_alcadas drop column revisao;
