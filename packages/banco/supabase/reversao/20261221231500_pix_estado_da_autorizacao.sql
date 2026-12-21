-- Não descartar o histórico de conta e de avisos se a versão já recebeu dados.
do $$ begin
  if exists(select 1 from privado.pagamento_avisos where conta_pix is not null)
    or exists(select 1 from privado.pix_carteira_tentativas where conta_pix is not null)
    then raise exception 'Preserve as evidências de Pix antes de reverter' using errcode='55000'; end if;
end; $$;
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

create or replace function public.pix_adesao_teste(p_carteira text,p_contrato uuid,p_unidade uuid,p_asaas text default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare cl uuid; pedido privado.pix_adesoes_teste; dia date:=privado.locacao_hoje();
begin
 if not privado.gerir_credito(p_unidade) then raise exception 'Sem acesso' using errcode='42501'; end if;
 if not exists(select 1 from privado.pagamento_pelo_site where provedor='asaas' and ligado and ambiente='sandbox')
 then return null; end if;
 select * into pedido from privado.pix_adesoes_teste where unidade=p_unidade and contrato=p_contrato and carteira=p_carteira;
 if found then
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
drop function public.pix_autorizacao_atualizar(text,uuid,text),public.pix_autorizacao_do_aviso(text),public.pix_responder_na_conta(uuid,text,text,text,text);
alter table privado.pix_carteira_tentativas drop column conta_pix,drop column ambiente_pix;
alter table privado.pagamento_avisos drop column conta_pix,drop column ambiente_pix;

create or replace function public.pix_teste_resultado(p_id uuid,p_estado text,p_codigo text) returns boolean
language plpgsql security definer set search_path='' as $$
begin
 if p_estado is null or p_estado not in ('CREATED','ACTIVE','REFUSED','CANCELLED','EXPIRED','conferir','invalido','recusado','indisponivel')
   or (p_codigo is not null and (p_estado<>'CREATED' or p_codigo not like '000201%' or length(p_codigo)>4096))
 then return false; end if;
 update privado.pix_adesoes_teste set resposta=p_estado,codigo=p_codigo where id=p_id and iniciado_em is not null and resposta is null;
 return found;
end;
$$;
