-- Não apagar configuração nem prova de leitura. O rollback só é permitido com o canal vazio.
begin;
lock table privado.mdm_apple_contas,privado.mdm_apple_vinculos,privado.mdm_apple_rodadas in access exclusive mode;
do $$begin
 if exists(select 1 from privado.mdm_apple_contas) or exists(select 1 from privado.mdm_apple_vinculos) or exists(select 1 from privado.mdm_apple_rodadas) then
   raise exception 'Reversão MDM Apple recusada: existem configurações ou evidências' using errcode='55000';
 end if;
end$$;
drop function public.mdm_apple_leituras(uuid,uuid[]),public.mdm_apple_worker_preparar(uuid,uuid,uuid),public.mdm_apple_worker_concluir(uuid,uuid,uuid,uuid,jsonb);
drop function privado.mdm_apple_contexto(uuid,timestamptz),privado.mdm_apple_travar_fontes(uuid);
drop table privado.mdm_apple_rodadas,privado.mdm_apple_vinculos,privado.mdm_apple_contas;
drop function privado.mdm_apple_revisar_conta(),privado.mdm_apple_revisar_vinculo();
commit;
