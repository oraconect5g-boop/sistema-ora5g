-- Uma tentativa por contrato. Resposta perdida exige conferência antes de qualquer reenvio.
create table privado.pix_carteira_tentativas (
  id uuid primary key default gen_random_uuid(),
  carteira text not null check (carteira in ('locacao','credito')),
  contrato uuid not null,
  unidade uuid not null,
  cliente uuid not null,
  inicio date not null, fim date not null check (fim>inicio),
  valor bigint not null check(valor>0),
  estado text not null default 'enviando' check (estado in
    ('enviando','conferir','recusado','CREATED','ACTIVE','REFUSED','CANCELLED','EXPIRED')),
  autorizacao text unique check (autorizacao ~ '^[A-Za-z0-9_-]{1,80}$'),
  criado_em timestamptz not null default now(), respondido_em timestamptz,
  unique(carteira,contrato)
);
alter table privado.pix_carteira_tentativas enable row level security;
revoke all on privado.pix_carteira_tentativas from public,anon,authenticated;
comment on table privado.pix_carteira_tentativas is 'Uso exclusivo do processamento financeiro. Sem QR, chave ou baixa automática.';

create function public.pix_carteira_reservar(p_carteira text,p_contrato uuid,p_unidade uuid,p_cliente uuid,p_parcelas jsonb)
returns uuid language plpgsql security definer set search_path='' as $$
declare lista jsonb; tentativa uuid; primeira date; ultima date; minimo bigint; maximo bigint; n int; anterior int;
begin
  if p_carteira='locacao' then
    perform 1 from public.locacao_contratos where id=p_contrato and unidade_id=p_unidade
      and cliente_id=p_cliente and situacao='ativo' for update;
    if not found then return null; end if;
    perform 1 from public.locacao_parcelas where contrato_id=p_contrato order by numero for update;
    if exists(select 1 from public.locacao_parcelas where contrato_id=p_contrato and tipo='mensalidade'
      and (situacao='cancelada' or (situacao='aberta' and id_no_provedor is not null))) then return null; end if;
    select jsonb_agg(jsonb_build_object('id',id,'numero',numero,'vencimento',vencimento,
      'centavos',valor_centavos,'situacao',situacao,'tipo',tipo) order by numero) into lista
      from public.locacao_parcelas where contrato_id=p_contrato and tipo='mensalidade';
  elsif p_carteira='credito' then
    perform 1 from privado.credito_assinado where id=p_contrato and unidade_id=p_unidade and cliente_id=p_cliente for update;
    if not found then return null; end if;
    perform 1 from privado.credito_parcelas where contrato_id=p_contrato order by numero for update;
    select jsonb_agg(jsonb_build_object('id',id,'numero',numero,'vencimento',vencimento,
      'centavos',principal,'situacao',case when quitada_em is null then 'aberta' else 'paga' end,'tipo','credito') order by numero)
      into lista from privado.credito_parcelas where contrato_id=p_contrato;
  else return null;
  end if;
  if lista is null or lista is distinct from p_parcelas then return null; end if;
  select min(vencimento) filter(where situacao='aberta'),max(vencimento) filter(where situacao='aberta'),
    min(centavos),max(centavos),count(*) filter(where situacao='aberta'),
    max(numero) filter(where situacao='paga') into primeira,ultima,minimo,maximo,n,anterior
    from jsonb_to_recordset(lista) as t(numero int,vencimento date,centavos bigint,situacao text);
  if n<2 or n+coalesce(anterior,0)<>jsonb_array_length(lista) or minimo<>maximo
    or primeira<>privado.locacao_hoje() then return null; end if;
  insert into privado.pix_carteira_tentativas(carteira,contrato,unidade,cliente,inicio,fim,valor)
    values(p_carteira,p_contrato,p_unidade,p_cliente,primeira,ultima,minimo)
    on conflict(carteira,contrato) do nothing returning id into tentativa;
  return tentativa;
end;
$$;

create function public.pix_carteira_responder(p_id uuid,p_estado text,p_autorizacao text)
returns boolean language plpgsql security definer set search_path='' as $$
begin
  if p_estado is null or p_estado not in ('conferir','recusado','CREATED','ACTIVE','REFUSED','CANCELLED','EXPIRED')
    or (p_estado in ('conferir','recusado'))<>(p_autorizacao is null) then return false; end if;
  update privado.pix_carteira_tentativas set estado=p_estado,autorizacao=p_autorizacao,respondido_em=now()
    where id=p_id and estado='enviando';
  return found;
end;
$$;
revoke all on function public.pix_carteira_reservar(text,uuid,uuid,uuid,jsonb),public.pix_carteira_responder(uuid,text,text) from public,anon,authenticated;
grant execute on function public.pix_carteira_reservar(text,uuid,uuid,uuid,jsonb),public.pix_carteira_responder(uuid,text,text) to service_role;
