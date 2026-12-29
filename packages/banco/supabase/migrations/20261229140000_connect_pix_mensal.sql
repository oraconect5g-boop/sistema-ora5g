-- Adesão mensal Connect: configuração vazia por padrão; nenhum pagamento ou integração é ligado.
create table privado.connect_pix_contas (
 unidade_id uuid primary key, organizacao_id uuid not null,
 conta text not null check(conta ~ '^[A-Za-z0-9_-]{1,80}$'), ambiente text not null check(ambiente in ('sandbox','producao')),
 habilitada boolean not null default false, elegibilidade_verificada_em timestamptz, elegibilidade_valida_ate timestamptz, elegibilidade_evidencia text,
 check(not habilitada or (elegibilidade_verificada_em is not null and elegibilidade_valida_ate is not null and elegibilidade_valida_ate>elegibilidade_verificada_em and length(btrim(coalesce(elegibilidade_evidencia,'')))>=5)),
 foreign key(unidade_id,organizacao_id) references public.unidades(id,organizacao_id)
);
create index connect_pix_contas_unidade_org on privado.connect_pix_contas(unidade_id,organizacao_id);
-- Vínculo explícito já conferido na conta recebedora, provisionado somente depois da homologação.
create table privado.connect_pix_clientes (
 organizacao_id uuid not null, cliente_id uuid not null, conta text not null,
 ambiente text not null check(ambiente in ('sandbox','producao')),
 cliente_asaas text not null check(cliente_asaas ~ '^cus_[A-Za-z0-9_-]{1,76}$'),
 primary key(cliente_id,organizacao_id,ambiente,conta), unique(ambiente,conta,cliente_asaas),
 foreign key(cliente_id,organizacao_id) references public.clientes(id,organizacao_id)
);
alter table privado.connect_pix_clientes enable row level security;
revoke all on privado.connect_pix_clientes from public,anon,authenticated;
comment on table privado.connect_pix_clientes is 'Vínculo autenticado de clientes, acesso só por função.';
create table privado.connect_pix_mensal (
 id uuid primary key default gen_random_uuid(), chave uuid not null unique,
 organizacao_id uuid not null, unidade_id uuid not null, cliente_id uuid not null,
 tipo text not null default 'plano' check(tipo='plano'), plano text not null,
 linha text not null check(linha ~ '^[1-9]{2}9?[0-9]{8}$'), valor_centavos bigint not null check(valor_centavos>0), inicio date not null,
 termos text not null check(termos='connect-mensal-pix-v1'), solicitado_por uuid not null references public.perfis_usuario(id),
 solicitado_em timestamptz not null default now(), conta text not null, ambiente text not null check(ambiente in ('sandbox','producao')),
 cliente_asaas text check(cliente_asaas ~ '^cus_[A-Za-z0-9_-]{1,76}$'),
 estado text not null default 'solicitada' check(estado in ('solicitada','enviando','conferir','CREATED','ACTIVE','REFUSED','CANCELLED','EXPIRED','recusada')),
 autorizacao text check(autorizacao ~ '^[A-Za-z0-9_-]{1,80}$'), assinatura text, conciliacao text,
 codigo text, expira_em timestamptz, reservado_em timestamptz, reconsulta_ate timestamptz, reconsultas int not null default 0, cancelamento_solicitado_em timestamptz, cancelamento_enviado_em timestamptz, cancelamento_reconsulta_ate timestamptz, liberada_em timestamptz,
 foreign key(unidade_id,organizacao_id) references public.unidades(id,organizacao_id),
 foreign key(cliente_id,organizacao_id) references public.clientes(id,organizacao_id),
 foreign key(organizacao_id,tipo,plano) references public.connect_referencias(organizacao_id,tipo,codigo), unique(ambiente,conta,autorizacao)
);
create unique index connect_pix_mensal_linha_aberta on privado.connect_pix_mensal(organizacao_id,linha)
 where liberada_em is null;
