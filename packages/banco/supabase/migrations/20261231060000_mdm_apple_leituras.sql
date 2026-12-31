-- PLAN-07: canal de leitura, vazio e fechado. Nenhum gravador de configuração ou credencial.
create table privado.mdm_apple_contas (
  id uuid primary key default gen_random_uuid(), organizacao_id uuid not null unique references public.organizacoes(id),
  autoridade_id uuid not null references public.vinculos(id), ativa boolean not null default false,
  corporativa_confirmada boolean not null default false, consulta_confirmada boolean not null default false,
  autorizada_em timestamptz not null, autorizacao_expira_em timestamptz not null,
  revisao bigint not null default 1 check(revisao>0), check(autorizacao_expira_em>autorizada_em),
  unique(id,organizacao_id)
);
create table privado.mdm_apple_vinculos (
  ativo_id uuid primary key references public.mdm_ativos(id), conta_id uuid not null,
  organizacao_id uuid not null, unidade_id uuid not null, referencia text not null check(referencia ~ '^[A-Za-z0-9_-]{1,128}$'),
  confirmado_em timestamptz not null,
  foreign key(conta_id,organizacao_id) references privado.mdm_apple_contas(id,organizacao_id),
  foreign key(unidade_id,organizacao_id) references public.unidades(id,organizacao_id),
  unique(conta_id,referencia)
);
create table privado.mdm_apple_rodadas (
  id uuid primary key default gen_random_uuid(), ordem bigint generated always as identity unique,
  conta_id uuid not null references privado.mdm_apple_contas(id), unidade_id uuid not null references public.unidades(id),
  contexto jsonb not null, inicio timestamptz not null, expira_em timestamptz not null,
  concluida_em timestamptz, resultado jsonb,
  check((concluida_em is null)=(resultado is null))
);
create index mdm_apple_contas_autoridade on privado.mdm_apple_contas(autoridade_id);
create index mdm_apple_vinculos_conta_org on privado.mdm_apple_vinculos(conta_id,organizacao_id);
create index mdm_apple_vinculos_unidade_org on privado.mdm_apple_vinculos(unidade_id,organizacao_id);
create index mdm_apple_rodadas_unidade on privado.mdm_apple_rodadas(unidade_id);
create index mdm_apple_rodadas_conta_unidade on privado.mdm_apple_rodadas(conta_id,unidade_id,ordem desc);
alter table privado.mdm_apple_contas enable row level security;
alter table privado.mdm_apple_vinculos enable row level security;
alter table privado.mdm_apple_rodadas enable row level security;
comment on table privado.mdm_apple_contas is 'Autorização privada da conta corporativa; acesso só por funções autorizadas, sem gravador de configuração neste lote.';
comment on table privado.mdm_apple_vinculos is 'Vínculo patrimonial privado confirmado; acesso só por funções autorizadas, nunca por navegador.';
comment on table privado.mdm_apple_rodadas is 'Evidência histórica de leitura; acesso só por funções autorizadas, sem credenciais ou referência Apple no retorno da tela.';
revoke all on privado.mdm_apple_contas,privado.mdm_apple_vinculos,privado.mdm_apple_rodadas from public,anon,authenticated,service_role;
revoke all on sequence privado.mdm_apple_rodadas_ordem_seq from public,anon,authenticated,service_role;

create function privado.mdm_apple_revisar_conta() returns trigger language plpgsql set search_path='' as $$
begin
  new.revisao:=old.revisao+1;
  return new;
end $$;
create trigger mdm_apple_revisar_conta before update on privado.mdm_apple_contas for each row execute function privado.mdm_apple_revisar_conta();
create function privado.mdm_apple_revisar_vinculo() returns trigger language plpgsql set search_path='' as $$
begin
  -- Alteração, inclusive ABA, invalida as fotografias anteriores da própria conta.
  if tg_op<>'INSERT' then update privado.mdm_apple_contas set revisao=revisao where id=old.conta_id; end if;
  if tg_op='INSERT' or (tg_op='UPDATE' and new.conta_id is distinct from old.conta_id) then
    update privado.mdm_apple_contas set revisao=revisao where id=new.conta_id;
  end if;
  return null;
