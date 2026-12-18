-- Conferência do Pix Automático em homologação. Sem baixar parcelas ou gravar documentos.
alter table privado.pix_carteira_tentativas add column cliente_asaas text check(cliente_asaas ~ '^cus_[a-zA-Z0-9_-]{1,76}$'),
  add column ciclo text check(ciclo in ('WEEKLY','MONTHLY','QUARTERLY','SEMIANNUALLY','ANNUALLY'));
create index pix_carteira_cliente on privado.pix_carteira_tentativas(cliente_asaas,inicio,fim);
create table privado.pix_carteira_conferencias (
 pagamento text primary key check(pagamento ~ '^pay_[a-zA-Z0-9_-]{1,76}$'),
 tentativa uuid not null references privado.pix_carteira_tentativas(id),
 vencimento date not null,
 situacao text not null check(situacao in ('pago','pendente','estornado','cancelado','desconhecida')),
 valor bigint not null check(valor>=0),
 verificado_em timestamptz not null default now()
);
create index pix_carteira_parcela on privado.pix_carteira_conferencias(tentativa,vencimento);
alter table privado.pix_carteira_conferencias enable row level security;
revoke all on privado.pix_carteira_conferencias from public,anon,authenticated;
comment on table privado.pix_carteira_conferencias is 'Última consulta por pagamento. Não constitui baixa ou lançamento de caixa.';

create function public.pix_carteira_vincular(p_carteira text,p_contrato uuid,p_unidade uuid,p_cliente uuid,p_parcelas jsonb,
  p_asaas text,p_documento text,p_ciclo text) returns uuid language plpgsql security definer set search_path='' as $$
declare t uuid;
begin
  if p_asaas is null or p_ciclo is null or coalesce(p_documento,'') !~ '^([0-9]{11}|[0-9]{14})$' then return null; end if;
  perform 1 from public.clientes c join public.unidades u on u.organizacao_id=c.organizacao_id
    where c.id=p_cliente and u.id=p_unidade and u.status='ativa' and c.situacao='ativo'
    and c.documento_resumo=privado.cliente_resumo(c.organizacao_id,'documento',p_documento) for share of c,u;
  if not found then return null; end if;
  t:=public.pix_carteira_reservar(p_carteira,p_contrato,p_unidade,p_cliente,p_parcelas);
  update privado.pix_carteira_tentativas set cliente_asaas=p_asaas,ciclo=p_ciclo where id=t;
  return t;
end;
$$;
create function public.pix_carteira_buscar(p_cliente text,p_dia date) returns jsonb language sql stable security definer set search_path='' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id',id,'autorizacao',autorizacao,'cliente',cliente_asaas,
    'contrato',(case when carteira='credito' then 'C' else 'L' end)||replace(contrato::text,'-',''),
    'inicio',inicio,'fim',fim,'frequencia',ciclo,'centavos',valor)), '[]'::jsonb)
  from privado.pix_carteira_tentativas where cliente_asaas=p_cliente and p_dia between inicio and fim and autorizacao is not null;
$$;
create function public.pix_carteira_conferir(p_tentativa uuid,p_pagamento text,p_dia date,p_valor bigint,p_situacao text)
returns boolean language plpgsql security definer set search_path='' as $$
begin
  perform 1 from privado.pix_carteira_tentativas where id=p_tentativa and autorizacao is not null
    and cliente_asaas is not null and p_dia between inicio and fim for update;
  if not found then return false; end if;
  insert into privado.pix_carteira_conferencias as c(pagamento,tentativa,vencimento,valor,situacao)
    values(p_pagamento,p_tentativa,p_dia,p_valor,p_situacao)
    on conflict(pagamento) do update set situacao=case when c.situacao in ('estornado','cancelado','desconhecida')
      and excluded.situacao='pago' then 'desconhecida' else excluded.situacao end,verificado_em=now()
    where c.tentativa=excluded.tentativa and c.vencimento=excluded.vencimento and c.valor=excluded.valor;
  return found;
end;
$$;

create function public.pix_carteira_da_loja(p_carteira text,p_contrato uuid)
returns table(vencimento date,situacao text) language plpgsql stable security definer set search_path='' as $$
declare u uuid:=public.unidade_atual();
begin
  if not privado.gerir_credito(u) then raise exception 'Sem acesso' using errcode='42501'; end if;
  return query
  with dados as (
    select c.vencimento as dia,c.situacao as estado,c.valor=t.valor as confere,
      case when t.carteira='credito' then (select p.quitada_em is null from privado.credito_parcelas p
        where p.contrato_id=t.contrato and p.vencimento=c.vencimento and p.principal=t.valor)
      else (select p.situacao='aberta' from public.locacao_parcelas p join public.locacao_contratos l on l.id=p.contrato_id
        where p.contrato_id=t.contrato and p.tipo='mensalidade' and p.vencimento=c.vencimento
        and p.valor_centavos=t.valor and l.situacao='ativo' limit 1) end as aberta
    from privado.pix_carteira_tentativas t join privado.pix_carteira_conferencias c on c.tentativa=t.id
    where t.unidade=u and t.carteira=p_carteira and t.contrato=p_contrato)
  select dia,case when count(*)>1 then 'duplicidade' when not bool_and(confere) then 'valor_divergente'
    when min(estado)='estornado' then 'estornado' when bool_and(aberta) is not true then 'revisar_parcela'
    else min(estado) end from dados group by dia order by dia;
end;
$$;
revoke all on function public.pix_carteira_vincular(text,uuid,uuid,uuid,jsonb,text,text,text),public.pix_carteira_buscar(text,date),
  public.pix_carteira_conferir(uuid,text,date,bigint,text),public.pix_carteira_da_loja(text,uuid) from public,anon,authenticated;
grant execute on function public.pix_carteira_vincular(text,uuid,uuid,uuid,jsonb,text,text,text),public.pix_carteira_buscar(text,date),
  public.pix_carteira_conferir(uuid,text,date,bigint,text) to service_role;
grant execute on function public.pix_carteira_da_loja(text,uuid) to authenticated;

-- Aviso sem link de contrato em sandbox não precisa esperar a criação de um link do site.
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
      and (pg.id is not null or (a.link_id is null and exists(
        select 1 from privado.pagamento_pelo_site cfg where cfg.provedor='asaas' and cfg.ligado and cfg.ambiente='sandbox')
        and exists(select 1 from privado.pix_carteira_tentativas t where t.cliente_asaas is not null))
        or a.recebido_em < now() - interval '1 hour')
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
