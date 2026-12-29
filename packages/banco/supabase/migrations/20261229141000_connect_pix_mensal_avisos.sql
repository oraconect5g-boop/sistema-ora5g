-- Consumidor isolado Connect. Mantém o webhook anterior exatamente (mesmo token, recibo e fila).
-- A nova fila não grava pagamento pelo payload, nem usa a carteira de crédito/locação.
create table privado.connect_pix_avisos (
 id text primary key, evento text not null, ambiente text not null check(ambiente in ('sandbox','producao')),
 conta text not null, autorizacao text, instrucao text, pagamento text, cliente_asaas text,
 recebido_em timestamptz not null default now(), reservado_ate timestamptz, tentativas int not null default 0,
 concluido_em timestamptz, resultado text,
 check((autorizacao is not null and cliente_asaas is null) or (autorizacao is null and instrucao is null and pagamento is not null and cliente_asaas is not null))
);
create index connect_pix_avisos_fila on privado.connect_pix_avisos(conta,ambiente,recebido_em) where concluido_em is null;
alter table privado.connect_pix_avisos enable row level security;
revoke all on privado.connect_pix_avisos from public,anon,authenticated;
comment on table privado.connect_pix_avisos is 'Identidade dos avisos Connect; acesso só por função.';

-- A implementação anterior é preservada como coluna vertebral da ingestão; a transação e o recibo não mudam.
alter function public.pagamento_aviso_receber(text,jsonb) set schema privado;
alter function privado.pagamento_aviso_receber(text,jsonb) rename to pagamento_aviso_receber_anterior_connect;
revoke all on function privado.pagamento_aviso_receber_anterior_connect(text,jsonb) from public,anon,authenticated;
create function public.pagamento_aviso_receber(p_token text,p_aviso jsonb) returns text
language plpgsql volatile security definer set search_path='' as $$
declare resposta text; v_ambiente text; v_conta text; aut text; inst text; pag text; cl text; site_ligado boolean; site_producao boolean; off_exclusivo boolean:=false; novo boolean;
begin
 -- Se o site estiver OFF, o legado recusa autorização/instrução nova. Só o vínculo Connect
 -- inequívoco pode receber confirmação própria; todos os demais continuam no legado.
 if not privado.segredo_confere('asaas_aviso',p_token) then raise exception 'Token do aviso não confere' using errcode='42501'; end if;
 if p_aviso is null or jsonb_typeof(p_aviso)<>'object' or coalesce(p_aviso->>'id','') !~ '^[!-~]{1,200}$'
 or coalesce(p_aviso->>'evento','') !~ '^[A-Z_]{3,60}$' then raise exception 'Aviso inválido' using errcode='22023'; end if;
 select coalesce(bool_or(cfg.ligado and cfg.ambiente='sandbox'),false),coalesce(bool_or(cfg.ligado and cfg.ambiente='producao'),false) into site_ligado,site_producao from privado.pagamento_pelo_site cfg where cfg.provedor='asaas';
 v_ambiente:='sandbox';
 -- A marca apenas identifica aviso, inclusive com envio desligado; o banco exige conta ou adesão existente.
 if site_producao or p_aviso->'connect_mensal' is distinct from 'true'::jsonb then return privado.pagamento_aviso_receber_anterior_connect(p_token,p_aviso); end if;
 v_conta:=p_aviso->>'connect_conta';
 if coalesce(v_conta,'') !~ '^[A-Za-z0-9_-]{1,80}$' then return privado.pagamento_aviso_receber_anterior_connect(p_token,p_aviso); end if;
 if not (exists(select 1 from privado.connect_pix_contas c where site_ligado and c.conta=v_conta and c.ambiente=v_ambiente and c.habilitada) or exists(select 1 from privado.connect_pix_mensal a where a.conta=v_conta and a.ambiente=v_ambiente)) then return privado.pagamento_aviso_receber_anterior_connect(p_token,p_aviso); end if;
 if p_aviso->>'evento' in ('PIX_AUTOMATIC_RECURRING_AUTHORIZATION_CREATED','PIX_AUTOMATIC_RECURRING_AUTHORIZATION_ACTIVATED',
 'PIX_AUTOMATIC_RECURRING_AUTHORIZATION_REFUSED','PIX_AUTOMATIC_RECURRING_AUTHORIZATION_CANCELLED','PIX_AUTOMATIC_RECURRING_AUTHORIZATION_EXPIRED') then
  aut:=p_aviso->>'autorizacao';
  if p_aviso->>'conta' is distinct from v_conta or coalesce(aut,'') !~ '^[A-Za-z0-9_-]{1,80}$' then return privado.pagamento_aviso_receber_anterior_connect(p_token,p_aviso); end if;
 elsif p_aviso->>'evento' in ('PIX_AUTOMATIC_RECURRING_PAYMENT_INSTRUCTION_CREATED','PIX_AUTOMATIC_RECURRING_PAYMENT_INSTRUCTION_SCHEDULED',
 'PIX_AUTOMATIC_RECURRING_PAYMENT_INSTRUCTION_REFUSED','PIX_AUTOMATIC_RECURRING_PAYMENT_INSTRUCTION_CANCELLED') then
  aut:=p_aviso->>'autorizacao';inst:=p_aviso->>'instrucao';pag:=p_aviso->>'cobranca';
  if p_aviso->>'conta' is distinct from v_conta or coalesce(aut,'') !~ '^[A-Za-z0-9_-]{1,80}$' or coalesce(inst,'') !~ '^[A-Za-z0-9_-]{1,80}$'
    or coalesce(pag,'') !~ '^pay_[A-Za-z0-9_-]{1,76}$' then return privado.pagamento_aviso_receber_anterior_connect(p_token,p_aviso); end if;
 elsif p_aviso->>'evento' in ('PAYMENT_CONFIRMED','PAYMENT_RECEIVED','PAYMENT_REFUNDED','PAYMENT_PARTIALLY_REFUNDED','PAYMENT_DELETED','PAYMENT_RESTORED','PAYMENT_CHARGEBACK_REQUESTED','PAYMENT_CHARGEBACK_DISPUTE') then
  pag:=p_aviso->>'pagamento';cl:=p_aviso->>'connect_cliente';
  if p_aviso->>'link' is not null or coalesce(pag,'') !~ '^pay_[A-Za-z0-9_-]{1,76}$' or coalesce(cl,'') !~ '^cus_[A-Za-z0-9_-]{1,76}$' then return privado.pagamento_aviso_receber_anterior_connect(p_token,p_aviso); end if;
  if not exists(select 1 from privado.connect_pix_mensal a where a.conta=v_conta and a.ambiente=v_ambiente and a.cliente_asaas=cl) then return privado.pagamento_aviso_receber_anterior_connect(p_token,p_aviso); end if;
 else return privado.pagamento_aviso_receber_anterior_connect(p_token,p_aviso); end if;
 -- Não escolher ambiente pelo payload. Uma conta/ID vinculado a produção também é ambíguo.
 if exists(select 1 from privado.connect_pix_mensal a where a.conta=v_conta and a.ambiente<>'sandbox' and
 (a.autorizacao=aut or a.cliente_asaas=cl)) then return privado.pagamento_aviso_receber_anterior_connect(p_token,p_aviso); end if;
 if not site_ligado and aut is not null then
  off_exclusivo:=exists(select 1 from privado.connect_pix_mensal a where a.conta=v_conta and a.ambiente='sandbox' and a.autorizacao=aut)
  and not exists(select 1 from privado.pix_carteira_tentativas t where (t.conta_pix=v_conta or t.conta_pix is null) and t.autorizacao=aut);
  if not off_exclusivo then raise exception 'Vínculo do aviso indisponível' using errcode='55000'; end if;
  if exists(select 1 from unnest(array['conta','autorizacao']) campo where jsonb_typeof(p_aviso->campo) is distinct from 'string')
    or (inst is not null and exists(select 1 from unnest(array['instrucao','cobranca']) campo where jsonb_typeof(p_aviso->campo) is distinct from 'string'))
    or p_aviso->>'pagamento' is not null or p_aviso->>'link' is not null or p_aviso->>'valor' is not null or p_aviso->>'situacao' is not null
  then raise exception 'Aviso inválido' using errcode='22023'; end if;
 end if;
 if not off_exclusivo then resposta:=privado.pagamento_aviso_receber_anterior_connect(p_token,p_aviso); end if;
 if aut is not null and not exists(select 1 from privado.connect_pix_contas c where c.conta=v_conta and c.ambiente=v_ambiente and c.habilitada)
 and not exists(select 1 from privado.connect_pix_mensal a where a.conta=v_conta and a.ambiente=v_ambiente and a.autorizacao=aut) then return resposta; end if;
 insert into privado.connect_pix_avisos(id,evento,conta,ambiente,autorizacao,instrucao,pagamento,cliente_asaas)
 values(p_aviso->>'id',p_aviso->>'evento',v_conta,v_ambiente,aut,inst,pag,cl) on conflict(id) do nothing;
 novo:=found;
 if not novo and not exists(select 1 from privado.connect_pix_avisos a where a.id=p_aviso->>'id' and
  (a.evento,a.conta,a.ambiente,a.autorizacao,a.instrucao,a.pagamento,a.cliente_asaas) is not distinct from
  (p_aviso->>'evento',v_conta,v_ambiente,aut,inst,pag,cl)) then raise exception 'Identidade de aviso Connect divergente' using errcode='22023'; end if;
 if off_exclusivo then return case when inst is not null then case when novo then 'instrucao_guardada' else 'instrucao_repetida' end else case when novo then 'guardado' else 'repetido' end end; end if;
 return resposta;
