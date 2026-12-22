-- Cada aviso conserva os três IDs técnicos, separados das cobranças do site.
alter table privado.pagamento_avisos
  add column instrucao_pix text check (instrucao_pix ~ '^[A-Za-z0-9_-]{1,80}$'),
  add column autorizacao_da_instrucao text check (autorizacao_da_instrucao ~ '^[A-Za-z0-9_-]{1,80}$'),
  add column cobranca_da_instrucao text check (cobranca_da_instrucao ~ '^pay_[A-Za-z0-9_-]{1,76}$'),
  add column instrucao_ignorada_em timestamptz,
  add constraint pix_instrucao_origem check (
    num_nonnulls(instrucao_pix,autorizacao_da_instrucao,cobranca_da_instrucao) in (0,3)
    and (instrucao_pix is null or (conta_pix is not null and ambiente_pix is not null and id_no_provedor is null and link_id is null))
  );

-- Uma instrução por identificador na conta. Cada nova tentativa do provedor tem seu próprio ID.
create table privado.pix_carteira_instrucoes (
  conta text not null, ambiente text not null check (ambiente in ('sandbox','producao')),
  instrucao text not null, cobranca text not null,
  tentativa uuid not null references privado.pix_carteira_tentativas(id), parcela uuid not null,
  vencimento date not null, data_instrucao date not null, retentativa integer check (retentativa between 1 and 3),
  estado text not null check (estado in ('AWAITING_REQUEST','SCHEDULED','DONE','REFUSED','CANCELLED')),
  motivo_recusa text check (motivo_recusa is null or (motivo_recusa ~ '^[A-Z0-9_]{1,120}$' and estado='REFUSED')),
  primary key (conta,ambiente,instrucao),
  unique nulls not distinct (conta,ambiente,cobranca,retentativa),
  unique (conta,ambiente,cobranca,data_instrucao)
);
create index pix_instrucao_da_parcela on privado.pix_carteira_instrucoes(tentativa,parcela);
alter table privado.pix_carteira_instrucoes enable row level security;
revoke all on privado.pix_carteira_instrucoes from public,anon,authenticated;
comment on table privado.pix_carteira_instrucoes is 'Acesso só pelas funções de atualização do worker e de consulta da gerência da loja. Instruções reconsultadas na conta da autorização. Nenhum estado representa quitação da parcela.';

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
  v_ambiente text;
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
    'PIX_AUTOMATIC_RECURRING_PAYMENT_INSTRUCTION_CREATED','PIX_AUTOMATIC_RECURRING_PAYMENT_INSTRUCTION_SCHEDULED',
    'PIX_AUTOMATIC_RECURRING_PAYMENT_INSTRUCTION_REFUSED','PIX_AUTOMATIC_RECURRING_PAYMENT_INSTRUCTION_CANCELLED'
  ) then
    if exists(select 1 from unnest(array['conta','autorizacao','instrucao','cobranca']) as campo
        where jsonb_typeof(p_aviso->campo) is distinct from 'string' or (p_aviso->>campo) !~ '^[A-Za-z0-9_-]{1,80}$')
      or (p_aviso->>'cobranca') !~ '^pay_[A-Za-z0-9_-]{1,76}$' then
      raise exception 'Aviso de instrução inválido' using errcode='22023';
    end if;
    select ambiente into v_ambiente from privado.pagamento_pelo_site where provedor='asaas' and ligado for share;
    if not found then raise exception 'Configuração indisponível' using errcode='55000'; end if;
    insert into privado.pagamento_avisos as a(id,evento,conta_pix,ambiente_pix,instrucao_pix,autorizacao_da_instrucao,cobranca_da_instrucao)
      values(p_aviso->>'id',p_aviso->>'evento',p_aviso->>'conta',v_ambiente,
        p_aviso->>'instrucao',p_aviso->>'autorizacao',p_aviso->>'cobranca')
    on conflict(id) do update set conta_pix=excluded.conta_pix, ambiente_pix=excluded.ambiente_pix,
      instrucao_pix=excluded.instrucao_pix, autorizacao_da_instrucao=excluded.autorizacao_da_instrucao,
      cobranca_da_instrucao=excluded.cobranca_da_instrucao, instrucao_ignorada_em=a.processado_em,
      processado_em=null, resultado=null, tentativas=0, reservado_ate=null
    -- A versão antiga descartava os IDs da instrução. Só uma reentrega autenticada pode recuperá-los.
    where a.evento=excluded.evento and a.instrucao_pix is null and a.conta_pix is null
      and a.link_id is null and a.id_no_provedor is null and (a.resultado is null or a.resultado='sem_link');
    if found then return 'instrucao_guardada'; end if;
    if exists(select 1 from privado.pagamento_avisos where id=p_aviso->>'id' and evento=p_aviso->>'evento'
      and conta_pix=p_aviso->>'conta' and ambiente_pix=v_ambiente and instrucao_pix=p_aviso->>'instrucao'
      and autorizacao_da_instrucao=p_aviso->>'autorizacao' and cobranca_da_instrucao=p_aviso->>'cobranca')
    then return 'instrucao_repetida'; end if;
    raise exception 'Identidade da instrução divergente' using errcode='22023';
  end if;
  if exists(select 1 from privado.pagamento_avisos where id=p_aviso->>'id' and instrucao_pix is not null) then
    raise exception 'Evento divergente' using errcode='22023';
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
    where a.processado_em is null and (a.reservado_ate is null or a.reservado_ate < now()) and a.tentativas < 20
      and (a.conta_pix is null or (
        a.ambiente_pix='sandbox' and exists(select 1 from privado.pagamento_pelo_site cfg
          where cfg.provedor='asaas' and cfg.ligado and cfg.ambiente=a.ambiente_pix)
        and exists(select 1 from privado.pix_carteira_tentativas t
          where t.autorizacao=coalesce(a.autorizacao_da_instrucao,a.id_no_provedor) and t.conta_pix=a.conta_pix and t.ambiente_pix=a.ambiente_pix)))
      and (pg.id is not null or (a.link_id is null and exists(
        select 1 from privado.pagamento_pelo_site cfg where cfg.provedor='asaas' and cfg.ligado and cfg.ambiente='sandbox')
        and exists(select 1 from privado.pix_carteira_tentativas t where t.cliente_asaas is not null))
        or a.recebido_em < now() - interval '1 hour')
    order by a.recebido_em, a.id
    limit least(greatest(coalesce(p_limite, 20), 1), 50)
    for update of a skip locked
  ), reservados as (
    update privado.pagamento_avisos a
    set reservado_ate = now() + interval '2 minutes',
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

-- A fila não reserva novamente um aviso que já completou as vinte tentativas.
-- O mesmo ID é idempotente. Eventos novos mantêm seus próprios registros e limites.
create index pagamento_avisos_pix_em_conferencia on privado.pagamento_avisos
  (conta_pix,ambiente_pix,(coalesce(autorizacao_da_instrucao,id_no_provedor)))
  where conta_pix is not null and processado_em is null and tentativas >= 20;

-- Um worker da versão anterior pode reservar a instrução durante a atualização.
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
  where a.id = p_aviso and a.processado_em is null and a.instrucao_pix is null;
  return found;
end;
$$;

create function public.pix_instrucao_do_aviso(p_aviso text) returns jsonb
language sql stable security definer set search_path='' as $$
  select jsonb_build_object('id',t.id,'autorizacao',t.autorizacao,'conta',a.conta_pix,
    'instrucao',a.instrucao_pix,'cobranca',a.cobranca_da_instrucao,'cliente',t.cliente_asaas,
    'contrato',(case when t.carteira='credito' then 'C' else 'L' end)||replace(t.contrato::text,'-',''),
    'inicio',t.inicio,'fim',t.fim,'frequencia',t.ciclo,'centavos',t.valor)
  from privado.pagamento_avisos a join privado.pix_carteira_tentativas t
    on t.autorizacao=a.autorizacao_da_instrucao and t.conta_pix=a.conta_pix and t.ambiente_pix=a.ambiente_pix
  where a.id=p_aviso and a.processado_em is null and a.ambiente_pix='sandbox' and a.instrucao_pix is not null
    and t.cliente_asaas is not null and t.ciclo is not null
    and exists(select 1 from privado.pagamento_pelo_site where provedor='asaas' and ligado and ambiente=a.ambiente_pix);
$$;

create function public.pix_instrucao_atualizar(p_aviso text,p_tentativa uuid,p_leitura jsonb)
returns boolean language plpgsql security definer set search_path='' as $$
declare
  a privado.pagamento_avisos; t privado.pix_carteira_tentativas; i privado.pix_carteira_instrucoes;
  v_resultado text; v_parcelas uuid[]; v_parcela uuid; v_proximo date; v_estado text:=p_leitura->>'estado'; v_motivo text:=p_leitura->>'motivo';
  v_vencimento date:=(p_leitura->>'vencimento')::date; v_data date:=(p_leitura->>'data')::date;
  v_valor bigint:=(p_leitura->>'centavos')::bigint; v_retry int:=(p_leitura->>'retentativa')::int;
begin
  if v_estado is null or v_estado not in ('AWAITING_REQUEST','SCHEDULED','REFUSED','CANCELLED','DONE')
    or v_vencimento is null or v_data is null or v_valor is null or v_valor<=0
    or not isfinite(v_data) or not isfinite(v_vencimento)
    or (v_motivo is not null and (v_estado<>'REFUSED' or v_motivo !~ '^[A-Z0-9_]{1,120}$'))
    or (v_retry is null and v_data<>v_vencimento)
    or (v_retry is not null and (v_retry not between 1 and 3 or v_data not between v_vencimento+1 and v_vencimento+7))
  then return false; end if;
  select * into a from privado.pagamento_avisos where id=p_aviso and instrucao_pix is not null
    and ambiente_pix='sandbox' for update;
  if not found then return false; end if;
  if a.processado_em is not null then return true; end if;
  if not exists(select 1 from privado.pagamento_pelo_site where provedor='asaas' and ligado and ambiente=a.ambiente_pix for share)
    then return false; end if;
  -- Uma cobrança e suas retentativas não podem ser atribuídas a parcelas de contratos diferentes.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(a.ambiente_pix||':'||a.conta_pix||':'||a.cobranca_da_instrucao,0));
  select * into t from privado.pix_carteira_tentativas where id=p_tentativa and conta_pix=a.conta_pix
    and ambiente_pix=a.ambiente_pix and autorizacao=a.autorizacao_da_instrucao and cliente_asaas is not null
    and v_vencimento>inicio and v_vencimento<=fim and valor=v_valor for update;
  if not found then return false; end if;

  -- Uma autorização reconhecida ainda pode pertencer a outra unidade ou ter parcela ambígua.
  if t.carteira='credito' then
    select min(vencimento) into v_proximo from privado.credito_parcelas where contrato_id=t.contrato and vencimento>v_vencimento;
    select array_agg(p.id) into v_parcelas from privado.credito_parcelas p
      join privado.credito_assinado c on c.id=p.contrato_id
      where c.id=t.contrato and c.unidade_id=t.unidade and c.cliente_id=t.cliente and p.vencimento=v_vencimento and p.principal=v_valor;
  else
    select min(vencimento) into v_proximo from public.locacao_parcelas where contrato_id=t.contrato and tipo='mensalidade' and vencimento>v_vencimento;
    select array_agg(p.id) into v_parcelas from public.locacao_parcelas p
      join public.locacao_contratos c on c.id=p.contrato_id
      where c.id=t.contrato and c.unidade_id=t.unidade and c.cliente_id=t.cliente and p.tipo='mensalidade'
        and p.vencimento=v_vencimento and p.valor_centavos=v_valor
        and (p.id_no_provedor is null or p.id_no_provedor=a.cobranca_da_instrucao);
  end if;
  if cardinality(v_parcelas) is distinct from 1 or (v_retry is not null and v_proximo is not null and v_data>=v_proximo)
    then return false; end if;
  v_parcela:=v_parcelas[1];
  if exists(select 1 from privado.pix_carteira_instrucoes x where x.conta=a.conta_pix and x.ambiente=a.ambiente_pix
    and ((x.cobranca=a.cobranca_da_instrucao and (x.retentativa is not distinct from v_retry or x.data_instrucao=v_data) and x.instrucao<>a.instrucao_pix)
      or (x.cobranca=a.cobranca_da_instrucao and (x.parcela<>v_parcela or x.tentativa<>t.id))
      or (x.tentativa=t.id and x.parcela=v_parcela and x.cobranca<>a.cobranca_da_instrucao)))
    or exists(select 1 from privado.pix_carteira_conferencias c where c.pagamento=a.cobranca_da_instrucao
      and (c.tentativa<>t.id or c.vencimento<>v_vencimento or c.valor<>v_valor))
    then return false; end if;
  -- O GET pode refletir o estado anterior ao aviso. Reconsultar, principalmente nas recusas e nos cancelamentos.
  if (a.evento='PIX_AUTOMATIC_RECURRING_PAYMENT_INSTRUCTION_SCHEDULED' and v_estado='AWAITING_REQUEST')
    or (a.evento='PIX_AUTOMATIC_RECURRING_PAYMENT_INSTRUCTION_REFUSED' and v_estado<>'REFUSED')
    or (a.evento='PIX_AUTOMATIC_RECURRING_PAYMENT_INSTRUCTION_CANCELLED' and v_estado<>'CANCELLED')
    then return false; end if;
  insert into privado.pix_carteira_instrucoes as x
    (conta,ambiente,instrucao,cobranca,tentativa,parcela,vencimento,data_instrucao,retentativa,estado,motivo_recusa)
    values(a.conta_pix,a.ambiente_pix,a.instrucao_pix,a.cobranca_da_instrucao,t.id,v_parcela,v_vencimento,v_data,v_retry,v_estado,v_motivo)
    on conflict(conta,ambiente,instrucao) do nothing;
  select * into strict i from privado.pix_carteira_instrucoes
    where conta=a.conta_pix and ambiente=a.ambiente_pix and instrucao=a.instrucao_pix for update;
  if (i.cobranca,i.tentativa,i.parcela,i.vencimento,i.data_instrucao,i.retentativa) is distinct from
    (a.cobranca_da_instrucao,t.id,v_parcela,v_vencimento,v_data,v_retry) then return false; end if;
  if (i.estado in ('REFUSED','CANCELLED','DONE') and i.estado<>v_estado)
     or (i.estado='SCHEDULED' and v_estado='AWAITING_REQUEST') then
    -- Preserve a leitura mais avançada. Se dois estados terminais discordarem, deixe o aviso para conferência.
    if v_estado in ('REFUSED','CANCELLED','DONE') then return false; end if;
    v_resultado:='instrucao_leitura_anterior';
  else
    v_resultado:='instrucao_'||lower(v_estado);
    update privado.pix_carteira_instrucoes set estado=v_estado,motivo_recusa=coalesce(v_motivo,i.motivo_recusa)
      where conta=i.conta and ambiente=i.ambiente and instrucao=i.instrucao;
  end if;
  update privado.pagamento_avisos set processado_em=now(),resultado=v_resultado,reservado_ate=null
    where id=p_aviso and processado_em is null;
  return found;