create index connect_pix_mensal_cliente on privado.connect_pix_mensal(cliente_id,organizacao_id);
create index connect_pix_mensal_unidade on privado.connect_pix_mensal(unidade_id,organizacao_id);
create index connect_pix_mensal_plano on privado.connect_pix_mensal(organizacao_id,tipo,plano);
create index connect_pix_mensal_autor on privado.connect_pix_mensal(solicitado_por);
create table privado.connect_pix_ciclos (
 adesao_id uuid not null references privado.connect_pix_mensal(id), ciclo date not null, ambiente text not null, conta text not null,
 pagamento text not null check(pagamento ~ '^pay_[A-Za-z0-9_-]{1,76}$'), valor_centavos bigint not null check(valor_centavos>0),
 situacao text not null check(situacao in ('pago','pendente','estornado','cancelado','desconhecida','vencido')),
 pago_confirmado_em timestamptz, conferido_em timestamptz not null default now(), primary key(adesao_id,ciclo), unique(ambiente,conta,pagamento)
);
alter table privado.connect_pix_contas enable row level security;
alter table privado.connect_pix_mensal enable row level security;
alter table privado.connect_pix_ciclos enable row level security;
revoke all on privado.connect_pix_contas,privado.connect_pix_mensal,privado.connect_pix_ciclos from public,anon,authenticated;
comment on table privado.connect_pix_contas is 'Conta homologada por loja; acesso só por função.';
comment on table privado.connect_pix_mensal is 'Adesão e autorização mensal; acesso só por função.';
comment on table privado.connect_pix_ciclos is 'Conferência financeira separada; acesso só por função.';

-- Cotação comercial mensal vigente; sem revisão específica, usa o preço vigente do serviço REC.
create function public.connect_pix_mensal_cotacao(p_unidade uuid,p_plano text) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare org uuid; variante uuid; valor bigint; c record; ligada boolean;
begin
 select u.organizacao_id into org from public.unidades u where u.id=p_unidade and u.status='ativa' and u.tipo='loja_fisica';
 if org is null or p_unidade is distinct from (select public.unidade_atual()) or not public.tem_permissao('connect.operar',p_unidade) then
  raise exception 'Sem acesso à loja do turno' using errcode='42501'; end if;
 select v.id into variante from public.variantes v join public.produtos p on p.id=v.produto_id
 join public.connect_referencias r on r.organizacao_id=v.organizacao_id and r.tipo='plano' and r.codigo=p_plano and r.ativo
 where v.organizacao_id=org and v.sku='REC-'||p_plano and v.ativa and p.ativo and p.tipo='recarga';
 if variante is null then return null; end if;
 select * into c from public.connect_condicao_do_plano(p_unidade,p_plano,'mensal');
 if c.valor_centavos is not null then valor:=c.valor_centavos; else valor:=public.preco_vigente(variante,p_unidade,'loja'); end if;
 select exists(select 1 from privado.connect_pix_contas x where x.unidade_id=p_unidade and x.organizacao_id=org and x.habilitada and x.ambiente='sandbox' and x.elegibilidade_verificada_em<=now() and x.elegibilidade_valida_ate>now()) into ligada;
 return jsonb_build_object('valor_centavos',valor,'habilitada',ligada and coalesce(valor>0,false));
end; $$;