end $$;
create trigger mdm_apple_revisar_vinculo after insert or update or delete on privado.mdm_apple_vinculos for each row execute function privado.mdm_apple_revisar_vinculo();

-- Versões de linha são sentinelas conservadoras de alteração, não credenciais ou prova de autoridade.
-- A revisão MDM é durável; a autoridade é revalidada explicitamente ao preparar/concluir e na leitura.
create function privado.mdm_apple_contexto(p_conta uuid,p_agora timestamptz) returns jsonb
language sql stable security definer set search_path='' as $$
  select jsonb_build_object('conta',c.id,'revisao',c.revisao,'autoridade',v.id,
    'versoes',jsonb_build_array(v.xmin::text,pa.xmin::text,o.xmin::text,pp.xmin::text,
      (select max(au.id) from public.auditoria au where au.alvo_tipo='papel_permissoes' and au.alvo_id='dono:mdm.cadastrar'),
      (select max(au.id) from public.auditoria au where au.alvo_tipo='vinculos' and au.alvo_id=v.id::text),
      (select max(au.id) from public.auditoria au where au.alvo_tipo='perfis_usuario' and au.alvo_id=f.id::text),
      (select max(au.id) from public.auditoria au where au.alvo_tipo='papeis' and au.alvo_id=pa.codigo),
      (select max(au.id) from public.auditoria au where au.alvo_tipo='organizacoes' and au.alvo_id=o.id::text)),
    'ativos',l.ativos)
  from privado.mdm_apple_contas c
  join public.vinculos v on v.id=c.autoridade_id and v.organizacao_id=c.organizacao_id
  join public.perfis_usuario f on f.id=v.usuario_id and f.status='ativo'
  join public.papeis pa on pa.codigo=v.papel and pa.ativo
  join public.papel_permissoes pp on pp.papel=pa.codigo and pp.permissao='mdm.cadastrar'
  join public.organizacoes o on o.id=c.organizacao_id and o.status='ativa'
  cross join lateral (
    select count(*) n, jsonb_agg(jsonb_build_object('id',a.id,'unidade',a.unidade_id,
      'versoes',jsonb_build_array(a.xmin::text,u.xmin::text,(select max(au.id) from public.auditoria au where au.alvo_tipo='unidades' and au.alvo_id=u.id::text))) order by a.id) ativos
    from privado.mdm_apple_vinculos b join public.mdm_ativos a on a.id=b.ativo_id
      and a.organizacao_id=b.organizacao_id and a.unidade_id=b.unidade_id and a.plataforma='apple' and a.declaracao_corporativa
    join public.unidades u on u.id=a.unidade_id and u.organizacao_id=a.organizacao_id and u.status='ativa'
    where b.conta_id=c.id and b.confirmado_em<=p_agora
  ) l
  where c.id=p_conta and c.ativa and c.corporativa_confirmada and c.consulta_confirmada
    and c.autorizada_em<=p_agora and c.autorizacao_expira_em>p_agora
    and v.papel='dono' and v.escopo='organizacao' and v.inicio<=p_agora and (v.fim is null or v.fim>p_agora)
    and l.n between 1 and 500 and l.n=(select count(*) from privado.mdm_apple_vinculos b where b.conta_id=c.id);
