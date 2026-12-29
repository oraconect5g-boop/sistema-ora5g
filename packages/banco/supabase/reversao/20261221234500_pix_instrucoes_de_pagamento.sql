do $$ begin
  lock table privado.pagamento_avisos, privado.pix_carteira_instrucoes in access exclusive mode;
  if exists(select 1 from privado.pagamento_avisos where instrucao_pix is not null)
    or exists(select 1 from privado.pix_carteira_instrucoes) then
    raise exception 'Há evidências de instrução Pix. Preserve-as antes de reverter.' using errcode='55000';
  end if;
  drop function public.pix_instrucoes_da_loja(text,uuid),public.pix_instrucao_atualizar(text,uuid,jsonb),public.pix_instrucao_do_aviso(text);
drop index privado.pagamento_avisos_pix_em_conferencia;
drop table privado.pix_carteira_instrucoes;
alter table privado.pagamento_avisos drop constraint pix_instrucao_origem,drop column instrucao_pix,
  drop column autorizacao_da_instrucao,drop column cobranca_da_instrucao,drop column instrucao_ignorada_em;
end $$;

create or replace function public.pagamento_aviso_receber(p_token text, p_aviso jsonb)
returns text
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_valor numeric;
  v_centavos bigint;
begin
  if not privado.segredo_confere('asaas_aviso', p_token) then
    raise exception 'Token do aviso não confere' using errcode = '42501';
  end if;
  if p_aviso is null or jsonb_typeof(p_aviso) <> 'object'
     or coalesce(p_aviso ->> 'id', '') !~ '^[!-~]{1,200}$' or coalesce(p_aviso ->> 'evento', '') !~ '^[A-Z_]{3,60}$'
     or coalesce(jsonb_typeof(p_aviso -> 'pagamento'), 'null') not in ('string', 'null')
     or coalesce(jsonb_typeof(p_aviso -> 'link'), 'null') not in ('string', 'null')
     or coalesce(jsonb_typeof(p_aviso -> 'valor'), 'null') not in ('number', 'null')
     or coalesce(jsonb_typeof(p_aviso -> 'situacao'), 'null') not in ('string', 'null') then
    raise exception 'Aviso inválido' using errcode = '22023';
  end if;
  if jsonb_typeof(p_aviso -> 'valor') = 'number' then
    v_valor := (p_aviso ->> 'valor')::numeric * 100;
    if v_valor < 0 or v_valor <> trunc(v_valor) or v_valor > 100000000000 then
      raise exception 'Aviso inválido' using errcode = '22023';
    end if;
    v_centavos := v_valor::bigint;
  end if;
  if p_aviso->>'evento' in (
    'PIX_AUTOMATIC_RECURRING_AUTHORIZATION_CREATED','PIX_AUTOMATIC_RECURRING_AUTHORIZATION_ACTIVATED',
    'PIX_AUTOMATIC_RECURRING_AUTHORIZATION_CANCELLED','PIX_AUTOMATIC_RECURRING_AUTHORIZATION_EXPIRED',
    'PIX_AUTOMATIC_RECURRING_AUTHORIZATION_REFUSED'
  ) then
    if coalesce(p_aviso->>'conta','') !~ '^[A-Za-z0-9_-]{1,80}$'
      or coalesce(p_aviso->>'autorizacao','') !~ '^[A-Za-z0-9_-]{1,80}$'
      or jsonb_typeof(p_aviso->'conta') <> 'string' or jsonb_typeof(p_aviso->'autorizacao') <> 'string'
    then raise exception 'Aviso de autorização inválido' using errcode='22023'; end if;
    insert into privado.pagamento_avisos(id,evento,id_no_provedor,conta_pix,ambiente_pix)
    select p_aviso->>'id',p_aviso->>'evento',p_aviso->>'autorizacao',p_aviso->>'conta',c.ambiente
    from privado.pagamento_pelo_site c where c.provedor='asaas' and c.ligado
    on conflict (id) do nothing;
    if found then return 'guardado'; end if;
    if exists(select 1 from privado.pagamento_avisos a where a.id=p_aviso->>'id' and a.evento=p_aviso->>'evento'
      and a.id_no_provedor=p_aviso->>'autorizacao' and a.conta_pix=p_aviso->>'conta') then return 'repetido'; end if;
    raise exception 'Evento divergente ou configuração indisponível' using errcode='22023';
  end if;
  begin
    insert into privado.pagamento_avisos (id, evento, id_no_provedor, link_id, valor_centavos, situacao_informada)
    values (p_aviso ->> 'id', p_aviso ->> 'evento', p_aviso ->> 'pagamento', p_aviso ->> 'link', v_centavos, p_aviso ->> 'situacao')
    on conflict (id) do nothing;
  exception when check_violation then
    raise exception 'Aviso inválido' using errcode = '22023';
  end;
  return case when found then 'guardado' else 'repetido' end;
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
    where a.processado_em is null and (a.reservado_ate is null or a.reservado_ate < now()) and (a.tentativas < 20 or a.conta_pix is not null)
      and (a.conta_pix is null or (
        a.ambiente_pix='sandbox' and exists(select 1 from privado.pagamento_pelo_site cfg
          where cfg.provedor='asaas' and cfg.ligado and cfg.ambiente=a.ambiente_pix)
        and exists(select 1 from privado.pix_carteira_tentativas t
          where t.autorizacao=a.id_no_provedor and t.conta_pix=a.conta_pix and t.ambiente_pix=a.ambiente_pix)))
      and (pg.id is not null or (a.link_id is null and exists(
        select 1 from privado.pagamento_pelo_site cfg where cfg.provedor='asaas' and cfg.ligado and cfg.ambiente='sandbox')
        and exists(select 1 from privado.pix_carteira_tentativas t where t.cliente_asaas is not null))
        or a.recebido_em < now() - interval '1 hour')
    order by a.recebido_em, a.id
    limit least(greatest(coalesce(p_limite, 20), 1), 50)
    for update of a skip locked
  ), reservados as (
    update privado.pagamento_avisos a
    set reservado_ate = now() + case when a.conta_pix is not null and a.tentativas >= 19 then interval '1 hour' else interval '2 minutes' end,
      tentativas = least(a.tentativas + 1,20)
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

create or replace function public.pagamento_aviso_concluir(p_aviso text, p_resultado text)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  if coalesce(p_resultado, '') !~ '^[a-z_]{3,40}$' then
    raise exception 'Resultado inválido' using errcode = '22023';
  end if;
  update privado.pagamento_avisos a set processado_em = now(), resultado = p_resultado, reservado_ate = null
  where a.id = p_aviso and a.processado_em is null;
  return found;
end;
$$;
