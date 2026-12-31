-- Descoberta pessoal de adesões antigas, independente de catálogo, fila ou conta habilitada.
create index connect_pix_mensal_minhas_pagina on privado.connect_pix_mensal
 (organizacao_id,unidade_id,solicitado_por,solicitado_em desc,id desc);
create function public.connect_pix_mensal_minhas(p_unidade uuid,p_antes_em timestamptz,p_antes_id uuid,p_detalhe uuid default null)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare org uuid; autor uuid := (select auth.uid()); resultado jsonb;
begin
 select u.organizacao_id into org from public.unidades u where u.id=p_unidade and u.status='ativa' and u.tipo='loja_fisica';
 if autor is null or org is null or p_unidade is distinct from (select public.unidade_atual())
    or not public.tem_permissao('connect.operar',p_unidade) then
  raise exception 'Sem acesso à loja do turno' using errcode='42501';
 end if;
 if (p_antes_em is null) <> (p_antes_id is null) then raise exception 'Página inválida' using errcode='22023'; end if;
 if p_antes_id is not null and not exists(select 1 from privado.connect_pix_mensal a
  where a.id=p_antes_id and a.solicitado_em=p_antes_em and a.organizacao_id=org and a.unidade_id=p_unidade and a.solicitado_por=autor) then
  raise exception 'Página indisponível nesta loja' using errcode='42501';
 end if;
 with lote as materialized (
  select a.id,a.plano,a.valor_centavos,a.inicio,a.solicitado_em,a.estado,
   a.cancelamento_solicitado_em is not null as cancelamento_solicitado,'****'||right(a.linha,4) as linha_final
  from privado.connect_pix_mensal a
  where a.organizacao_id=org and a.unidade_id=p_unidade and a.solicitado_por=autor
   and (p_antes_em is null or (a.solicitado_em,a.id)<(p_antes_em,p_antes_id))
  order by a.solicitado_em desc,a.id desc limit 51
 ), pagina as materialized (select * from lote order by solicitado_em desc,id desc limit 50)
 select jsonb_build_object('itens',coalesce((select jsonb_agg(to_jsonb(p) order by solicitado_em desc,id desc) from pagina p),'[]'::jsonb),
  'proximo',case when (select count(*) from lote)>50 then
   (select jsonb_build_object('em',solicitado_em,'id',id) from pagina order by solicitado_em,id limit 1) else null end,
  'detalhe',(select jsonb_build_object('id',a.id,'plano',a.plano,'linha_final','****'||right(a.linha,4))
   from privado.connect_pix_mensal a where a.id=p_detalhe and a.organizacao_id=org and a.unidade_id=p_unidade and a.solicitado_por=autor))
 into resultado;
 return resultado;
end; $$;
revoke all on function public.connect_pix_mensal_minhas(uuid,timestamptz,uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function public.connect_pix_mensal_minhas(uuid,timestamptz,uuid,uuid) to authenticated;
comment on function public.connect_pix_mensal_minhas(uuid,timestamptz,uuid,uuid) is 'Leitura própria por unidade esperada. Sem QR, cliente, provedor ou alteração de adesão.';
