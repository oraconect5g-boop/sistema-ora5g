do $$
begin
 if exists(select 1 from privado.pix_carteira_tentativas where cliente_asaas is not null)
 then raise exception 'Preserve e concilie vínculos Pix antes de reverter'; end if;
end;
$$;
create or replace function public.pagamento_avisos_a_processar(p_limite int default 20)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  lote jsonb;
begin
  with escolhidos as (
    select a.id from privado.pagamento_avisos a
    left join public.loja_pagamentos pg on pg.link_id = a.link_id
    where a.processado_em is null and (a.reservado_ate is null or a.reservado_ate < now()) and a.tentativas < 20
      and (pg.id is not null or a.recebido_em < now() - interval '1 hour')
    order by a.recebido_em, a.id
    limit least(greatest(coalesce(p_limite, 20), 1), 50)
    for update of a skip locked
  ), reservados as (
    update privado.pagamento_avisos a
    set reservado_ate = now() + interval '2 minutes', tentativas = a.tentativas + 1
    from escolhidos e where a.id = e.id
    returning a.*
  )
  select coalesce(jsonb_agg(jsonb_build_object(
      'aviso', r.id, 'evento', r.evento, 'id_no_provedor', r.id_no_provedor, 'link', r.link_id, 'valor_centavos', r.valor_centavos,
      'pagamento', case when pg.id is null then null else jsonb_build_object(
        'id', pg.id, 'valor_centavos', pg.valor_centavos, 'situacao', pg.situacao, 'link', pg.link_id) end) order by r.recebido_em, r.id), '[]'::jsonb)
  into lote
  from reservados r left join public.loja_pagamentos pg on pg.link_id = r.link_id;
  return lote;
end;
$$;
drop function public.pix_carteira_da_loja(text,uuid);
drop function public.pix_carteira_conferir(uuid,text,date,bigint,text);
drop function public.pix_carteira_buscar(text,date);
drop function public.pix_carteira_vincular(text,uuid,uuid,uuid,jsonb,text,text,text);
drop table privado.pix_carteira_conferencias;
drop index privado.pix_carteira_cliente;
alter table privado.pix_carteira_tentativas drop column ciclo, drop column cliente_asaas;
