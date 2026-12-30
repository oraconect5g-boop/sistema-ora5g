-- Mantém a leitura integral para consumidores da assinatura anterior. A tela usa páginas.
create or replace function public.mdm_listar_ativos()
returns jsonb language plpgsql stable security invoker set search_path = '' as $$
declare
  v_unidade uuid := (select public.unidade_atual());
begin
  if (select auth.uid()) is null or v_unidade is null or not coalesce(public.tem_permissao('mdm.consultar',v_unidade),false) then
    raise exception 'Consulta MDM sem permissão na loja do turno' using errcode='42501';
  end if;
  return coalesce((select jsonb_agg(to_jsonb(a) order by a.patrimonio,a.id) from (
    select id,patrimonio,plataforma,situacao from public.mdm_ativos where unidade_id=v_unidade
  ) a),'[]'::jsonb);
end $$;
revoke all on function public.mdm_listar_ativos() from public,anon;
grant execute on function public.mdm_listar_ativos() to authenticated;

create index mdm_ativos_unidade_patrimonio_id on public.mdm_ativos (unidade_id, patrimonio, id);

-- O patrimônio é único por organização; o UUID no cursor não revela o código patrimonial.
create function public.mdm_listar_pagina(p_unidade_esperada uuid, p_apos uuid default null)
returns jsonb language plpgsql stable security invoker set search_path = '' as $$
declare
  v_unidade uuid := public.unidade_atual();
  v_patrimonio text;
begin
  if auth.uid() is null or v_unidade is null or p_unidade_esperada is distinct from v_unidade
    or not coalesce(public.tem_permissao('mdm.consultar', v_unidade), false) then
    raise exception 'Consulta MDM fora da loja do turno' using errcode='42501';
  end if;
  if p_apos is not null then
    select patrimonio into v_patrimonio from public.mdm_ativos
    where unidade_id = v_unidade and id = p_apos;
    if not found then
      raise exception 'Página de patrimônio indisponível' using errcode='22023';
    end if;
  end if;
  -- A linha 51 sinaliza a próxima página; o cursor corresponde à última das 50 exibidas.
  return (select coalesce(jsonb_agg(to_jsonb(a) order by a.patrimonio, a.id), '[]'::jsonb)
    from (select id, patrimonio, plataforma, situacao from public.mdm_ativos
      where unidade_id = v_unidade and (p_apos is null or (patrimonio, id) > (v_patrimonio, p_apos))
      order by patrimonio, id limit 51) a);
end $$;
revoke all on function public.mdm_listar_pagina(uuid, uuid) from public, anon;
grant execute on function public.mdm_listar_pagina(uuid, uuid) to authenticated;