-- Solicitação registra a versão da oferta, a autorização real só vem do provedor. Sem conta habilitada, não grava.
create function public.connect_pix_mensal_pedir(p_unidade uuid,p_plano text,p_cliente uuid,p_linha text,p_valor bigint,p_termos text,p_chave uuid)
returns uuid language plpgsql volatile security definer set search_path='' as $$
declare c privado.connect_pix_contas; a privado.connect_pix_mensal; cotacao jsonb; novo uuid;
begin
 cotacao:=public.connect_pix_mensal_cotacao(p_unidade,p_plano);
 if p_chave is null or p_termos is distinct from 'connect-mensal-pix-v1' or coalesce(p_linha,'') !~ '^[1-9]{2}9?[0-9]{8}$' then
  raise exception 'Revise os dados da adesão' using errcode='22023'; end if;
 perform pg_advisory_xact_lock(hashtextextended(p_chave::text,0));
 select * into a from privado.connect_pix_mensal where chave=p_chave;
 if found then
  if (a.unidade_id,a.plano,a.cliente_id,a.linha,a.valor_centavos,a.termos,a.solicitado_por) is distinct from
   (p_unidade,p_plano,p_cliente,p_linha,p_valor,p_termos,(select auth.uid())) then raise exception 'Envio já registrado com outros dados' using errcode='22023'; end if;
  return a.id;
 end if;
 select * into c from privado.connect_pix_contas where unidade_id=p_unidade and habilitada and ambiente='sandbox' and elegibilidade_verificada_em<=now() and elegibilidade_valida_ate>now() for share;
 if not found or cotacao->>'habilitada' is distinct from 'true' then raise exception 'Pix Automático não homologado nesta loja' using errcode='55000'; end if;
 if p_valor is null or p_valor<=0 or p_valor is distinct from (cotacao->>'valor_centavos')::bigint then raise exception 'O preço mudou; confira novamente' using errcode='22023'; end if;
 if not exists(select 1 from public.clientes cl where cl.id=p_cliente and cl.organizacao_id=c.organizacao_id and cl.situacao='ativo' and cl.documento_resumo is not null) then
  raise exception 'Cliente indisponível ou sem documento para o Pix Automático' using errcode='22023'; end if;
 if not exists(select 1 from privado.connect_pix_clientes v where v.cliente_id=p_cliente and v.organizacao_id=c.organizacao_id and v.conta=c.conta and v.ambiente=c.ambiente) then
  raise exception 'Cliente ainda sem vínculo homologado na conta recebedora' using errcode='55000'; end if;
 -- Mesmo um terminal pode ter pagamento/instrução pendente. Sem conciliação e liberação explícita, bloqueia outra adesão.
 perform pg_advisory_xact_lock(hashtextextended(c.organizacao_id::text||':'||p_linha,2));
 if exists(select 1 from privado.connect_pix_mensal existente where existente.organizacao_id=c.organizacao_id and existente.linha=p_linha and existente.liberada_em is null) then
  raise exception 'A linha já tem adesão a conferir antes de nova solicitação' using errcode='55000'; end if;
 insert into privado.connect_pix_mensal(chave,organizacao_id,unidade_id,cliente_id,plano,linha,valor_centavos,inicio,termos,solicitado_por,conta,ambiente)
 values(p_chave,c.organizacao_id,p_unidade,p_cliente,p_plano,p_linha,p_valor,(now() at time zone 'America/Sao_Paulo')::date,p_termos,(select auth.uid()),c.conta,c.ambiente) returning id into novo;
 insert into public.auditoria(usuario_id,unidade_id,organizacao_id,acao,alvo_tipo,alvo_id,depois,motivo,origem)
 values((select auth.uid()),p_unidade,c.organizacao_id,'connect.pix_mensal_pedir','connect_pix_mensal',novo::text,
 jsonb_build_object('plano',p_plano,'valor_centavos',p_valor,'termos',p_termos),'Solicitação de autorização mensal, sem prazo final','aplicacao');
 return novo;
end; $$;

-- Reserva uma vez, com documento conferido na conta autenticada e no cadastro local; jamais recebe o ID externo da UI.
create function public.connect_pix_mensal_reservar(p_id uuid,p_unidade uuid,p_cliente uuid,p_conta text,p_ambiente text,p_cliente_asaas text,p_documento text,p_valor bigint,p_inicio date)
returns boolean language plpgsql security definer set search_path='' as $$
begin
 update privado.connect_pix_mensal a set estado='enviando',cliente_asaas=p_cliente_asaas,reservado_em=clock_timestamp()
 where a.id=p_id and a.unidade_id=p_unidade and a.cliente_id=p_cliente and a.conta=p_conta and a.ambiente=p_ambiente
 and a.valor_centavos=p_valor and a.inicio=p_inicio and a.termos='connect-mensal-pix-v1'
 and a.estado='solicitada' and a.cancelamento_solicitado_em is null and a.inicio=(now() at time zone 'America/Sao_Paulo')::date
 and coalesce(p_cliente_asaas,'') ~ '^cus_[A-Za-z0-9_-]{1,76}$'
 and exists(select 1 from privado.connect_pix_contas c where c.unidade_id=a.unidade_id and c.habilitada and c.conta=a.conta and c.ambiente=a.ambiente and c.elegibilidade_verificada_em<=now() and c.elegibilidade_valida_ate>now())
 and exists(select 1 from privado.connect_pix_clientes v where v.cliente_id=a.cliente_id and v.organizacao_id=a.organizacao_id and v.conta=a.conta and v.ambiente=a.ambiente and v.cliente_asaas=p_cliente_asaas)
 and exists(select 1 from privado.cliente_dados d where d.cliente_id=a.cliente_id and d.documento=p_documento);
 return found;
end; $$;

