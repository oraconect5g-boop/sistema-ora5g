-- A origem de cada aviso é capturada no recebimento. Tentativas históricas sem conta ficam sem associação.
alter table privado.pagamento_avisos
  add column conta_pix text check (conta_pix ~ '^[A-Za-z0-9_-]{1,80}$'),
  add column ambiente_pix text check (ambiente_pix in ('sandbox','producao'));
alter table privado.pix_carteira_tentativas
  add column conta_pix text check (conta_pix ~ '^[A-Za-z0-9_-]{1,80}$'),
  add column ambiente_pix text check (ambiente_pix in ('sandbox','producao')),
  add constraint pix_tentativa_origem_completa check ((conta_pix is null) = (ambiente_pix is null));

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

-- Só as tentativas cuja autorização foi criada na conta identificada pela mesma credencial.
create function public.pix_responder_na_conta(p_id uuid,p_estado text,p_autorizacao text,p_conta text,p_ambiente text)
returns boolean language plpgsql security definer set search_path='' as $$
begin
  if p_ambiente is distinct from 'sandbox' or coalesce(p_conta,'') !~ '^[A-Za-z0-9_-]{1,80}$' or p_autorizacao is null or not exists(
    select 1 from privado.pagamento_pelo_site where provedor='asaas' and ligado and ambiente='sandbox'
  ) then return false; end if;
  if not public.pix_carteira_responder(p_id,p_estado,p_autorizacao) then return false; end if;
  update privado.pix_carteira_tentativas set conta_pix=p_conta,ambiente_pix=p_ambiente where id=p_id;
  return true;
end;
$$;

create function public.pix_autorizacao_do_aviso(p_aviso text)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare a privado.pagamento_avisos; t privado.pix_carteira_tentativas;
begin
  select * into a from privado.pagamento_avisos where id=p_aviso and processado_em is null;
  if not found or a.ambiente_pix is distinct from 'sandbox' or a.conta_pix is null or not exists(
    select 1 from privado.pagamento_pelo_site where provedor='asaas' and ligado and ambiente='sandbox'
  ) then return to_jsonb('sem_vinculo'::text); end if;
  select * into t from privado.pix_carteira_tentativas where autorizacao=a.id_no_provedor;
  if not found then
    -- A Asaas pode entregar o aviso antes de a resposta da criação chegar.
    return to_jsonb('reconsultar'::text);
  end if;
  if t.ambiente_pix is distinct from a.ambiente_pix or t.conta_pix is distinct from a.conta_pix or t.cliente_asaas is null or t.ciclo is null
    then return to_jsonb('sem_vinculo'::text); end if;
  return jsonb_build_object('id',t.id,'autorizacao',t.autorizacao,'conta',a.conta_pix,
    'cliente',t.cliente_asaas,'contrato',(case when t.carteira='credito' then 'C' else 'L' end)||replace(t.contrato::text,'-',''),
    'inicio',t.inicio,'fim',t.fim,'frequencia',t.ciclo,'centavos',t.valor);
end;
$$;

create function public.pix_autorizacao_atualizar(p_aviso text,p_tentativa uuid,p_estado text)
returns boolean language plpgsql security definer set search_path='' as $$
declare a privado.pagamento_avisos; t privado.pix_carteira_tentativas; resultado text;
begin
  if p_estado is null or p_estado not in ('CREATED','ACTIVE','CANCELLED','EXPIRED','REFUSED') then return false; end if;
  select * into a from privado.pagamento_avisos where id=p_aviso and ambiente_pix='sandbox' and conta_pix is not null for update;
  if not found then return false; end if;
  if a.processado_em is not null then return true; end if;
  if not exists(select 1 from privado.pagamento_pelo_site where provedor='asaas' and ligado and ambiente='sandbox' for share)
    then return false; end if;
  select * into t from privado.pix_carteira_tentativas where id=p_tentativa
    and autorizacao=a.id_no_provedor and ambiente_pix=a.ambiente_pix and conta_pix=a.conta_pix for update;
  if not found then return false; end if;
  -- O aviso pode ter chegado antes de a consulta refletir o avanço. O estado do aviso
  -- não se aplica sozinho: a reserva expira e o worker volta a consultar o recurso.
  if (p_estado='CREATED' and a.evento<>'PIX_AUTOMATIC_RECURRING_AUTHORIZATION_CREATED')
    or (p_estado='ACTIVE' and a.evento in (
      'PIX_AUTOMATIC_RECURRING_AUTHORIZATION_CANCELLED','PIX_AUTOMATIC_RECURRING_AUTHORIZATION_EXPIRED',
      'PIX_AUTOMATIC_RECURRING_AUTHORIZATION_REFUSED')) then return false; end if;
  if t.estado = p_estado or t.estado='CREATED' or (t.estado='ACTIVE' and p_estado in ('CANCELLED','EXPIRED')) then
    update privado.pix_carteira_tentativas set estado=p_estado,respondido_em=now() where id=t.id and estado<>p_estado;
    resultado:='autorizacao_'||lower(p_estado);
  else
    -- Um GET mais antigo pode chegar depois do GET que já confirmou a situação terminal.
    resultado:='autorizacao_estado_divergente';
  end if;
  return public.pagamento_aviso_concluir(p_aviso,resultado);