$$;
-- Apenas durante a transação de prévia/conclusão; jamais durante o GET.
create function privado.mdm_apple_travar_fontes(p_conta uuid) returns void
language plpgsql volatile security definer set search_path='' as $$
begin
  perform c.id from privado.mdm_apple_contas c where c.id=p_conta for update;
  perform v.id from privado.mdm_apple_contas c join public.vinculos v on v.id=c.autoridade_id
    join public.perfis_usuario f on f.id=v.usuario_id join public.papeis pa on pa.codigo=v.papel
    join public.papel_permissoes pp on pp.papel=pa.codigo and pp.permissao='mdm.cadastrar'
    join public.organizacoes o on o.id=c.organizacao_id where c.id=p_conta for share of v,f,pa,pp,o;
  perform a.id from privado.mdm_apple_vinculos b join public.mdm_ativos a on a.id=b.ativo_id
    join public.unidades u on u.id=a.unidade_id where b.conta_id=p_conta order by a.id for share of a,u;
end $$;
revoke all on function privado.mdm_apple_revisar_conta(),privado.mdm_apple_revisar_vinculo(),
  privado.mdm_apple_contexto(uuid,timestamptz),privado.mdm_apple_travar_fontes(uuid) from public,anon,authenticated,service_role;

create function public.mdm_apple_worker_preparar(p_organizacao uuid,p_conta uuid,p_unidade uuid) returns jsonb
language plpgsql volatile security definer set search_path='' as $$
declare contexto jsonb; instante timestamptz; rodada uuid;
begin
  if not exists(select 1 from privado.mdm_apple_contas c where c.id=p_conta and c.organizacao_id=p_organizacao) then return null; end if;
  perform privado.mdm_apple_travar_fontes(p_conta);
  instante:=clock_timestamp();
  contexto:=privado.mdm_apple_contexto(p_conta,instante);
  if contexto is null or not exists(select 1 from privado.mdm_apple_contas c where c.id=p_conta and c.organizacao_id=p_organizacao)
    or not exists(select 1 from privado.mdm_apple_vinculos b where b.conta_id=p_conta and b.unidade_id=p_unidade) then return null; end if;
  insert into privado.mdm_apple_rodadas(conta_id,unidade_id,contexto,inicio,expira_em)
    values(p_conta,p_unidade,contexto,instante,instante+interval '2 minutes') returning id into rodada;
  return jsonb_build_object('rodada',rodada,'organizacao',p_organizacao,'conta',p_conta,'unidade',p_unidade,
    'ativos',(select jsonb_agg(jsonb_build_object('id',a.id,'organizacao',a.organizacao_id,'unidade',a.unidade_id,
      'plataforma','apple','natureza','corporativo_proprio') order by a.id)
      from public.mdm_ativos a join privado.mdm_apple_vinculos b on b.ativo_id=a.id where b.conta_id=p_conta),
    'vinculos',(select jsonb_agg(jsonb_build_object('ativoId',b.ativo_id,'organizacao',b.organizacao_id,'unidade',b.unidade_id,
      'referenciaPrivada',b.referencia,'confirmado',true) order by b.ativo_id) from privado.mdm_apple_vinculos b where b.conta_id=p_conta));
end $$;