create function public.connect_pix_mensal_responder(p_id uuid,p_conta text,p_ambiente text,p_estado text,p_autorizacao text,p_assinatura text,p_conciliacao text,p_codigo text)
returns boolean language plpgsql security definer set search_path='' as $$
begin
 if p_estado is null or p_estado not in ('conferir','recusada','CREATED','ACTIVE','REFUSED','CANCELLED','EXPIRED') or
  (p_estado in ('conferir','recusada'))<>(p_autorizacao is null) or
  (p_codigo is not null and (p_estado<>'CREATED' or p_codigo not like '000201%' or length(p_codigo)>4096)) then return false; end if;
 update privado.connect_pix_mensal set estado=p_estado,autorizacao=p_autorizacao,assinatura=p_assinatura,conciliacao=p_conciliacao,
 codigo=p_codigo,expira_em=case when p_codigo is not null then reservado_em+interval '5 minutes' end
 where id=p_id and conta=p_conta and ambiente=p_ambiente and (estado='enviando' or (estado='conferir' and p_autorizacao is not null)) and autorizacao is null; return found;
end; $$;

-- Estado da autorização e pagamento são independentes; não cria vendas, recargas ou baixa de estoque.
create function public.connect_pix_mensal_conferir(p_id uuid,p_conta text,p_ambiente text,p_autorizacao text,p_estado text,p_assinatura text,p_conciliacao text,
 p_pagamento text,p_dia date,p_valor bigint,p_situacao text) returns boolean language plpgsql security definer set search_path='' as $$
declare a privado.connect_pix_mensal; b privado.connect_pix_ciclos; mes date;
begin
 select * into a from privado.connect_pix_mensal where id=p_id and conta=p_conta and ambiente=p_ambiente and autorizacao=p_autorizacao for update;
 if not found or p_estado is null or p_estado not in ('CREATED','ACTIVE','REFUSED','CANCELLED','EXPIRED') then return false; end if;
 if a.estado in ('REFUSED','CANCELLED','EXPIRED') and p_estado<>a.estado then return false; end if;
 if a.estado='ACTIVE' and p_estado in ('CREATED','REFUSED') then return false; end if;
 if a.assinatura is not null and p_assinatura is distinct from a.assinatura and not (p_assinatura is null and p_estado in ('REFUSED','CANCELLED','EXPIRED')) then return false; end if;
 if a.conciliacao is not null and p_conciliacao is not null and a.conciliacao<>p_conciliacao then return false; end if;
 if p_pagamento is not null then
  if p_situacao is null or p_situacao not in ('pago','pendente','estornado','cancelado','desconhecida','vencido') or p_valor is distinct from a.valor_centavos
   or p_dia is null or p_dia<a.inicio or p_dia<>make_date(extract(year from p_dia)::int,extract(month from p_dia)::int,
    least(extract(day from a.inicio)::int,extract(day from (date_trunc('month',p_dia)+interval '1 month - 1 day'))::int))
   or (p_dia<>a.inicio and p_assinatura is null) then return false; end if;
  mes:=date_trunc('month',p_dia)::date;
  select * into b from privado.connect_pix_ciclos where adesao_id=a.id and ciclo=mes for update;
  if found then
   if b.pagamento<>p_pagamento or (b.pago_confirmado_em is not null and p_situacao not in ('pago','estornado','desconhecida')) or (b.situacao='estornado' and p_situacao<>'estornado') then return false; end if;
   update privado.connect_pix_ciclos set situacao=p_situacao,conferido_em=now(),pago_confirmado_em=case when p_situacao='pago' then coalesce(pago_confirmado_em,now()) else pago_confirmado_em end where adesao_id=a.id and ciclo=mes;
  else
   if exists(select 1 from privado.connect_pix_ciclos where ambiente=p_ambiente and conta=p_conta and pagamento=p_pagamento) then return false; end if;
   insert into privado.connect_pix_ciclos(adesao_id,ciclo,ambiente,conta,pagamento,valor_centavos,situacao,pago_confirmado_em)
   values(a.id,mes,p_ambiente,p_conta,p_pagamento,p_valor,p_situacao,case when p_situacao='pago' then now() end);
  end if;
 end if;
 update privado.connect_pix_mensal set estado=p_estado,assinatura=coalesce(p_assinatura,assinatura),conciliacao=coalesce(p_conciliacao,conciliacao),
 codigo=case when p_estado='CREATED' and p_pagamento is null then codigo end where id=a.id;
 return true;
end; $$;