end;
$$;
revoke all on function public.pix_responder_na_conta(uuid,text,text,text,text),public.pix_autorizacao_do_aviso(text),
  public.pix_autorizacao_atualizar(text,uuid,text) from public,anon,authenticated;
grant execute on function public.pix_responder_na_conta(uuid,text,text,text,text),public.pix_autorizacao_do_aviso(text),
  public.pix_autorizacao_atualizar(text,uuid,text) to service_role;

create or replace function public.pix_adesao_teste(p_carteira text,p_contrato uuid,p_unidade uuid,p_asaas text default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare confirmado text; cl uuid; pedido privado.pix_adesoes_teste; dia date:=privado.locacao_hoje();
begin
 if not privado.gerir_credito(p_unidade) then raise exception 'Sem acesso' using errcode='42501'; end if;
 if not exists(select 1 from privado.pagamento_pelo_site where provedor='asaas' and ligado and ambiente='sandbox')
 then return null; end if;
 select * into pedido from privado.pix_adesoes_teste where unidade=p_unidade and contrato=p_contrato and carteira=p_carteira;
 if found then
   select t.estado into confirmado from privado.pix_carteira_tentativas t
   where t.contrato=p_contrato and t.carteira=p_carteira and t.unidade=p_unidade
     and t.ambiente_pix='sandbox' and t.conta_pix is not null and t.estado in ('ACTIVE','CANCELLED','REFUSED','EXPIRED');
   if found then return jsonb_build_object('estado',confirmado,'codigo',null); end if;
   return jsonb_build_object('estado',case
     when pedido.iniciado_em is null and pedido.solicitado_em<now()-interval '2 minutes' then 'expirado'
     when pedido.iniciado_em<now()-interval '5 minutes' then 'conferir'
     else coalesce(pedido.resposta,'aguardando') end,
     'codigo',case when pedido.iniciado_em>now()-interval '5 minutes' and pedido.resposta='CREATED'
       and not exists(select 1 from privado.pix_carteira_tentativas t join privado.pix_carteira_conferencias c on c.tentativa=t.id
         where t.contrato=p_contrato and t.carteira=p_carteira) then pedido.codigo end);
 end if;
 if p_carteira='credito' then
   select cliente_id into cl from privado.credito_assinado where id=p_contrato and unidade_id=p_unidade
     and (select min(vencimento) from privado.credito_parcelas where contrato_id=p_contrato and quitada_em is null)=dia;
 elsif p_carteira='locacao' then
   select cliente_id into cl from public.locacao_contratos where id=p_contrato and unidade_id=p_unidade and situacao='ativo'
     and (select min(vencimento) from public.locacao_parcelas where contrato_id=p_contrato and tipo='mensalidade' and situacao='aberta')=dia;
 end if;
 if cl is null or not exists(select 1 from public.clientes where id=cl and situacao='ativo' and documento_resumo is not null)
   or exists(select 1 from privado.pix_carteira_tentativas where contrato=p_contrato and carteira=p_carteira) then return null; end if;
 if p_asaas is null then return jsonb_build_object('estado','disponivel'); end if;
 insert into privado.pix_adesoes_teste(contrato,carteira,unidade,cliente,solicitado_por,asaas)
   values(p_contrato,p_carteira,p_unidade,cl,auth.uid(),p_asaas) on conflict do nothing;
 return jsonb_build_object('estado','aguardando');
end;
$$;

-- Avisos sem vínculo aguardam na fila original, sem gastar as tentativas de leitura.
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

create or replace function public.pix_teste_resultado(p_id uuid,p_estado text,p_codigo text) returns boolean
language plpgsql security definer set search_path='' as $$
begin
 -- Somente antes de qualquer reserva da carteira. Mantém a janela autorizada pela gerência.
 if p_estado='aguardar_conta' and p_codigo is null then
   update privado.pix_adesoes_teste p set iniciado_em=null where p.id=p_id
     and p.iniciado_em is not null and p.resposta is null and not exists(
       select 1 from privado.pix_carteira_tentativas t where t.carteira=p.carteira and t.contrato=p.contrato);
   return found;
 end if;
 if p_estado is null or p_estado not in ('CREATED','ACTIVE','REFUSED','CANCELLED','EXPIRED','conferir','invalido','recusado','indisponivel')
   or (p_codigo is not null and (p_estado<>'CREATED' or p_codigo not like '000201%' or length(p_codigo)>4096))
 then return false; end if;
 update privado.pix_adesoes_teste set resposta=p_estado,codigo=p_codigo where id=p_id and iniciado_em is not null and resposta is null;
 return found;
end;
$$;
