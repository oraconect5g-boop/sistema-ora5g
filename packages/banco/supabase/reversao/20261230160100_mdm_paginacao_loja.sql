drop function public.mdm_listar_pagina(uuid, uuid);
drop index public.mdm_ativos_unidade_patrimonio_id;
create or replace function public.mdm_listar_ativos()
returns jsonb language plpgsql stable security invoker set search_path = '' as $$
declare
  v_unidade uuid := (select public.unidade_atual());
begin
  if (select auth.uid()) is null or v_unidade is null or not coalesce(public.tem_permissao('mdm.consultar',v_unidade),false) then
    raise exception 'Consulta MDM sem permissão na loja do turno' using errcode='42501';
  end if;
  return coalesce((select jsonb_agg(to_jsonb(a) order by a.patrimonio,a.id) from (
    select id,patrimonio,plataforma,situacao from public.mdm_ativos where unidade_id=v_unidade order by patrimonio,id limit 500
  ) a),'[]'::jsonb);
end $$;
revoke all on function public.mdm_listar_ativos() from public,anon;
grant execute on function public.mdm_listar_ativos() to authenticated;
