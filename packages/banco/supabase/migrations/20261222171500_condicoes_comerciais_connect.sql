-- Preços comerciais dos planos Connect. Cada alteração cria uma revisão para a loja e a modalidade.
-- O período é civil (São Paulo), com o último dia incluído. Uma revisão posterior substitui a anterior.
create table if not exists privado.connect_condicoes_comerciais (
  revisao bigint generated always as identity primary key,
  chave uuid not null unique,
  organizacao_id uuid not null,
  unidade_id uuid not null,
  tipo text not null default 'plano' check (tipo = 'plano'),
  plano text not null,
  modalidade text not null check (modalidade in ('mensal','anual_avista','anual_renovavel')),
  valor_centavos bigint not null check (valor_centavos between 1 and 100000000),
  inicio date not null,
  fim date check (fim >= inicio),
  motivo text not null check (length(btrim(motivo)) between 5 and 300),
  criado_por uuid not null references public.perfis_usuario(id),
  criado_em timestamptz not null default now(),
  foreign key (unidade_id,organizacao_id) references public.unidades(id,organizacao_id),
  foreign key (organizacao_id,tipo,plano) references public.connect_referencias(organizacao_id,tipo,codigo)
);
create index if not exists connect_condicoes_vigencia
  on privado.connect_condicoes_comerciais(unidade_id,plano,modalidade,inicio desc,revisao desc);
create index if not exists connect_condicoes_autor
  on privado.connect_condicoes_comerciais(criado_por);
create index if not exists connect_condicoes_plano
  on privado.connect_condicoes_comerciais(organizacao_id,tipo,plano);
create index if not exists connect_condicoes_unidade
  on privado.connect_condicoes_comerciais(unidade_id,organizacao_id);
comment on table privado.connect_condicoes_comerciais is
  'Acesso só pelas funções connect_definir_condicao (Dono da organização) e connect_condicao_do_plano (loja do turno).';
alter table privado.connect_condicoes_comerciais enable row level security;
revoke all on privado.connect_condicoes_comerciais from public,anon,authenticated;

create or replace function public.connect_condicao_do_plano(p_unidade uuid, p_plano text, p_modalidade text)
returns table (pode_definir boolean, valor_centavos bigint, inicio date, fim date,
  proximo_valor_centavos bigint, proximo_inicio date, proximo_fim date)
language plpgsql stable security definer set search_path = '' as $$
declare
  org uuid;
  hoje date := (now() at time zone 'America/Sao_Paulo')::date;
  dono boolean;
begin
  select u.organizacao_id into org from public.unidades u where u.id = p_unidade and u.status = 'ativa';
  if org is null or p_unidade is distinct from (select public.unidade_atual())
     or not public.tem_permissao('connect.operar',p_unidade) then
    raise exception 'Sem acesso à loja do turno' using errcode = '42501';
  end if;
  if p_modalidade is null or p_modalidade not in ('mensal','anual_avista','anual_renovavel')
     or not exists (select 1 from public.connect_referencias r where r.organizacao_id=org and r.tipo='plano' and r.codigo=p_plano and r.ativo) then
    return;
  end if;
  dono := privado.dono_da_organizacao(org);
  return query
    with anteriores as (
      select c.* from privado.connect_condicoes_comerciais c
      where c.unidade_id=p_unidade and c.plano=p_plano and c.modalidade=p_modalidade and c.inicio<=hoje
      order by c.inicio desc,c.revisao desc limit 1
    ), proximas as (
      select c.* from privado.connect_condicoes_comerciais c
      where dono and c.unidade_id=p_unidade and c.plano=p_plano and c.modalidade=p_modalidade and c.inicio>hoje
      order by c.inicio asc,c.revisao desc limit 1
    )
    select dono,a.valor_centavos,a.inicio,a.fim,p.valor_centavos,p.inicio,p.fim
    from (values (1)) as base(i) left join anteriores a on a.fim is null or a.fim>=hoje
    left join proximas p on true;
end;
$$;

create or replace function public.connect_definir_condicao(p_unidade uuid, p_plano text, p_modalidade text,
  p_valor bigint, p_inicio date, p_fim date, p_motivo text, p_chave uuid)
returns uuid language plpgsql volatile security definer set search_path = '' as $$
declare
  org uuid;
  autor uuid := (select auth.uid());
  hoje date := (now() at time zone 'America/Sao_Paulo')::date;
  anterior privado.connect_condicoes_comerciais;
begin
  select u.organizacao_id into org from public.unidades u where u.id=p_unidade and u.status='ativa';
  if org is null or p_unidade is distinct from (select public.unidade_atual())
     or not privado.dono_da_organizacao(org) then
    raise exception 'Somente o Dono pode definir condições na loja do turno' using errcode='42501';
  end if;
  if p_chave is null then raise exception 'Chave de envio inválida' using errcode='22023'; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_chave::text,0));
  select * into anterior from privado.connect_condicoes_comerciais c where c.chave=p_chave;
  if found then
    if (anterior.criado_por,anterior.unidade_id,anterior.plano,anterior.modalidade,anterior.valor_centavos,anterior.inicio,anterior.fim,anterior.motivo)
       is distinct from (autor,p_unidade,p_plano,p_modalidade,p_valor,p_inicio,p_fim,btrim(p_motivo)) then
      raise exception 'Envio já registrado com outros dados' using errcode='22023';
    end if;
    return anterior.chave;
  end if;
  if p_modalidade is null or p_modalidade not in ('mensal','anual_avista','anual_renovavel')
     or p_valor is null or p_valor not between 1 and 100000000 or p_inicio is null or not isfinite(p_inicio)
     or p_inicio<hoje or (p_fim is not null and (not isfinite(p_fim) or p_fim<p_inicio))
     or p_motivo is null or length(btrim(p_motivo)) not between 5 and 300 then
    raise exception 'Revise os dados comerciais e a vigência' using errcode='22023';
  end if;
  if not exists (select 1 from public.connect_referencias r where r.organizacao_id=org and r.tipo='plano' and r.codigo=p_plano and r.ativo for share) then
    raise exception 'Plano indisponível nesta rede' using errcode='22023';
  end if;
  -- Serializa as revisões da mesma série antes de atribuir a sequência.
  perform pg_advisory_xact_lock(hashtextextended(p_unidade::text||':'||p_plano||':'||p_modalidade,1));
  insert into privado.connect_condicoes_comerciais(chave,organizacao_id,unidade_id,plano,modalidade,valor_centavos,inicio,fim,motivo,criado_por)
    values(p_chave,org,p_unidade,p_plano,p_modalidade,p_valor,p_inicio,p_fim,btrim(p_motivo),autor);
  insert into public.auditoria(usuario_id,unidade_id,organizacao_id,acao,alvo_tipo,alvo_id,depois,motivo,origem)
    values(autor,p_unidade,org,'connect.definir_condicao','connect_condicoes_comerciais',p_chave::text,
      jsonb_build_object('plano',p_plano,'modalidade',p_modalidade,'valor_centavos',p_valor,'inicio',p_inicio,'fim',p_fim),btrim(p_motivo),'aplicacao');
  return p_chave;
end;
$$;
revoke all on function public.connect_condicao_do_plano(uuid,text,text),
  public.connect_definir_condicao(uuid,text,text,bigint,date,date,text,uuid) from public,anon,authenticated;
grant execute on function public.connect_condicao_do_plano(uuid,text,text),
  public.connect_definir_condicao(uuid,text,text,bigint,date,date,text,uuid) to authenticated;