end; $$;
revoke all on function public.pagamento_aviso_receber(text,jsonb) from public,anon,authenticated;
grant execute on function public.pagamento_aviso_receber(text,jsonb) to anon,authenticated;

-- Claim só da conta autenticada, e apenas avisos para os quais existe adesão identificável.
create function public.connect_pix_mensal_avisos_a_processar(p_conta text,p_ambiente text,p_limite int) returns jsonb
language plpgsql volatile security definer set search_path='' as $$
declare lote jsonb;
begin
 if p_ambiente is distinct from 'sandbox' or not exists(select 1 from privado.pagamento_pelo_site where provedor='asaas' and ligado and ambiente=p_ambiente) then return '[]'::jsonb; end if;
 with escolhidos as (
  select x.id from privado.connect_pix_avisos x where x.conta=p_conta and x.ambiente=p_ambiente and x.concluido_em is null
  and (x.reservado_ate is null or x.reservado_ate+case when x.tentativas>=20 then interval '28 minutes' else interval '0' end<clock_timestamp()) and exists(select 1 from privado.connect_pix_mensal a join privado.connect_pix_contas c on c.unidade_id=a.unidade_id and c.conta=a.conta and c.ambiente=a.ambiente and c.habilitada
    where a.conta=x.conta and a.ambiente=x.ambiente and a.autorizacao is not null and
     ((x.autorizacao is not null and a.autorizacao=x.autorizacao) or (x.autorizacao is null and a.cliente_asaas=x.cliente_asaas)))
  order by coalesce(x.reservado_ate,x.recebido_em),x.recebido_em,x.id limit least(greatest(coalesce(p_limite,10),1),20) for update of x skip locked
 ), reservados as (update privado.connect_pix_avisos x set reservado_ate=clock_timestamp()+interval '2 minutes',tentativas=x.tentativas+1 from escolhidos e where x.id=e.id returning x.*)
 select coalesce(jsonb_agg(jsonb_build_object('id',r.id,'evento',r.evento,'autorizacao',r.autorizacao,'instrucao',r.instrucao,'pagamento',r.pagamento,'cliente',r.cliente_asaas,'tentativa',r.tentativas) order by r.recebido_em,r.id),'[]'::jsonb) into lote from reservados r;
 return lote;