end;
$$;

create function public.pix_instrucoes_da_loja(p_carteira text,p_contrato uuid)
returns table(parcela uuid,vencimento date,data_instrucao date,estado text,motivo_recusa text,retentativa integer)
language plpgsql stable security definer set search_path='' as $$
declare u uuid:=public.unidade_atual();
begin
  if not privado.gerir_credito(u) then raise exception 'Sem acesso' using errcode='42501'; end if;
  return query select i.parcela,i.vencimento,i.data_instrucao,i.estado,i.motivo_recusa,i.retentativa
    from privado.pix_carteira_instrucoes i join privado.pix_carteira_tentativas t on t.id=i.tentativa
    where t.unidade=u and t.contrato=p_contrato and t.carteira=p_carteira and t.conta_pix=i.conta and t.ambiente_pix=i.ambiente
      and i.ambiente='sandbox'
    order by i.vencimento,i.data_instrucao,i.retentativa nulls first,i.instrucao;

  -- A última consulta ainda pode devolver uma prova válida durante sua reserva. Depois do
  -- limite, mantemos o aviso e seus identificadores para conferência, sem uma nova reserva.
  -- Só uma referência de autorização reconhecida no contrato permite exibir o aviso à loja.
  return query
    select distinct null::uuid, null::date, null::date,
      case when a.instrucao_pix is null then 'AUTORIZACAO_EM_CONFERENCIA' else 'INSTRUCAO_EM_CONFERENCIA' end,
      null::text, null::integer
    from privado.pix_carteira_tentativas t
    join privado.pagamento_avisos a on a.conta_pix=t.conta_pix and a.ambiente_pix=t.ambiente_pix
      and coalesce(a.autorizacao_da_instrucao,a.id_no_provedor)=t.autorizacao
    where t.unidade=u and t.contrato=p_contrato and t.carteira=p_carteira and t.ambiente_pix='sandbox'
      and a.processado_em is null and a.tentativas >= 20 and (a.reservado_ate is null or a.reservado_ate <= now())
      and ((t.carteira='credito' and exists(select 1 from privado.credito_assinado c
              where c.id=t.contrato and c.unidade_id=u and c.cliente_id=t.cliente))
        or (t.carteira='locacao' and exists(select 1 from public.locacao_contratos c
              where c.id=t.contrato and c.unidade_id=u and c.cliente_id=t.cliente)));
end;
$$;

revoke all on function public.pix_instrucao_do_aviso(text),public.pix_instrucao_atualizar(text,uuid,jsonb),
  public.pix_instrucoes_da_loja(text,uuid) from public,anon,authenticated;
grant execute on function public.pix_instrucao_do_aviso(text),public.pix_instrucao_atualizar(text,uuid,jsonb) to service_role;
grant execute on function public.pix_instrucoes_da_loja(text,uuid) to authenticated;