create function public.mdm_apple_worker_concluir(p_organizacao uuid,p_conta uuid,p_unidade uuid,p_rodada uuid,p_resultado jsonb) returns boolean
language plpgsql volatile security definer set search_path='' as $$
declare r privado.mdm_apple_rodadas; instante timestamptz; contexto jsonb; n int;
begin
  if not exists(select 1 from privado.mdm_apple_contas c where c.id=p_conta and c.organizacao_id=p_organizacao) then return false; end if;
  perform privado.mdm_apple_travar_fontes(p_conta);
  select * into r from privado.mdm_apple_rodadas where id=p_rodada and conta_id=p_conta and unidade_id=p_unidade for update;
  instante:=clock_timestamp();
  contexto:=privado.mdm_apple_contexto(p_conta,instante);
  if r.id is null or r.concluida_em is not null or instante>=r.expira_em or contexto is null or contexto is distinct from r.contexto
    or not exists(select 1 from privado.mdm_apple_contas c where c.id=p_conta and c.organizacao_id=p_organizacao)
    or exists(select 1 from privado.mdm_apple_rodadas x where x.conta_id=p_conta and x.unidade_id=p_unidade and x.ordem>r.ordem and x.concluida_em is not null)
    then return false; end if;
  if p_resultado is null or jsonb_typeof(p_resultado)<>'array' then return false; end if;
  n:=(select count(*) from privado.mdm_apple_vinculos b where b.conta_id=p_conta and b.unidade_id=p_unidade);
  if n=0 or jsonb_array_length(p_resultado)<>n or (select count(distinct e->>'ativoId') from jsonb_array_elements(p_resultado) e)<>n then return false; end if;
  if exists(select 1 from jsonb_array_elements(p_resultado) e where jsonb_typeof(e)<>'object'
      or not(e ?& array['ativoId','inscricaoReportada','supervisionado'])
      or e-'ativoId'-'inscricaoReportada'-'supervisionado'<>'{}'::jsonb
      or e->'inscricaoReportada' is distinct from 'true'::jsonb
      or jsonb_typeof(e->'supervisionado') not in ('boolean','null')
      or not exists(select 1 from privado.mdm_apple_vinculos b where b.conta_id=p_conta and b.unidade_id=p_unidade and b.ativo_id::text=e->>'ativoId'))
    then return false; end if;
  update privado.mdm_apple_rodadas set resultado=p_resultado,concluida_em=instante where id=r.id;
  return true;
end $$;
revoke all on function public.mdm_apple_worker_preparar(uuid,uuid,uuid),public.mdm_apple_worker_concluir(uuid,uuid,uuid,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.mdm_apple_worker_preparar(uuid,uuid,uuid),public.mdm_apple_worker_concluir(uuid,uuid,uuid,uuid,jsonb) to service_role;

-- Nova leitura independente da paginação legada: somente os ativos Apple da página da unidade.
create function public.mdm_apple_leituras(p_unidade_esperada uuid,p_ativos uuid[]) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare unidade uuid:=public.unidade_atual(); org uuid; conta uuid; contexto jsonb; instante timestamptz:=clock_timestamp(); rodada privado.mdm_apple_rodadas;
begin
  if auth.uid() is null or unidade is null or unidade is distinct from p_unidade_esperada or not coalesce(public.tem_permissao('mdm.consultar',unidade),false) then
    raise exception 'Consulta MDM fora da loja do turno' using errcode='42501';
  end if;
  if coalesce(cardinality(p_ativos),0) not between 1 and 50
    or (select count(distinct x) from unnest(p_ativos) x)<>cardinality(p_ativos)
    or (select count(*) from public.mdm_ativos a where a.id=any(p_ativos) and a.unidade_id=unidade and a.plataforma='apple')<>cardinality(p_ativos)
    then raise exception 'Página de patrimônio indisponível' using errcode='22023'; end if;
  select u.organizacao_id into org from public.unidades u where u.id=unidade and u.status='ativa';
  select c.id into conta from privado.mdm_apple_contas c where c.organizacao_id=org;
  contexto:=privado.mdm_apple_contexto(conta,instante);
  if contexto is null then return '[]'::jsonb; end if;
  select * into rodada from privado.mdm_apple_rodadas r where r.conta_id=conta and r.unidade_id=unidade
    and r.concluida_em is not null order by r.ordem desc limit 1;
  if rodada.id is null or rodada.contexto is distinct from contexto then return '[]'::jsonb; end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('ativoId',e->>'ativoId','inscricaoReportada',true,
    'supervisionado',e->'supervisionado','lidaEm',rodada.concluida_em) order by e->>'ativoId'),'[]'::jsonb)
    from jsonb_array_elements(rodada.resultado) e where exists(select 1 from unnest(p_ativos) a where a::text=e->>'ativoId'));
end $$;
revoke all on function public.mdm_apple_leituras(uuid,uuid[]) from public,anon,service_role;
grant execute on function public.mdm_apple_leituras(uuid,uuid[]) to authenticated;