end; $$;
create function public.connect_pix_mensal_candidatos(p_conta text,p_ambiente text,p_autorizacao text,p_cliente text) returns jsonb
language sql stable security definer set search_path='' as $$
 select coalesce(jsonb_agg(jsonb_build_object('id',a.id,'unidade',a.unidade_id,'clienteLocal',a.cliente_id,'cliente',a.cliente_asaas,
 'conta',a.conta,'ambiente',a.ambiente,'inicio',a.inicio,'centavos',a.valor_centavos,'autorizacao',a.autorizacao,'assinatura',a.assinatura,'conciliacao',a.conciliacao)), '[]'::jsonb)
 from (select x.* from privado.connect_pix_mensal x join privado.connect_pix_contas c on c.unidade_id=x.unidade_id and c.conta=x.conta and c.ambiente=x.ambiente and c.habilitada
 where p_ambiente='sandbox' and x.conta=p_conta and x.ambiente=p_ambiente and x.autorizacao is not null
 and ((p_autorizacao is not null and x.autorizacao=p_autorizacao) or (p_autorizacao is null and p_cliente is not null and x.cliente_asaas=p_cliente))
 order by x.id limit 21) a;
$$;
create function public.connect_pix_mensal_aviso_concluir(p_id text,p_conta text,p_ambiente text,p_tentativa int,p_resultado text) returns boolean
language plpgsql security definer set search_path='' as $$
begin
 if p_ambiente is distinct from 'sandbox' or p_resultado is distinct from 'registrado' or coalesce(p_tentativa,0)<1 then return false; end if;
 update privado.connect_pix_avisos set concluido_em=now(),resultado=p_resultado,reservado_ate=null
 where id=p_id and conta=p_conta and ambiente=p_ambiente and concluido_em is null and reservado_ate>clock_timestamp() and tentativas=p_tentativa; return found;
