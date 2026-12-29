-- MDM-F1: reversão apenas dos objetos adicionados. Não apagar registros patrimoniais
-- se o módulo já tiver sido usado; nesse caso exige forward-fix/retenção autorizada.
do $$
begin
  if exists(select 1 from public.mdm_ativos) then
    raise exception 'MDM tem cadastros; reversão destrutiva recusada (use correção aditiva)';
  end if;
  perform set_config('ora.motivo','Reversão MDM corporativo vazio',true);
  delete from public.papel_permissoes where permissao in ('mdm.consultar','mdm.cadastrar');
  delete from public.permissoes where codigo in ('mdm.consultar','mdm.cadastrar');
end $$;
drop function public.mdm_listar_ativos();
drop function public.mdm_registrar_ativo(text,text,text,boolean,text,uuid);
drop table public.mdm_ativos;