-- Cancelamento local antes do envio. Após envio, só registra intenção até confirmação do provedor.
create function public.connect_pix_mensal_cancelar(p_id uuid) returns boolean language plpgsql security definer set search_path='' as $$
declare u uuid := public.unidade_atual();
begin
 if u is null or not public.tem_permissao('connect.operar',u) then raise exception 'Sem acesso à loja do turno' using errcode='42501'; end if;
 update privado.connect_pix_mensal a set cancelamento_solicitado_em=coalesce(a.cancelamento_solicitado_em,now()),codigo=null,
 estado=case when a.estado='solicitada' then 'CANCELLED' else a.estado end
 where a.id=p_id and a.unidade_id=u and a.solicitado_por=(select auth.uid()) and a.estado not in ('CANCELLED','REFUSED','EXPIRED','recusada');
 if found then return true; end if;
 if exists(select 1 from privado.connect_pix_mensal where id=p_id and unidade_id=u and solicitado_por=(select auth.uid())) then return true; end if;
 raise exception 'Adesão indisponível nesta loja' using errcode='42501';
end; $$;
create function public.connect_pix_mensal_estado(p_id uuid) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare u uuid := public.unidade_atual(); a privado.connect_pix_mensal;
begin
 if u is null or not public.tem_permissao('connect.operar',u) then raise exception 'Sem acesso à loja do turno' using errcode='42501'; end if;
 select * into a from privado.connect_pix_mensal where id=p_id and unidade_id=u and solicitado_por=(select auth.uid());
 if not found then return null; end if;
 return jsonb_build_object('estado',a.estado,'valor_centavos',a.valor_centavos,'inicio',a.inicio,'cancelamento_solicitado',a.cancelamento_solicitado_em is not null,
 'codigo',case when a.estado='CREATED' and a.expira_em>now() and a.cancelamento_solicitado_em is null then a.codigo end,
 'pagamentos',coalesce((select jsonb_agg(jsonb_build_object('ciclo',ciclo,'situacao',situacao,'valor_centavos',valor_centavos) order by ciclo desc)
  from (select ciclo,situacao,valor_centavos from privado.connect_pix_ciclos where adesao_id=a.id order by ciclo desc limit 12) c),'[]'::jsonb));
end; $$;
revoke all on function public.connect_pix_mensal_cotacao(uuid,text),public.connect_pix_mensal_pedir(uuid,text,uuid,text,bigint,text,uuid),
 public.connect_pix_mensal_cancelar(uuid),public.connect_pix_mensal_estado(uuid),public.connect_pix_mensal_reservar(uuid,uuid,uuid,text,text,text,text,bigint,date),
 public.connect_pix_mensal_responder(uuid,text,text,text,text,text,text,text),public.connect_pix_mensal_conferir(uuid,text,text,text,text,text,text,text,date,bigint,text) from public,anon,authenticated;
grant execute on function public.connect_pix_mensal_cotacao(uuid,text),public.connect_pix_mensal_pedir(uuid,text,uuid,text,bigint,text,uuid),
 public.connect_pix_mensal_cancelar(uuid),public.connect_pix_mensal_estado(uuid) to authenticated;
grant execute on function public.connect_pix_mensal_reservar(uuid,uuid,uuid,text,text,text,text,bigint,date),public.connect_pix_mensal_responder(uuid,text,text,text,text,text,text,text),
 public.connect_pix_mensal_conferir(uuid,text,text,text,text,text,text,text,date,bigint,text) to service_role;

-- Fila somente da conta e do ambiente confirmados. A reserva que antecede o POST é outra RPC durável.
create function public.connect_pix_mensal_proximo(p_conta text,p_ambiente text) returns jsonb language sql stable security definer set search_path='' as $$
 select jsonb_build_object('id',a.id,'unidade',a.unidade_id,'clienteLocal',a.cliente_id,'cliente',v.cliente_asaas,
 'conta',a.conta,'ambiente',a.ambiente,'inicio',a.inicio,'centavos',a.valor_centavos)
 from privado.connect_pix_mensal a join privado.connect_pix_contas c on c.unidade_id=a.unidade_id and c.habilitada and c.conta=a.conta and c.ambiente=a.ambiente and c.elegibilidade_verificada_em<=now() and c.elegibilidade_valida_ate>now()
 join privado.connect_pix_clientes v on v.cliente_id=a.cliente_id and v.organizacao_id=a.organizacao_id and v.conta=a.conta and v.ambiente=a.ambiente
 where p_ambiente='sandbox' and a.estado='solicitada' and a.conta=p_conta and a.ambiente=p_ambiente and a.cancelamento_solicitado_em is null
 and a.inicio=(now() at time zone 'America/Sao_Paulo')::date order by a.solicitado_em,a.id limit 1;
$$;
revoke all on function public.connect_pix_mensal_proximo(text,text) from public,anon,authenticated;
grant execute on function public.connect_pix_mensal_proximo(text,text) to service_role;