end; $$;
-- Registra a tentativa de cancelar antes do DELETE. Nas próximas rodadas, só GET.
create function public.connect_pix_mensal_cancelamentos(p_conta text,p_ambiente text) returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare lote jsonb;
begin
 with escolhidos as (select x.id,x.cancelamento_enviado_em is not null ja_enviado from privado.connect_pix_mensal x
 join privado.connect_pix_contas c on c.unidade_id=x.unidade_id and c.conta=x.conta and c.ambiente=x.ambiente and c.habilitada
 where p_ambiente='sandbox' and x.conta=p_conta and x.ambiente=p_ambiente and x.estado='ACTIVE' and x.autorizacao is not null and x.cancelamento_solicitado_em is not null
 and (x.cancelamento_enviado_em is null or x.cancelamento_reconsulta_ate is null or x.cancelamento_reconsulta_ate<=clock_timestamp())
 order by (x.cancelamento_enviado_em is not null),x.cancelamento_solicitado_em,x.id limit 1 for update of x skip locked),
 enviados as (update privado.connect_pix_mensal a set cancelamento_enviado_em=coalesce(a.cancelamento_enviado_em,clock_timestamp()),
 cancelamento_reconsulta_ate=clock_timestamp()+interval '2 minutes' from escolhidos e where a.id=e.id returning a.*,e.ja_enviado)
 select coalesce(jsonb_agg(jsonb_build_object('id',a.id,'unidade',a.unidade_id,'clienteLocal',a.cliente_id,'cliente',a.cliente_asaas,
 'conta',a.conta,'ambiente',a.ambiente,'inicio',a.inicio,'centavos',a.valor_centavos,'autorizacao',a.autorizacao,'assinatura',a.assinatura,'conciliacao',a.conciliacao,
 'cancelamentoSolicitado',true,'jaEnviado',a.ja_enviado)),'[]'::jsonb) into lote from enviados a; return lote;
end; $$;
-- Reconsulta de resultado perdido é espaçada e limitada; ausência nunca libera criação.
create function public.connect_pix_mensal_sem_id(p_conta text,p_ambiente text) returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare lote jsonb;
begin
 with escolhidos as (select x.id from privado.connect_pix_mensal x join privado.connect_pix_contas c on c.unidade_id=x.unidade_id and c.conta=x.conta and c.ambiente=x.ambiente and c.habilitada
 where p_ambiente='sandbox' and x.conta=p_conta and x.ambiente=p_ambiente and x.estado in ('enviando','conferir') and x.autorizacao is null and x.cliente_asaas is not null
 and x.reservado_em<now()-interval '2 minutes' and x.reconsultas<5 and (x.reconsulta_ate is null or x.reconsulta_ate<now()) order by x.reservado_em,x.id limit 1 for update of x skip locked),
 reservados as (update privado.connect_pix_mensal a set estado='conferir',reconsultas=a.reconsultas+1,reconsulta_ate=now()+interval '30 minutes' from escolhidos e where a.id=e.id returning a.*)
 select coalesce(jsonb_agg(jsonb_build_object('id',a.id,'unidade',a.unidade_id,'clienteLocal',a.cliente_id,'cliente',a.cliente_asaas,
 'conta',a.conta,'ambiente',a.ambiente,'inicio',a.inicio,'centavos',a.valor_centavos)),'[]'::jsonb) into lote from reservados a;
 return lote;
end; $$;
create function public.connect_pix_mensal_conta_habilitada(p_conta text,p_ambiente text) returns boolean language sql stable security definer set search_path='' as $$
 select p_ambiente='sandbox' and exists(select 1 from privado.connect_pix_contas c where c.conta=p_conta and c.ambiente=p_ambiente and c.habilitada and c.elegibilidade_verificada_em is not null);
$$;
revoke all on function public.connect_pix_mensal_avisos_a_processar(text,text,int),public.connect_pix_mensal_candidatos(text,text,text,text),
 public.connect_pix_mensal_aviso_concluir(text,text,text,int,text),public.connect_pix_mensal_cancelamentos(text,text),public.connect_pix_mensal_sem_id(text,text),public.connect_pix_mensal_conta_habilitada(text,text) from public,anon,authenticated;
grant execute on function public.connect_pix_mensal_avisos_a_processar(text,text,int),public.connect_pix_mensal_candidatos(text,text,text,text),
 public.connect_pix_mensal_aviso_concluir(text,text,text,int,text),public.connect_pix_mensal_cancelamentos(text,text),public.connect_pix_mensal_sem_id(text,text),public.connect_pix_mensal_conta_habilitada(text,text) to service_role;
